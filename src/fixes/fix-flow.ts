import type { AzureDevOps, PullRequest, PullRequestRef, Thread, ThreadComment } from '../clients/azure-devops.ts';
import type { Claude } from '../clients/claude.ts';
import type { ClickUp } from '../clients/clickup.ts';
import type { Config } from '../config.ts';
import { findActivePullRequests } from '../review/find-pull-requests.ts';
import type { FixProgress, StateStore } from '../review/state.ts';
import type { Workspace, WorkspaceFactory } from '../review/workspace.ts';
import { errorMessage, log, logFailure, logOnce } from '../shared/log.ts';
import { failureFor, mustWait, registerFailure } from '../shared/retry.ts';
import { checkPrompt, fixPrompt } from './prompts.ts';
import type { ConfirmedComment, ReviewComment } from './prompts.ts';
import { fixedReply, rejectedReply } from './replies.ts';
import { CHECK_SCHEMA, FIX_SCHEMA } from './schemas.ts';
import type { CheckAnswer, FixAnswer } from './schemas.ts';

/** Depois disso a conversa fica com as pessoas. Evita dois serviços se respondendo sem fim. */
const MAX_ROUNDS_PER_THREAD = 3;

interface FixFlowDeps {
  config: Config;
  clickup: ClickUp;
  azure: AzureDevOps;
  state: StateStore;
  claude: Claude;
  workspaces: WorkspaceFactory;
}

/** Thread de um revisor esperando resposta. */
interface PendingThread {
  threadId: number;
  lastCommentId: number;
  /** Muda a cada mensagem nova na thread. */
  key: string;
  comment: ReviewComment;
}

/**
 * Trata os comentários que os revisores deixam nos PRs do usuário:
 * verifica se cada um procede, corrige o que procede, envia o commit e responde na thread.
 */
export class FixFlow {
  private readonly deps: FixFlowDeps;

  constructor(deps: FixFlowDeps) {
    this.deps = deps;
  }

  /** Um ciclo: passa pelas demandas do usuário que estão em code review. */
  async runCycle(): Promise<void> {
    const { config, clickup, azure } = this.deps;
    const visited = new Set<string>();
    for (const { id } of await clickup.findMyTasks(config.clickup.statuses.codeReview)) {
      await logFailure(id, async () => {
        for (const pr of await findActivePullRequests(await clickup.getTask(id), clickup, azure)) {
          if (visited.has(pr.key)) continue;
          visited.add(pr.key);
          await logFailure(id, () => this.advance(pr));
        }
      });
    }
  }

  private async advance(pr: PullRequestRef): Promise<void> {
    const { config, azure, state, workspaces } = this.deps;
    const details = await azure.getPullRequest(pr);
    const commit = details.lastMergeSourceCommit?.commitId;
    if (details.status !== 'active' || !commit) return;
    // Um link citado na task não pode virar commit na branch de outra pessoa.
    if (details.createdBy.id !== await azure.currentUserId()) {
      return logOnce(`PR ${pr.id}: comentários não são tratados, pois o PR foi criado por outra pessoa`);
    }

    const progress = state.fixes[pr.key] ??= { handled: [], pendingReplies: [] };
    await this.sendReplies(pr, progress);
    const pending = await this.findPendingThreads(pr, progress);
    if (!pending.length) return;

    const failure = failureFor(progress.failure, `${commit}:${pending.map((thread) => thread.key).sort().join(',')}`);
    progress.failure = failure;
    if (mustWait(failure, config.maxAttempts)) return;

    log(`PR ${pr.id}: verificando ${pending.length} comentário(s) de revisores`);
    try {
      await workspaces.withWorkspace(pr, details, (workspace) => this.handle(pr, details, workspace, pending, progress));
      progress.failure = undefined;
      state.save();
    } catch (error) {
      registerFailure(failure);
      state.save();
      const limit = failure.count >= config.maxAttempts ? ' Limite de tentativas atingido; aguardando commit ou comentário novo.' : '';
      throw new Error(`PR ${pr.id}: ${errorMessage(error)}.${limit}`);
    }
    await this.sendReplies(pr, progress);
  }

  /** Threads abertas em que a última palavra é de outra pessoa e ainda não foi tratada. */
  private async findPendingThreads(pr: PullRequestRef, progress: FixProgress): Promise<PendingThread[]> {
    const me = await this.deps.azure.currentUserId();
    const pending: PendingThread[] = [];
    for (const thread of await this.deps.azure.getThreads(pr)) {
      if (thread.status !== 'active' && thread.status !== 'pending') continue;
      const messages = (thread.comments || []).filter((comment) => comment.commentType !== 'system' && !comment.isDeleted);
      const last = messages.at(-1);
      if (!last || last.author?.id === me) continue;

      const key = `${thread.id}.${last.id}`;
      if (progress.handled.includes(key)) continue;
      const rounds = progress.handled.filter((handledKey) => handledKey.startsWith(`${thread.id}.`)).length;
      if (rounds >= MAX_ROUNDS_PER_THREAD) {
        logOnce(`PR ${pr.id}, thread ${thread.id}: já foi tratada ${rounds} vezes; responda você`);
        continue;
      }
      pending.push({ threadId: thread.id, lastCommentId: last.id, key, comment: toReviewComment(thread, messages) });
    }
    return pending;
  }

