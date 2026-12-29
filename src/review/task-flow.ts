import type { AzureDevOps, PullRequestRef } from '../clients/azure-devops.ts';
import { statusOf } from '../clients/clickup.ts';
import type { ClickUp, ClickUpTask } from '../clients/clickup.ts';
import { extractPullRequests } from '../clients/pull-request-links.ts';
import type { Config } from '../config.ts';
import { errorMessage, log } from '../shared/log.ts';
import type { PullRequestFlow } from './pull-request-flow.ts';
import type { StateStore, TrackedTask } from './state.ts';

interface TaskFlowDeps {
  config: Config;
  clickup: ClickUp;
  azure: AzureDevOps;
  state: StateStore;
  pullRequests: PullRequestFlow;
}

/** Acompanha as tasks do ClickUp: planning -> in progress -> complete. */
export class TaskFlow {
  private readonly deps: TaskFlowDeps;

  constructor(deps: TaskFlowDeps) {
    this.deps = deps;
  }

  /** Um ciclo: começa as tasks novas e avança as que estão em andamento. */
  async runCycle(): Promise<void> {
    const { config, clickup, state } = this.deps;

    for (const { id } of await clickup.findReviewTasks()) {
      // Na simulação a task nunca sai de planning; não recomeçar a cada ciclo.
      if (config.dryRun && state.tasks[id]) continue;
      await logFailure(id, () => this.start(id));
    }
    for (const [id, task] of Object.entries(state.tasks)) {
      if (task.active) await logFailure(id, () => this.advance(id, task));
    }
  }

  private async start(taskId: string): Promise<void> {
    const { config, clickup, state } = this.deps;
    const task = await clickup.getTask(taskId);
    const prs = await this.findActivePullRequests(task);
    if (!prs.length) return log(`Task ${taskId} aguardando link de PR ativo: ${task.name}`);

    // Se a task voltou para planning, mantém os itens já comentados para não duplicar.
    const previous = state.tasks[taskId];
    const previousItems = (key: string) => previous?.prs.find((pr) => pr.key === key)?.items || [];
    state.tasks[taskId] = {
      name: task.name,
      active: true,
      prs: prs.map((pr) => ({ ...pr, phase: 'new', items: previousItems(pr.key) })),
    };
    // Grava antes de mudar o status: uma queda aqui no meio não deixa a task órfã em "in progress".
    state.save();
    await clickup.setStatus(taskId, config.clickup.statuses.inProgress);
    log(`Task ${taskId} iniciada com PR(s) ${prs.map((pr) => pr.id).join(', ')}: ${task.name}`);
  }

  private async advance(taskId: string, task: TrackedTask): Promise<void> {
    const { config, clickup, pullRequests } = this.deps;
    const { statuses } = config.clickup;

    // Na simulação o status não muda, então não há o que conferir.
    if (!config.dryRun) {
      const status = statusOf(await clickup.getTask(taskId));
      if (status !== statuses.inProgress) {
        // Alguém moveu a task: a pessoa assume e o serviço para.
        this.stopTracking(task);
        return log(`Task ${taskId} está em "${status}"; acompanhamento encerrado`);
      }
    }

    for (const pr of task.prs) await logFailure(taskId, () => pullRequests.advance(pr));

    const relevant = task.prs.filter((pr) => pr.phase !== 'abandoned');
    if (relevant.length && relevant.every((pr) => pr.phase === 'approved')) {
      await clickup.setStatus(taskId, statuses.complete);
      this.stopTracking(task);
    }
  }

  private stopTracking(task: TrackedTask): void {
    task.active = false;
    this.deps.state.save();
  }

  /** Procura o PR primeiro na própria task de review e, se não houver, na task pai. */
  private async findActivePullRequests(task: ClickUpTask): Promise<PullRequestRef[]> {
    const { clickup, azure } = this.deps;
    let linked = await this.findLinks(task);
    if (!linked.length && task.parent) linked = await this.findLinks(await clickup.getTask(task.parent));

    const active: PullRequestRef[] = [];
    for (const pr of linked) {
      const { status } = await azure.getPullRequest(pr);
      if (status === 'active') active.push(pr);
      else log(`PR ${pr.id} ignorado: não está ativo`);
    }
    return active;
  }

  private async findLinks(task: ClickUpTask): Promise<PullRequestRef[]> {
    const { config, clickup } = this.deps;
    return extractPullRequests(await clickup.getSearchableText(task), config.azure.organization);
  }
}

/** A falha de uma task não impede as outras; ela é tentada de novo no próximo ciclo. */
async function logFailure(taskId: string, action: () => Promise<void>): Promise<void> {
  try {
    await action();
  } catch (error) {
    log(`ERRO na task ${taskId}: ${errorMessage(error)}`);
  }
}
