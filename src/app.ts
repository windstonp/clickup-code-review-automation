import { AzureDevOps } from './clients/azure-devops.ts';
import { Claude } from './clients/claude.ts';
import { ClickUp } from './clients/clickup.ts';
import type { Config } from './config.ts';
import { FixFlow } from './fixes/fix-flow.ts';
import { Publisher } from './review/publisher.ts';
import { PullRequestFlow } from './review/pull-request-flow.ts';
import { Reviewer } from './review/reviewer.ts';
import { StateStore } from './review/state.ts';
import { TaskFlow } from './review/task-flow.ts';
import { WorkspaceFactory } from './review/workspace.ts';

/** Monta o serviço. As peças são devolvidas para que os testes possam observá-las. */
export function createApp(config: Config) {
  const { dryRun, maxAttempts } = config;
  const state = new StateStore(config.stateFile);
  const clickup = new ClickUp(config.clickup, dryRun);
  const azure = new AzureDevOps(config.azure, dryRun);
  const claude = new Claude(config.claude);
  const reviewer = new Reviewer(claude, config.claude.reviewPromptFile);
  const publisher = new Publisher(azure, state);
  const workspaces = new WorkspaceFactory(azure, config.dataDir);
  const pullRequests = new PullRequestFlow({ azure, state, reviewer, publisher, workspaces, dryRun, maxAttempts });
  const tasks = new TaskFlow({ config, clickup, azure, state, pullRequests });
  const fixes = new FixFlow({ config, clickup, azure, state, claude, workspaces });
  return { tasks, fixes, state, azure, reviewer };
}
