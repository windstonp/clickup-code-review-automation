import path from 'node:path';

export interface ClickUpConfig {
  apiUrl: string;
  token: string;
  teamId: string;
  listIds: string[];
  spaceIds: string[];
  webhookSecret: string;
  reviewTag: string;
  statuses: { planning: string; inProgress: string; complete: string; codeReview: string };
}

export interface AzureConfig {
  organization: string;
  apiUrl: string;
  gitUrl: string;
  pat: string;
  /** Vazio = descobrir pelo PAT. */
  reviewerId: string;
}

export interface ClaudeConfig {
  command: string;
  /** Só a credencial escolhida, no formato de variável de ambiente que o Claude Code espera. */
  credentials: Record<string, string>;
  model: string;
  budgetUsd: number;
  timeoutMs: number;
  reviewPromptFile: string;
}

export interface Config {
  dryRun: boolean;
  dataDir: string;
  stateFile: string;
  port: number;
  pollMs: number;
  maxAttempts: number;
  clickup: ClickUpConfig;
  azure: AzureConfig;
  claude: ClaudeConfig;
}

/** Lê e valida as variáveis de ambiente. Todas estão descritas em .env.example. */
export function loadConfig(): Config {
  // Só o texto exato "false" liga o modo real.
  const dryRun = process.env.DRY_RUN !== 'false';
  const dataDir = path.resolve(optional('DATA_DIR', './data'));

  return {
    dryRun,
    dataDir,
    // O modo de simulação usa um estado próprio, para não contaminar o real.
    stateFile: path.join(dataDir, dryRun ? 'state-dry-run.json' : 'state.json'),
    port: Number(optional('PORT', '3000')),
    pollMs: positiveNumber('POLL_SECONDS', 120) * 1000,
    maxAttempts: positiveNumber('MAX_ATTEMPTS', 5),
    clickup: loadClickUpConfig(),
    azure: loadAzureConfig(),
    claude: loadClaudeConfig(),
  };
}

function loadClickUpConfig(): ClickUpConfig {
  const listIds = commaSeparated('CLICKUP_LIST_IDS');
  const spaceIds = commaSeparated('CLICKUP_SPACE_IDS');
  if (!listIds.length && !spaceIds.length) {
    throw new Error('Informe CLICKUP_LIST_IDS ou CLICKUP_SPACE_IDS para limitar quais tasks são monitoradas');
  }
  return {
    apiUrl: optional('CLICKUP_API', 'https://api.clickup.com/api/v2'),
    token: required('CLICKUP_TOKEN'),
    teamId: required('CLICKUP_TEAM_ID'),
    listIds,
    spaceIds,
    webhookSecret: optional('CLICKUP_WEBHOOK_SECRET', ''),
    reviewTag: optional('REVIEW_TAG', '[CODE REVIEW]').toLowerCase(),
    statuses: {
      planning: optional('STATUS_PLANNING', 'planning').toLowerCase(),
      inProgress: optional('STATUS_IN_PROGRESS', 'in progress').toLowerCase(),
      complete: optional('STATUS_COMPLETE', 'complete').toLowerCase(),
      codeReview: optional('STATUS_CODE_REVIEW', 'code review').toLowerCase(),
    },
  };
}

function loadAzureConfig(): AzureConfig {
  const organization = required('ADO_ORG');
  const apiUrl = optional('ADO_BASE', `https://dev.azure.com/${encodeURIComponent(organization)}`);
  return {
    organization,
    apiUrl,
    gitUrl: optional('ADO_GIT_BASE', apiUrl),
    pat: required('ADO_PAT'),
    reviewerId: optional('ADO_REVIEWER_ID', ''),
  };
}

function loadClaudeConfig(): ClaudeConfig {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  return {
    command: optional('CLAUDE_BIN', 'claude'),
    credentials: apiKey
      ? { ANTHROPIC_API_KEY: apiKey }
      : { CLAUDE_CODE_OAUTH_TOKEN: required('CLAUDE_CODE_OAUTH_TOKEN') },
    model: optional('CLAUDE_MODEL', 'opus'),
    budgetUsd: positiveNumber('MAX_BUDGET_USD', 10),
    timeoutMs: positiveNumber('CLAUDE_TIMEOUT_MINUTES', 40) * 60_000,
    reviewPromptFile: path.resolve(optional('REVIEW_PROMPT_FILE', './prompts/code-review.md')),
  };
}

// Uma variável vazia no .env vale o mesmo que ausente.

function optional(name: string, fallback: string): string {
  return process.env[name] || fallback;
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Variável obrigatória ausente: ${name}`);
  return value;
}

function positiveNumber(name: string, fallback: number): number {
  const value = Number(process.env[name] || fallback);
  if (!Number.isFinite(value) || value <= 0) throw new Error(`${name} precisa ser um número maior que zero`);
  return value;
}

function commaSeparated(name: string): string[] {
  return optional(name, '').split(',').map((item) => item.trim()).filter(Boolean);
}
