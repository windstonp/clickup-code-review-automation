import { createApp } from './app.ts';
import { loadConfig } from './config.ts';
import { createServer } from './server.ts';
import { errorMessage, log } from './shared/log.ts';

const config = loadConfig();
const { tasks, fixes } = createApp(config);

let running = false;
let runAgain = false;

/** Um ciclo por vez. Um evento que chega no meio de um ciclo dispara outro em seguida. */
async function wake(): Promise<void> {
  if (running) {
    runAgain = true;
    return;
  }
  running = true;
  do {
    runAgain = false;
    for (const flow of [tasks, fixes]) {
      try {
        await flow.runCycle();
      } catch (error) {
        log(`ERRO no ciclo: ${errorMessage(error)}`);
      }
    }
  } while (runAgain);
  running = false;
}

const { webhookSecret } = config.clickup;
const server = createServer({ webhookSecret, onClickUpEvent: wake });

server.listen(config.port, () => {
  log([
    `Serviço na porta ${config.port}`,
    config.dryRun ? 'SIMULAÇÃO (nada é alterado)' : 'MODO REAL',
    `webhook ${webhookSecret ? 'ligado' : 'desligado'}`,
    `consulta a cada ${config.pollMs / 1000}s`,
  ].join(' | '));
  wake();
  setInterval(wake, config.pollMs);
});
