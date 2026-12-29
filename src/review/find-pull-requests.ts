import type { AzureDevOps, PullRequestRef } from '../clients/azure-devops.ts';
import type { ClickUp, ClickUpTask } from '../clients/clickup.ts';
import { extractPullRequests } from '../clients/pull-request-links.ts';
import { logOnce } from '../shared/log.ts';

/** Procura o PR primeiro na própria task e, se não houver, na task pai. */
export async function findActivePullRequests(task: ClickUpTask, clickup: ClickUp, azure: AzureDevOps): Promise<PullRequestRef[]> {
  const findLinks = async (source: ClickUpTask) =>
    extractPullRequests(await clickup.getSearchableText(source), azure.config.organization);

  let linked = await findLinks(task);
  if (!linked.length && task.parent) linked = await findLinks(await clickup.getTask(task.parent));

  const active: PullRequestRef[] = [];
  for (const pr of linked) {
    const { status } = await azure.getPullRequest(pr);
    if (status === 'active') active.push(pr);
    else logOnce(`PR ${pr.id} ignorado: não está ativo`);
  }
  return active;
}
