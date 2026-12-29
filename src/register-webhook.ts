// Uso: npm run webhook -- https://seu-dominio.com/webhook/clickup
import { requestJson } from './shared/request-json.ts';

const EVENTS = ['taskCreated', 'taskUpdated', 'taskStatusUpdated', 'taskCommentPosted'];

const endpoint = process.argv[2];
const { CLICKUP_TOKEN, CLICKUP_TEAM_ID, CLICKUP_API = 'https://api.clickup.com/api/v2' } = process.env;
if (!endpoint?.startsWith('https://') || !CLICKUP_TOKEN || !CLICKUP_TEAM_ID) {
  console.error('Uso: npm run webhook -- https://seu-dominio.com/webhook/clickup (com CLICKUP_TOKEN e CLICKUP_TEAM_ID no .env)');
  process.exit(1);
}

const webhook = await requestJson<{ id: string; webhook: { secret: string } }>(
  `${CLICKUP_API}/team/${CLICKUP_TEAM_ID}/webhook`,
  {
    method: 'POST',
    headers: { Authorization: CLICKUP_TOKEN },
    body: { endpoint, events: EVENTS, ...webhookLocation() },
  },
);
console.log(`Webhook ${webhook.id} criado. Coloque no .env e reinicie o serviço:\nCLICKUP_WEBHOOK_SECRET=${webhook.webhook.secret}`);

/** O ClickUp aceita um local por webhook. Com mais de um, registra no workspace; o serviço filtra depois. */
function webhookLocation(): { list_id?: number; space_id?: number } {
  const lists = commaSeparated(process.env.CLICKUP_LIST_IDS);
  const spaces = commaSeparated(process.env.CLICKUP_SPACE_IDS);
  if (lists.length === 1) return { list_id: Number(lists[0]) };
  if (!lists.length && spaces.length === 1) return { space_id: Number(spaces[0]) };
  return {};
}

function commaSeparated(value = ''): string[] {
  return value.split(',').map((item) => item.trim()).filter(Boolean);
}
