import type { ClickUpConfig } from '../config.ts';
import { log } from '../shared/log.ts';
import { requestJson } from '../shared/request-json.ts';

const TASKS_PER_PAGE = 100;
const COMMENTS_PER_PAGE = 25;

export interface ClickUpTask {
  id: string;
  name: string;
  parent?: string | null;
  status?: { status: string };
  assignees?: { id: number }[];
  description?: string;
  markdown_description?: string;
  text_content?: string;
}

interface ClickUpComment {
  id: string;
  date: string;
  comment_text: string;
  comment: unknown;
}

export class ClickUp {
  private readonly config: ClickUpConfig;
  private readonly dryRun: boolean;
  private userId?: number;

  constructor(config: ClickUpConfig, dryRun: boolean) {
    this.config = config;
    this.dryRun = dryRun;
  }

  /** Reviews a fazer: tasks em planning cujo título contém a tag de review. */
  async findReviewTasks(): Promise<ClickUpTask[]> {
    const { reviewTag, statuses } = this.config;
    const tasks = await this.findMyTasks(statuses.planning);
    return tasks.filter((task) => task.name.toLowerCase().includes(reviewTag));
  }

  /** Tasks e subtasks no status dado, atribuídas ao dono do token. */
  async findMyTasks(status: string): Promise<ClickUpTask[]> {
    const { teamId, listIds, spaceIds } = this.config;
    const userId = await this.currentUserId();
    const found: ClickUpTask[] = [];

    for (let page = 0; ; page++) {
      const query = new URLSearchParams({ page: String(page), subtasks: 'true', include_closed: 'false' });
      query.append('statuses[]', status);
      query.append('assignees[]', String(userId));
      for (const id of listIds) query.append('list_ids[]', id);
      for (const id of spaceIds) query.append('space_ids[]', id);

      const { tasks = [], last_page } = await this.get<{ tasks?: ClickUpTask[]; last_page?: boolean }>(
        `/team/${teamId}/task?${query}`,
      );
      found.push(...tasks);
      if (last_page === true || tasks.length < TASKS_PER_PAGE) break;
    }

    return found.filter((task) =>
      statusOf(task) === status
      && task.assignees?.some((assignee) => assignee.id === userId));
  }

  getTask(taskId: string): Promise<ClickUpTask> {
    return this.get(`/task/${encodeURIComponent(taskId)}?include_markdown_description=true`);
  }

  /** Tudo o que pode conter um link: comentários e descrição da task. */
  async getSearchableText(task: ClickUpTask): Promise<string> {
    const comments = await this.getComments(task.id);
    return [
      // Os comentários vão inteiros, pois links ficam em atributos do rich text.
      JSON.stringify(comments.map((c) => [c.comment_text, c.comment])),
      task.markdown_description,
      task.description,
      task.text_content,
    ].filter(Boolean).join('\n');
  }

  async setStatus(taskId: string, status: string): Promise<void> {
    if (this.dryRun) return log(`[simulação] ClickUp ${taskId} -> "${status}"`);
    await requestJson(`${this.config.apiUrl}/task/${encodeURIComponent(taskId)}`, {
      method: 'PUT',
      headers: this.headers,
      body: { status },
    });
    log(`ClickUp ${taskId} -> "${status}"`);
  }

  /** Dono do token: o serviço só olha as tasks atribuídas a ele. */
  private async currentUserId(): Promise<number> {
    this.userId ??= (await this.get<{ user: { id: number } }>('/user')).user.id;
    return this.userId;
  }

  private async getComments(taskId: string): Promise<ClickUpComment[]> {
    const all: ClickUpComment[] = [];
    let cursor = '';
    for (;;) {
      const { comments = [] } = await this.get<{ comments?: ClickUpComment[] }>(
        `/task/${encodeURIComponent(taskId)}/comment${cursor}`,
      );
      all.push(...comments);
      const last = comments.at(-1);
      if (!last || comments.length < COMMENTS_PER_PAGE) return all;
      cursor = `?start=${last.date}&start_id=${last.id}`;
    }
  }

  private get<T>(route: string): Promise<T> {
    return requestJson<T>(`${this.config.apiUrl}${route}`, { headers: this.headers });
  }

  private get headers() {
    return { Authorization: this.config.token };
  }
}

export function statusOf(task: ClickUpTask): string {
  return (task.status?.status || '').toLowerCase();
}
