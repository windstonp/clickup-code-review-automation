import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AzureDevOps, PullRequest, PullRequestRef } from '../clients/azure-devops.ts';
import { pickEnv, runCommand } from '../shared/run-command.ts';

/** Pasta temporária com pr/, base/ e contexto/. É tudo o que o Claude enxerga. */
export interface Workspace {
  dir: string;
  /** Metadados git de pr/. Usado no lugar de pr/.git, que o agente de correção poderia alterar. */
  gitDir: string;
  commit: string;
  changedFiles: string[];
}

/** Baixa o código dos PRs e monta a pasta de trabalho de cada análise. */
export class WorkspaceFactory {
  private readonly azure: AzureDevOps;
  private readonly reposDir: string;

  constructor(azure: AzureDevOps, dataDir: string) {
    this.azure = azure;
    this.reposDir = path.join(dataDir, 'repos');
  }

  /** Prepara as duas versões do código e chama `use`. Limpa tudo no final. */
  async withWorkspace(pr: PullRequestRef, details: PullRequest, use: (workspace: Workspace) => Promise<void>): Promise<void> {
    const { sourceRefName: source, targetRefName: target } = details;
    const commit = details.lastMergeSourceCommit?.commitId;
    if (!commit) throw new Error('PR sem commit de origem');
    if (details.forkSource) throw new Error('PR de fork não é suportado');
    for (const ref of [source, target]) {
      if (!ref?.startsWith('refs/heads/')) throw new Error(`Branch inesperada: ${ref}`);
    }

    const mirror = await this.openMirror(pr);
    const git = (...args: string[]) => this.git('--git-dir', mirror, ...args);
    const sourceRef = `refs/review/${pr.id}/source`;
    const targetRef = `refs/review/${pr.id}/target`;
    await git('fetch', '--quiet', '--no-tags', this.azure.cloneUrl(pr), `+${source}:${sourceRef}`, `+${target}:${targetRef}`);
    const base = (await git('merge-base', targetRef, commit)).trim();

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'code-review-'));
    try {
      await git('worktree', 'add', '--quiet', '--detach', path.join(dir, 'pr'), commit);
      await git('worktree', 'add', '--quiet', '--detach', path.join(dir, 'base'), base);

      const gitDir = (await this.git('-C', path.join(dir, 'pr'), 'rev-parse', '--absolute-git-dir')).trim();

      const changedFiles = (await git('diff', '--name-only', '-z', base, commit)).split('\0').filter(Boolean);
      const contextDir = path.join(dir, 'contexto');
      fs.mkdirSync(contextDir);
      fs.writeFileSync(path.join(contextDir, 'arquivos.txt'), changedFiles.join('\n'));
      fs.writeFileSync(path.join(contextDir, 'diff.patch'), await git('diff', '--no-ext-diff', '--no-textconv', base, commit));
      fs.writeFileSync(path.join(contextDir, 'commits.txt'), await git('log', '--format=%h %an: %s%n%b', `${base}..${commit}`));

      await use({ dir, gitDir, commit, changedFiles });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
      await git('worktree', 'prune').catch(() => {});
    }
  }

  /** Prepara para commit o que foi alterado em pr/ e devolve o diff. Vazio = nada mudou. */
  async stageChanges(workspace: Workspace): Promise<string> {
    await this.gitInPr(workspace, 'add', '--all');
    return this.gitInPr(workspace, 'diff', '--cached', '--no-ext-diff', '--no-textconv');
  }

  /** Faz o commit do que foi preparado e envia à branch do PR. Devolve o commit. */
  async pushChanges(workspace: Workspace, pr: PullRequestRef, details: PullRequest, message: string): Promise<string> {
    const { displayName, uniqueName } = details.createdBy;
    await this.gitInPr(workspace, '-c', `user.name=${displayName}`, '-c', `user.email=${uniqueName}`, 'commit', '--quiet', '-m', message);
    const commit = (await this.gitInPr(workspace, 'rev-parse', 'HEAD')).trim();
    // Sem --force: se alguém enviou um commit nesse meio-tempo, o Azure recusa.
    await this.gitInPr(workspace, 'push', '--quiet', this.azure.cloneUrl(pr), `${commit}:${details.sourceRefName}`);
    return commit;
  }

  private gitInPr(workspace: Workspace, ...args: string[]): Promise<string> {
    return this.git('--git-dir', workspace.gitDir, '--work-tree', path.join(workspace.dir, 'pr'), ...args);
  }

  /** Cópia local do repositório, reaproveitada entre análises para baixar só o que mudou. */
  private async openMirror(pr: PullRequestRef): Promise<string> {
    const name = crypto.createHash('sha1').update(`${pr.project}/${pr.repo}`.toLowerCase()).digest('hex');
    const mirror = path.join(this.reposDir, `${name}.git`);
    if (!fs.existsSync(path.join(mirror, 'HEAD'))) {
      fs.mkdirSync(mirror, { recursive: true });
      await this.git('init', '--bare', '--quiet', mirror);
    }
    // Arquivos byte a byte, sem converter fim de linha: senão um commit de correção mudaria arquivos que ninguém tocou.
    fs.mkdirSync(path.join(mirror, 'info'), { recursive: true });
    fs.writeFileSync(path.join(mirror, 'info', 'attributes'), '* -text !eol !filter !ident !working-tree-encoding\n');
    return mirror;
  }

  private git(...args: string[]): Promise<string> {
    return runCommand('git', args, {
      env: {
        ...pickEnv('PATH', 'HTTPS_PROXY', 'NO_PROXY', 'SSL_CERT_FILE', 'GIT_SSL_CAINFO'),
        HOME: os.tmpdir(),
        GIT_TERMINAL_PROMPT: '0',
        GIT_LFS_SKIP_SMUDGE: '1',
        GIT_CONFIG_NOSYSTEM: '1',
        // O PAT vai por variável de ambiente: não aparece na URL, no disco nem na lista de processos.
        GIT_CONFIG_COUNT: '2',
        GIT_CONFIG_KEY_0: `http.${this.azure.config.gitUrl}/.extraheader`,
        GIT_CONFIG_VALUE_0: `Authorization: ${this.azure.authorization}`,
        // Um symlink no PR não pode apontar para fora da área de trabalho.
        GIT_CONFIG_KEY_1: 'core.symlinks',
        GIT_CONFIG_VALUE_1: 'false',
      },
    });
  }
}

/** Se a linha existe na versão do PR. O Azure só aceita comentário em linha que exista. */
export function hasLine(workspace: Workspace, file: string, line: number): boolean {
  if (line <= 0 || !workspace.changedFiles.includes(file)) return false;
  try {
    return line <= fs.readFileSync(path.join(workspace.dir, 'pr', file), 'utf8').split('\n').length;
  } catch {
    return false; // arquivo apagado no PR
  }
}