  private async handle(
    pr: PullRequestRef, details: PullRequest, workspace: Workspace, pending: PendingThread[], progress: FixProgress,
  ): Promise<void> {
    const { claude, state } = this.deps;
    const checks = new Map((await claude.ask<CheckAnswer>({
      step: 'verificação dos comentários',
      prompt: checkPrompt(pending.map((thread) => thread.comment)),
      schema: CHECK_SCHEMA,
      cwd: workspace.dir,
    })).itens.map((item) => [item.id, item]));

    const confirmed: ConfirmedComment[] = [];
    const replies = new Map<string, string>();
    for (const { comment } of pending) {
      const check = checks.get(comment.id);
      if (!check) throw new Error(`a verificação não avaliou a thread ${comment.id}`);
      if (check.situacao === 'procede') confirmed.push({ ...comment, evidencia: check.evidencia });
      else if (check.situacao === 'nao_procede') replies.set(comment.id, rejectedReply(check.evidencia));
      else log(`PR ${pr.id}, thread ${comment.id}: precisa de você. ${check.evidencia}`);
    }

    if (confirmed.length) {
      const fixed = await this.fix(pr, details, workspace, confirmed);
      if (!fixed) return log(`PR ${pr.id} mudou durante a correção; será analisado de novo`);
      for (const [id, reply] of fixed) replies.set(id, reply);
    }

    // Grava antes de responder: se o serviço cair, as respostas ainda saem e nada é corrigido duas vezes.
    progress.handled.push(...pending.map((thread) => thread.key));
    for (const { threadId, lastCommentId, comment } of pending) {
      const content = replies.get(comment.id);
      if (content) progress.pendingReplies.push({ threadId, answeredCommentId: lastCommentId, content });
    }
    state.save();
  }

  /** Corrige, envia o commit e devolve as respostas por thread. Devolve undefined se o PR mudou no meio. */
  private async fix(
    pr: PullRequestRef, details: PullRequest, workspace: Workspace, confirmed: ConfirmedComment[],
  ): Promise<Map<string, string> | undefined> {
    const { config, azure, claude, workspaces } = this.deps;
    const { itens } = await claude.ask<FixAnswer>({
      step: 'correção',
      prompt: fixPrompt(confirmed),
      schema: FIX_SCHEMA,
      cwd: workspace.dir,
      canEdit: true,
    });
    const answers = new Map(itens.map((item) => [item.id, item]));
    const done = confirmed.filter((comment) => answers.get(comment.id)?.corrigido);
    for (const { id } of confirmed.filter((comment) => !done.includes(comment))) {
      log(`PR ${pr.id}, thread ${id}: procede, mas não foi corrigido; precisa de você. ${answers.get(id)?.explicacao ?? ''}`);
    }
    if (!done.length) return new Map();

    const diff = await workspaces.stageChanges(workspace);
    if (!diff) throw new Error('a correção foi dada como feita, mas nenhum arquivo mudou');

    let commit = 'simulação';
    if (config.dryRun) {
      log(`[simulação] commit no PR ${pr.id}\n${diff}`);
    } else {
      const current = await azure.getPullRequest(pr);
      if (current.status !== 'active' || current.lastMergeSourceCommit?.commitId !== workspace.commit) return undefined;
      commit = await workspaces.pushChanges(workspace, pr, details, commitMessage(done));
      log(`PR ${pr.id}: correções enviadas no commit ${commit.slice(0, 8)}`);
    }
    return new Map(done.map(({ id, evidencia }) => [id, fixedReply(evidencia, answers.get(id)!.explicacao, commit)]));
  }

  private async sendReplies(pr: PullRequestRef, progress: FixProgress): Promise<void> {
    if (!progress.pendingReplies.length) return;
    const threads = await this.deps.azure.getThreads(pr);
    for (const { threadId, answeredCommentId, content } of [...progress.pendingReplies]) {
      // Se o serviço caiu entre responder e gravar, a resposta já está lá: não duplicar.
      const alreadySent = threads.find((thread) => thread.id === threadId)?.comments
        ?.some((comment) => comment.id > answeredCommentId && comment.content === content);
      if (!alreadySent) await this.deps.azure.reply(pr, threadId, content);
      progress.pendingReplies.shift();
      this.deps.state.save();
    }
  }
}

function toReviewComment(thread: Thread, messages: ThreadComment[]): ReviewComment {
  const { filePath, rightFileStart, leftFileStart } = thread.threadContext ?? {};
  return {
    id: String(thread.id),
    arquivo: (filePath ?? '').replace(/^\//, ''),
    linha: rightFileStart?.line ?? leftFileStart?.line ?? 0,
    conversa: messages.map((message) => `${message.author?.displayName}: ${message.content}`),
  };
}

function commitMessage(done: ConfirmedComment[]): string {
  const places = [...new Set(done.map((comment) => comment.arquivo).filter(Boolean))].map((file) => `- ${file}`);
  return ['fix: corrige apontamentos do code review', places.join('\n')].filter(Boolean).join('\n\n');
}
