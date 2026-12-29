import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ClaudeConfig } from '../config.ts';
import { log } from '../shared/log.ts';
import { pickEnv, runCommand } from '../shared/run-command.ts';

interface Question {
  /** Nome da etapa, para o log. */
  step: string;
  prompt: string;
  /** JSON Schema da resposta. */
  schema: object;
  /** Pasta que o Claude pode ler. */
  cwd: string;
  systemPromptFile?: string;
  /** Permite alterar arquivos dentro de cwd. Sem isto, é somente leitura. */
  canEdit?: boolean;
}

interface CliResult {
  is_error: boolean;
  subtype: string;
  result?: string;
  total_cost_usd?: number;
  structured_output?: unknown;
}

/** Claude Code em modo não interativo. Nunca executa comandos nem acessa a web. */
export class Claude {
  private readonly config: ClaudeConfig;

  constructor(config: ClaudeConfig) {
    this.config = config;
  }

  /** Faz uma pergunta e devolve a resposta no formato do schema. O chamador garante que T corresponde a ele. */
  async ask<T>({ step, prompt, schema, cwd, systemPromptFile, canEdit = false }: Question): Promise<T> {
    const { command, credentials, model, budgetUsd, timeoutMs } = this.config;
    const startedAt = Date.now();
    const args = [
      // Sem --bare: ele remove Grep e Glob, e sem busca não há como auditar as regras existentes.
      // --restricted e --safe-mode já ignoram settings, hooks, CLAUDE.md e MCP vindos do repositório.
      '--restricted', '--safe-mode', '-p',
      '--tools', canEdit ? 'Read,Grep,Glob,Edit,Write' : 'Read,Grep,Glob',
      '--strict-mcp-config',
      '--permission-mode', canEdit ? 'acceptEdits' : 'dontAsk',
      '--no-session-persistence',
      '--model', model,
      '--max-budget-usd', String(budgetUsd),
      '--output-format', 'json',
      '--json-schema', JSON.stringify(schema),
    ];
    if (systemPromptFile) args.push('--append-system-prompt-file', systemPromptFile);

    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-home-'));
    let output: string;
    try {
      output = await runCommand(command, args, {
        cwd,
        // Sem os tokens do ClickUp e do Azure: o código do PR não é confiável.
        env: {
          ...pickEnv('PATH', 'HTTPS_PROXY', 'NO_PROXY', 'NODE_EXTRA_CA_CERTS'),
          HOME: home,
          ...credentials,
        },
        input: prompt,
        timeoutMs,
      });
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }

    const result = JSON.parse(output) as CliResult;
    // Falha nunca vira "nenhum problema": sem saída estruturada, a etapa inteira é refeita.
    if (result.is_error || !result.structured_output) {
      throw new Error(`Claude não concluiu a etapa "${step}": ${result.subtype} ${(result.result || '').slice(0, 300)}`);
    }
    const seconds = Math.round((Date.now() - startedAt) / 1000);
    log(`  ${step}: ${seconds}s, US$ ${(result.total_cost_usd || 0).toFixed(2)}`);
    return result.structured_output as T;
  }
}
