import type { TestContext } from 'node:test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../../src/app.ts';
import type { PullRequest, Thread } from '../../src/clients/azure-devops.ts';
import type { ClickUpTask } from '../../src/clients/clickup.ts';
import { loadConfig } from '../../src/config.ts';

export const PR_LINK = 'https://dev.azure.com/acme/Meu%20Projeto/_git/loja/pullrequest/7';
/** Dono do CLICKUP_TOKEN no ClickUp falso. */
export const ME = 42;

const PR_ROUTE = '/ado/Meu Projeto/_apis/git/repositories/loja/pullRequests/7';
/** Outro PR da mesma branch, para outro destino. Só pode ser lido. */
const TWIN_PR_ROUTE = PR_ROUTE.replace(/7$/, '8');
const LINK_COMMENT = { date: '1', id: 'c1', comment_text: 'PR aqui', comment: [{ text: 'PR aqui', attributes: { link: PR_LINK } }] };

interface Options {
  linkOn?: 'parent' | 'comment' | 'none';
  dryRun?: boolean;
  /** Conteúdo de app.js no PR. O Claude falso reage a ele (veja fake-claude.ts). */
  code?: string;
}

/** Sobe ClickUp, Azure e um repositório git locais, e o serviço apontado para eles. */
export async function startFakeServices(t: TestContext, { linkOn = 'parent', dryRun = false, code = 'BUG\n' }: Options = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cr-test-'));
  const { commit, git } = createRepository(tmp);

  const tasks: Record<string, ClickUpTask> = {
    rev: { id: 'rev', name: '[Code Review] Preços', parent: 'pai', assignees: [{ id: ME }], status: { status: 'planning' }, description: '' },
    pai: { id: 'pai', name: 'Preços', status: { status: 'in progress' }, description: linkOn === 'parent' ? `PR: ${PR_LINK}` : '' },
    outra: { id: 'outra', name: 'Sem tag', assignees: [{ id: ME }], status: { status: 'planning' }, description: PR_LINK },
  };
  const comments: Record<string, unknown[]> = { rev: linkOn === 'comment' ? [LINK_COMMENT] : [], pai: [] };
  const pr: PullRequest = {
    status: 'active',
    sourceRefName: 'refs/heads/feature',
    targetRefName: 'refs/heads/main',
    lastMergeSourceCommit: { commitId: commit(code) },
    createdBy: { id: 'bot', displayName: 'João', uniqueName: 'joao@acme.com' },
  };
  /** O que o serviço escreveu nos sistemas externos. */
  const written = { statuses: [] as string[], votes: [] as number[], threads: [] as Thread[] };

  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const { pathname, searchParams } = new URL(req.url!, 'http://x');
    const route = decodeURIComponent(pathname);
    const response = route === '/cu/team/1/task'
      ? { tasks: Object.values(tasks).filter((task) => task.status?.status === searchParams.get('statuses[]')), last_page: true }
      : answer(req.method!, route, raw ? JSON.parse(raw) : {});
    if (response === undefined) res.statusCode = 404;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(response ?? { route }));
  });

  function answer(method: string, route: string, body: any): unknown {
    return route.startsWith('/cu/') ? answerClickUp(method, route, body) : answerAzure(method, route, body);
  }

  function answerClickUp(method: string, route: string, body: any): unknown {
    if (route === '/cu/user') return { user: { id: ME } };
    const [, taskId, isComments] = route.match(/^\/cu\/task\/(\w+)(\/comment)?$/) ?? [];
    if (!taskId) return undefined;
    if (isComments) return { comments: comments[taskId] };
    if (method === 'PUT') {
      tasks[taskId].status = { status: body.status };
      written.statuses.push(body.status);
    }
    return tasks[taskId];
  }

  function answerAzure(method: string, route: string, body: any): unknown {
    const { threads, votes } = written;
    if (route === '/ado/_apis/connectionData') return { authenticatedUser: { id: 'bot' } };
    if (route === PR_ROUTE || route === TWIN_PR_ROUTE) return pr;
    if (route === `${PR_ROUTE}/reviewers/bot`) {
      votes.push(body.vote);
      return {};
    }
    if (route === `${PR_ROUTE}/threads`) {
      if (method === 'GET') return { value: threads };
      const thread = { ...body, id: threads.length + 1, comments: [{ ...body.comments[0], id: 1, author: { id: 'bot' } }] };
      threads.push(thread);
      return thread;
    }
    const [, threadId, isComments] = route.match(/threads\/(\d+)(\/comments)?$/) ?? [];
    if (!threadId) return undefined;
    const thread = threads[Number(threadId) - 1];
    if (isComments) thread.comments!.push({ ...body, id: thread.comments!.length + 1, author: { id: 'bot' } });
    else thread.status = body.status;
    return {};
  }

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  Object.assign(process.env, {
    DRY_RUN: String(dryRun),
    DATA_DIR: path.join(tmp, 'data'),
    CLICKUP_API: `${baseUrl}/cu`,
    CLICKUP_TOKEN: 'x',
    CLICKUP_TEAM_ID: '1',
    CLICKUP_LIST_IDS: '1',
    ADO_ORG: 'acme',
    ADO_BASE: `${baseUrl}/ado`,
    ADO_GIT_BASE: path.join(tmp, 'git'),
    ADO_PAT: 'x',
    ANTHROPIC_API_KEY: 'x',
    CLAUDE_BIN: path.join(import.meta.dirname, 'fake-claude.ts'),
    REVIEW_PROMPT_FILE: path.join(import.meta.dirname, '../../prompts/code-review.md'),
  });

  return {
    tasks,
    written,
    pr,
    git,
    app: createApp(loadConfig()),
    /** Simula um reinício: relê o estado do disco. */
    restart() { this.app = createApp(loadConfig()); },
    runCycle() { return this.app.tasks.runCycle(); },
    /** Alguém envia um commit para a branch do PR. */
    push(content: string) { pr.lastMergeSourceCommit = { commitId: commit(content) }; },
    commentLink() { comments.rev.push(LINK_COMMENT); },
    /** Alguém abre uma thread no PR. Devolve o id dela. */
    openThread(author: string, content: string, status = 'active') {
      const id = written.threads.length + 1;
      written.threads.push({ id, status, threadContext: { filePath: '/app.js', rightFileStart: { line: 1 } }, comments: [] });
      this.replyAs(author, id, content);
      return id;
    },
    /** Alguém responde em uma thread do PR. */
    replyAs(author: string, threadId: number, content: string) {
      const thread = written.threads[threadId - 1];
      thread.comments!.push({ id: thread.comments!.length + 1, content, commentType: 'text', author: { id: author, displayName: author } });
    },
  };
}

/** Repositório com main e feature. `commit` cria commits na feature. */
function createRepository(root: string) {
  // O caminho local usa %20, igual à URL do Azure.
  const repo = path.join(root, 'git', 'Meu%20Projeto', '_git', 'loja');
  fs.mkdirSync(repo, { recursive: true });
  const identity = ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false'];
  const git = (...args: string[]) => execFileSync('git', [...identity, ...args], { cwd: repo, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
  const commit = (content: string) => {
    fs.writeFileSync(path.join(repo, 'app.js'), content);
    git('add', '.');
    git('commit', '-qm', 'c');
    return git('rev-parse', 'HEAD');
  };
  git('init', '-q', '-b', 'main');
  git('config', 'receive.denyCurrentBranch', 'updateInstead'); // aceita push na branch aberta
  commit('ok\n');
  git('checkout', '-qb', 'feature');
  return { commit, git };
}
