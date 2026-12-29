import crypto from 'node:crypto';
import http from 'node:http';

const MAX_BODY_BYTES = 1_000_000;

interface ServerOptions {
  webhookSecret: string;
  onClickUpEvent: () => void;
}

/** GET /health e POST /webhook/clickup. */
export function createServer({ webhookSecret, onClickUpEvent }: ServerOptions): http.Server {
  return http.createServer((req, res) => {
    const reply = (status: number, body = '') => { res.writeHead(status).end(body); };

    if (req.method === 'GET' && req.url === '/health') return reply(200, 'ok');
    if (req.method !== 'POST' || req.url !== '/webhook/clickup') return reply(404);

    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reply(413);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (res.writableEnded) return;
      if (!isValidSignature(Buffer.concat(chunks), req.headers['x-signature'], webhookSecret)) return reply(400);
      reply(200);
      // O evento só acorda o ciclo; os dados são sempre lidos da API.
      onClickUpEvent();
    });
  });
}

export function isValidSignature(rawBody: Buffer, signature: string | string[] | undefined, secret: string): boolean {
  if (!secret || typeof signature !== 'string') return false;
  const expected = Buffer.from(crypto.createHmac('sha256', secret).update(rawBody).digest('hex'));
  const received = Buffer.from(signature);
  return expected.length === received.length && crypto.timingSafeEqual(expected, received);
}
