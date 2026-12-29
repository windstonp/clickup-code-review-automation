import type { AzureDevOps, PullRequest } from '../clients/azure-devops.ts';
import { errorMessage, log } from '../shared/log.ts';
import { approvalComment, fixedReply, partialReply, withdrawnReply } from './comments.ts';
import type { RepliesByItem } from './prompts.ts';
import type { Publisher } from './publisher.ts';
import type { IdentifiedFinding, Reviewer } from './reviewer.ts';
import type { Verdict } from './schemas.ts';
import type { ReviewItem, StateStore, TrackedPullRequest } from './state.ts';
import { hasLine } from './workspace.ts';
import type { Workspace, WorkspaceFactory } from './workspace.ts';

const MAX_RETRY_MINUTES = 60;

interface PullRequestFlowDeps {
  azure: AzureDevOps;
  state: StateStore;
  reviewer: Reviewer;
  publisher: Publisher;
  workspaces: WorkspaceFactory;
  dryRun: boolean;
  maxAttempts: number;
}

interface HumanReply {
  key: string;
  itemId: string;
  text: string;
}

/** Leva um PR do primeiro review até a aprovação, um passo por ciclo. */
export class PullRequestFlow {
  private readonly deps: PullRequestFlowDeps;

  constructor(deps: PullRequestFlowDeps) {
    this.deps = deps;
  }

  /** Analisa o PR se houver novidade: primeiro review, commit novo ou resposta nova. */
  async advance(pr: TrackedPullRequest): Promise<void> {
    const { azure, state, publisher, workspaces, maxAttempts } = this.deps;

    const details = await azure.getPullRequest(pr);
    if (details.status !== 'active') return this.recordClosed(pr, details.status);

    const commit = details.lastMergeSourceCommit?.commitId;
    if (details.isDraft || !commit) return;
    if (pr.phase === 'approved' && pr.commit === commit) return;

    await publisher.publishPending(pr);
    const replies = await this.getHumanReplies(pr);
    const fingerprint = `${commit}:${replies.map((reply) => reply.key).sort().join(',')}`;
    if (pr.phase === 'waiting' && pr.fingerprint === fingerprint) return;

    // Novidade no PR zera a contagem de falhas.
    const failure = pr.failure?.fingerprint === fingerprint ? pr.failure : { fingerprint, count: 0, retryAt: 0 };
    pr.failure = failure;
    if (failure.count >= maxAttempts || Date.now() < failure.retryAt) return;

    pr.phase = 'reviewing';
    state.save();
    log(`PR ${pr.id}: analisando ${commit.slice(0, 8)}`);
    try {
      await workspaces.withWorkspace(pr, details, (workspace) => this.analyse(pr, workspace, replies, fingerprint));
      pr.failure = undefined;
      state.save();
    } catch (error) {
      failure.count++;
      failure.retryAt = Date.now() + Math.min(MAX_RETRY_MINUTES, 2 ** failure.count) * 60_000;
      state.save();
      const limit = failure.count >= maxAttempts ? ' Limite de tentativas atingido; aguardando commit ou resposta nova.' : '';
      throw new Error(`PR ${pr.id}: ${errorMessage(error)}.${limit}`);
    }
  }

  private async analyse(pr: TrackedPullRequest, workspace: Workspace, replies: HumanReply[], fingerprint: string): Promise<void> {
    // 1. Confere as correções. Enquanto houver item aberto, não faz sentido revisar tudo de novo.
    if (openItems(pr).length) {
      await this.verifyFixes(pr, workspace, replies);
      if (openItems(pr).length) return this.waitForChanges(pr, fingerprint);
    }

    // 2. Sem pendências: review completo (o primeiro, ou mais um depois das correções).
    const findings = await this.deps.reviewer.review(workspace, pr.items);
    if (findings.length) {
      pr.items.push(...findings.map((finding) => toReviewItem(finding, workspace)));
      // Grava antes de publicar: se o serviço cair, continua daqui sem refazer o review.
      this.waitForChanges(pr, fingerprint);
      return this.deps.publisher.publishPending(pr);
    }

    // 3. Nada a corrigir.
    await this.approve(pr, workspace.commit);
  }

