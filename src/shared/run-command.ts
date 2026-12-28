import { spawn } from 'node:child_process';
import path from 'node:path';

const DEFAULT_TIMEOUT_MS = 10 * 60_000;

interface RunOptions {
  /** Ambiente completo do processo. Nada é herdado, para não vazar tokens. */
  env: NodeJS.ProcessEnv;
  cwd?: string;
  input?: string;
  timeoutMs?: number;
}

/** Executa um programa e devolve o stdout. Rejeita se ele falhar ou estourar o tempo. */
export function runCommand(command: string, args: string[], options: RunOptions): Promise<string> {
  const { env, cwd, input = '', timeoutMs = DEFAULT_TIMEOUT_MS } = options;
  const name = path.basename(command);

  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeoutMs);

    child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk));
    // O processo pode terminar sem ler a entrada; o código de saída é que diz se houve erro.
    child.stdin.on('error', () => {});
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      const output = Buffer.concat(stdout).toString('utf8');
      if (timedOut) return reject(new Error(`${name} excedeu o tempo limite`));
      if (code === 0) return resolve(output);
      const detail = Buffer.concat(stderr).toString('utf8') || output;
      reject(new Error(`${name} ${args[0]} saiu com código ${code}: ${detail.slice(0, 500)}`));
    });
    child.stdin.end(input);
  });
}

/** Copia do ambiente atual somente as variáveis citadas. */
export function pickEnv(...names: string[]): NodeJS.ProcessEnv {
  return Object.fromEntries(names.filter((name) => process.env[name]).map((name) => [name, process.env[name]]));
}
