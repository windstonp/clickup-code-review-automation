const MAX_RETRY_MINUTES = 60;

/** Falhas seguidas diante da mesma situação (fingerprint). Uma novidade no PR zera a contagem. */
export interface Failure {
  fingerprint: string;
  count: number;
  retryAt: number;
}

export function failureFor(previous: Failure | undefined, fingerprint: string): Failure {
  return previous?.fingerprint === fingerprint ? previous : { fingerprint, count: 0, retryAt: 0 };
}

export function mustWait(failure: Failure, maxAttempts: number): boolean {
  return failure.count >= maxAttempts || Date.now() < failure.retryAt;
}

/** Conta a falha e adia a próxima tentativa, cada vez por mais tempo. */
export function registerFailure(failure: Failure): void {
  failure.count++;
  failure.retryAt = Date.now() + Math.min(MAX_RETRY_MINUTES, 2 ** failure.count) * 60_000;
}