  private async verifyFixes(pr: TrackedPullRequest, workspace: Workspace, replies: HumanReply[]): Promise<void> {
    const items = openItems(pr);
    const repliesByItem: RepliesByItem = Object.fromEntries(
      items.map((item) => [item.id, replies.filter((reply) => reply.itemId === item.id).map((reply) => reply.text)]),
    );
    const verdicts = await this.deps.reviewer.verify(workspace, items, repliesByItem);
    for (const item of items) applyVerdict(item, verdicts.get(item.id));
    this.deps.state.save();
    await this.deps.publisher.publishPending(pr);
  }

  /** Aprova, desde que ninguém tenha enviado commit durante a análise. */
  private async approve(pr: TrackedPullRequest, reviewedCommit: string): Promise<void> {
    const { azure, state } = this.deps;
    const current = await azure.getPullRequest(pr);
    const unchanged = current.status === 'active'
      && !current.isDraft
      && current.lastMergeSourceCommit?.commitId === reviewedCommit;
    if (!unchanged) return log(`PR ${pr.id} mudou durante o review; será analisado de novo`);

    await azure.approve(pr);
    pr.phase = 'approved';
    pr.commit = reviewedCommit;
    state.save();
    await azure.createThread(pr, { content: approvalComment(pr, reviewedCommit), status: 'closed' });
  }

  private waitForChanges(pr: TrackedPullRequest, fingerprint: string): void {
    pr.phase = 'waiting';
    pr.fingerprint = fingerprint;
    this.deps.state.save();
  }

  /** O PR foi mesclado ou abandonado no Azure. */
  private recordClosed(pr: TrackedPullRequest, status: PullRequest['status']): void {
    const phase = status === 'abandoned' ? 'abandoned' : pr.phase === 'approved' ? 'approved' : 'merged';
    if (pr.phase === phase) return;
    pr.phase = phase;
    this.deps.state.save();
    const note = phase === 'merged' ? ' sem aprovação do review; a task fica para conferência manual' : '';
    log(`PR ${pr.id}: ${status}${note}`);
  }

  /** Respostas de pessoas nas threads dos itens abertos. */
  private async getHumanReplies(pr: TrackedPullRequest): Promise<HumanReply[]> {
    const { azure, dryRun } = this.deps;
    const items = openItems(pr);
    // Na simulação as threads não existem no Azure.
    if (!items.length || dryRun) return [];

    const serviceUserId = await azure.currentUserId();
    const threads = await azure.getThreads(pr);
    return items.flatMap((item) => {
      const comments = threads.find((thread) => thread.id === item.threadId)?.comments || [];
      return comments
        .filter((comment) => comment.commentType !== 'system' && !comment.isDeleted && comment.author?.id !== serviceUserId)
        .map((comment) => ({
          key: `${item.threadId}.${comment.id}`,
          itemId: item.id,
          text: `${comment.author?.displayName}: ${comment.content}`,
        }));
    });
  }
}

function openItems(pr: TrackedPullRequest): ReviewItem[] {
  return pr.items.filter((item) => item.status === 'aberto');
}

function toReviewItem(finding: IdentifiedFinding, workspace: Workspace): ReviewItem {
  return { ...finding, inline: hasLine(workspace, finding.arquivo, finding.linha), status: 'aberto' };
}

/** Sem veredito, o item continua pendente: na dúvida, nunca se dá por corrigido. */
function applyVerdict(item: ReviewItem, verdict: Verdict | undefined): void {
  switch (verdict?.situacao) {
    case 'corrigido':
      item.status = 'corrigido';
      item.pendingReply = fixedReply(verdict.evidencia);
      break;
    case 'nao_procede':
      item.status = 'nao_procede';
      item.pendingReply = withdrawnReply(verdict.evidencia);
      break;
    case 'parcial':
      item.pendingReply = partialReply(verdict.evidencia);
      break;
  }
}
