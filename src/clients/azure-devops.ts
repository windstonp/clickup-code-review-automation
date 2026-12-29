import type { AzureConfig } from '../config.ts';
import { log } from '../shared/log.ts';
import { requestJson } from '../shared/request-json.ts';

const APPROVED_VOTE = 10;

/** Onde o PR está. É o que se extrai de um link. */
export interface PullRequestRef {
  key: string;
  project: string;
  repo: string;
  id: number;
}

export interface PullRequest {
  status: 'active' | 'abandoned' | 'completed';
  isDraft?: boolean;
  sourceRefName: string;
  targetRefName: string;
  lastMergeSourceCommit?: { commitId: string };
  forkSource?: unknown;
  /** uniqueName é o e-mail. */
  createdBy: { id: string; displayName: string; uniqueName: string };
}

export interface Thread {
  id: number;
  status?: string;
  isDeleted?: boolean;
  threadContext?: {
    filePath?: string;
    rightFileStart?: { line: number };
    /** Presente quando o comentário está em uma linha removida. */
    leftFileStart?: { line: number };
  } | null;
  comments?: ThreadComment[];
}

export interface ThreadComment {
  id: number;
  content?: string;
  commentType?: string;
  isDeleted?: boolean;
  author?: { id: string; displayName?: string };
}

export type ThreadStatus = 'active' | 'fixed' | 'closed';

interface NewThread {
  content: string;
  status?: ThreadStatus;
  /** Linha do código onde o comentário aparece. Sem isto, vira um comentário geral do PR. */
  location?: { file: string; line: number };
}

export class AzureDevOps {
  readonly config: AzureConfig;
  readonly authorization: string;
  private readonly dryRun: boolean;
  private userId: string;

  constructor(config: AzureConfig, dryRun: boolean) {
    this.config = config;
    this.authorization = `Basic ${Buffer.from(`:${config.pat}`).toString('base64')}`;
    this.dryRun = dryRun;
    this.userId = config.reviewerId;
  }

  cloneUrl(pr: PullRequestRef): string {
    return `${this.config.gitUrl}/${encodeURIComponent(pr.project)}/_git/${encodeURIComponent(pr.repo)}`;
  }

  /** Dono do PAT: é ele que comenta e aprova. */
  async currentUserId(): Promise<string> {
    if (!this.userId) {
      const data = await this.request<{ authenticatedUser?: { id: string } }>(
        `${this.config.apiUrl}/_apis/connectionData`,
      );
      if (!data.authenticatedUser?.id) {
        throw new Error('Não foi possível identificar o usuário do PAT. Preencha ADO_REVIEWER_ID');
      }
      this.userId = data.authenticatedUser.id;
    }
    return this.userId;
  }

  getPullRequest(pr: PullRequestRef): Promise<PullRequest> {
    return this.request(this.pullRequestUrl(pr));
  }

  async getThreads(pr: PullRequestRef): Promise<Thread[]> {
    const { value = [] } = await this.request<{ value?: Thread[] }>(this.pullRequestUrl(pr, '/threads'));
    return value.filter((thread) => !thread.isDeleted);
  }

  /** Cria a thread e devolve o id dela. */
  async createThread(pr: PullRequestRef, { content, status = 'active', location }: NewThread): Promise<number> {
    if (this.dryRun) {
      const where = location ? ` em /${location.file}:${location.line}` : '';
      log(`[simulação] comentário no PR ${pr.id}${where}\n${content}`);
      return -1;
    }
    const position = location && { line: location.line, offset: 1 };
    const thread = await this.request<Thread>(this.pullRequestUrl(pr, '/threads'), 'POST', {
      comments: [{ parentCommentId: 0, content, commentType: 'text' }],
      status,
      threadContext: location && {
        filePath: `/${location.file}`,
        rightFileStart: position,
        rightFileEnd: position,
      },
    });
    return thread.id;
  }

  async reply(pr: PullRequestRef, threadId: number, content: string): Promise<void> {
    if (this.dryRun) return log(`[simulação] resposta no PR ${pr.id}\n${content}`);
    await this.request(this.pullRequestUrl(pr, `/threads/${threadId}/comments`), 'POST', {
      parentCommentId: 1, content, commentType: 'text',
    });
  }

  async setThreadStatus(pr: PullRequestRef, threadId: number, status: ThreadStatus): Promise<void> {
    if (this.dryRun) return log(`[simulação] thread -> ${status}`);
    await this.request(this.pullRequestUrl(pr, `/threads/${threadId}`), 'PATCH', { status });
  }

  async approve(pr: PullRequestRef): Promise<void> {
    if (this.dryRun) return log(`[simulação] APROVARIA o PR ${pr.id}`);
    const id = await this.currentUserId();
    await this.request(this.pullRequestUrl(pr, `/reviewers/${id}`), 'PUT', { id, vote: APPROVED_VOTE });
    log(`PR ${pr.id} aprovado`);
  }

  private pullRequestUrl(pr: PullRequestRef, suffix = ''): string {
    const project = encodeURIComponent(pr.project);
    const repo = encodeURIComponent(pr.repo);
    return `${this.config.apiUrl}/${project}/_apis/git/repositories/${repo}/pullRequests/${pr.id}${suffix}?api-version=7.1`;
  }

  private request<T>(url: string, method: 'GET' | 'POST' | 'PUT' | 'PATCH' = 'GET', body?: unknown): Promise<T> {
    return requestJson<T>(url, { method, headers: { Authorization: this.authorization }, body });
  }
}
