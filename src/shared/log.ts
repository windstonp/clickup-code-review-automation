export function log(message: string): void {
  console.log(new Date().toISOString(), message);
}

const alreadyLogged = new Set<string>();

/** Para avisos que se repetiriam a cada ciclo. */
export function logOnce(message: string): void {
  if (alreadyLogged.has(message)) return;
  alreadyLogged.add(message);
  log(message);
}

/** A falha de uma task não impede as outras; ela é tentada de novo no próximo ciclo. */
export async function logFailure(taskId: string, action: () => Promise<void>): Promise<void> {
  try {
    await action();
  } catch (error) {
    log(`ERRO na task ${taskId}: ${errorMessage(error)}`);
  }
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
