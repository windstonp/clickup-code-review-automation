import type { AzureDevOps, ThreadStatus } from '../clients/azure-devops.ts';
import { findingComment } from './comments.ts';
import type { ReviewItem, StateStore, TrackedPullRequest } from './state.ts';

/**
 * Leva ao PR o que está gravado no estado e ainda não foi enviado.
 * O estado é salvo após cada envio: se o serviço cair no meio, continua de onde parou.
 */
export class Publisher {
  private readonly azure: AzureDevOps;
  private readonly state: StateStore;

  constructor(azure: AzureDevOps, state: StateStore) {
    this.azure = azure;
    this.state = state;
  }

  async publishPending(pr: TrackedPullRequest): Promise<void> {
    await this.createThreads(pr);
    await this.sendReplies(pr);
    await this.closeThreads(pr);
  }

  private async createThreads(pr: TrackedPullRequest): Promise<void> {
    const unpublished = pr.items.filter((item) => !item.threadId);
    if (!unpublished.length) return;

    const threads = await this.azure.getThreads(pr);
    for (const item of unpublished) {
      // Se o serviço caiu entre criar a thread e gravar o id, ela já existe: não duplicar.
      const content = findingComment(item);
      const existing = threads.find((thread) => thread.comments?.[0]?.content?.trim() === content.trim());
      item.threadId = existing?.id ?? await this.azure.createThread(pr, {
        content,
        location: item.inline ? { file: item.arquivo, line: item.linha } : undefined,
      });
      this.state.save();
    }
  }

  private async sendReplies(pr: TrackedPullRequest): Promise<void> {
    for (const item of pr.items) {
      if (!item.pendingReply || !item.threadId) continue;
      await this.azure.reply(pr, item.threadId, item.pendingReply);
      item.pendingReply = undefined;
      item.closeThread = closingStatus(item);
      this.state.save();
    }
  }

  private async closeThreads(pr: TrackedPullRequest): Promise<void> {
    for (const item of pr.items) {
      if (!item.closeThread || !item.threadId) continue;
      await this.azure.setThreadStatus(pr, item.threadId, item.closeThread);
      item.closeThread = undefined;
      this.state.save();
    }
  }
}

function closingStatus(item: ReviewItem): ThreadStatus | undefined {
  if (item.status === 'corrigido') return 'fixed';
  if (item.status === 'nao_procede') return 'closed';
  return undefined; // item aberto: a thread continua ativa
}
