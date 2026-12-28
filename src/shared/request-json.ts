const MAX_ATTEMPTS = 4;
const REQUEST_TIMEOUT_MS = 30_000;
const MAX_RETRY_AFTER_SECONDS = 60;

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH';
  headers?: Record<string, string>;
  body?: unknown;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Chamada HTTP que devolve JSON. Só repete o que é seguro repetir: GET, ou qualquer método em 429. */
export async function requestJson<T>(url: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', headers = {}, body } = options;
  const label = `${method} ${new URL(url).pathname}`;

  for (let attempt = 1; ; attempt++) {
    const canRetry = attempt < MAX_ATTEMPTS;
    let response: Response;
    try {
      response = await fetch(url, {
        method,
        headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        redirect: 'manual',
      });
    } catch (error) {
      if (method === 'GET' && canRetry) {
        await sleep(attempt * 1000);
        continue;
      }
      throw new Error(`${label}: ${(error as Error).message}`);
    }

    const text = await response.text();
    // O Azure responde 203 ou 302 com a página de login quando o PAT é inválido.
    if (response.ok && response.status !== 203) return parseJson<T>(text, label);

    const isTemporary = response.status === 429 || (method === 'GET' && response.status >= 500);
    if (!isTemporary || !canRetry) {
      throw new Error(`${label}: HTTP ${response.status} ${text.slice(0, 300)}`);
    }
    const retryAfter = Number(response.headers.get('retry-after'));
    await sleep(retryAfter > 0 ? Math.min(retryAfter, MAX_RETRY_AFTER_SECONDS) * 1000 : attempt * 2000);
  }
}

function parseJson<T>(text: string, label: string): T {
  try {
    return JSON.parse(text || '{}') as T;
  } catch {
    throw new Error(`${label}: resposta não é JSON`);
  }
}
