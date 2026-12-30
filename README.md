# Code review automático: ClickUp + Azure DevOps + Claude

## O que acontece

1. Uma task (ou subtask) com `[CODE REVIEW]` no título está em **planning** e **atribuída a você** (o dono do `CLICKUP_TOKEN`).
2. O serviço procura o link do PR na própria task (comentários e descrição). Se não achar, procura na task pai.
   Sem link de PR ativo, a task continua em planning e é conferida de novo a cada ciclo.
3. Com o link, a task vai para **in progress** e o review roda com `prompts/code-review.md`.
4. Uma segunda leitura descarta apontamentos que não procedem. Cada um que sobra vira uma thread no PR.
5. A cada commit novo, ou resposta de alguém nessas threads, os itens abertos são conferidos:
   - corrigido: comenta e resolve a thread
   - parcial: comenta o que ainda falta
   - não procede: comenta o motivo e fecha a thread
   - sem mudança: não comenta, para não poluir o PR
6. Com tudo corrigido, roda mais um review completo com a mesma checagem. Achou algo, volta ao passo 5.
7. Sem mais nada: **approve** no PR e task em **complete**.

Se a task tiver mais de um PR, só conclui quando todos forem aprovados. PRs com o mesmo código (uma branch, vários
destinos) recebem um review só, no primeiro link; os outros não são comentados nem aprovados. Se alguém mudar a task de
"in progress" para outro status, o serviço para de acompanhá-la. Voltar para planning recomeça.
PR em rascunho espera ser publicado. PR mesclado sem aprovação do serviço fica para conferência manual.

## Correção dos seus PRs

Para as suas demandas em **code review** (`STATUS_CODE_REVIEW`), o serviço trata o que os revisores comentam no PR:

1. Pega as threads abertas em que a última mensagem não é sua. Se você já respondeu, ele não interfere.
2. Uma análise somente leitura verifica se cada comentário aponta um problema real:
   - **procede**: um agente corrige, o serviço envia um commit à branch do PR e responde com a verificação, a correção e o commit
   - **não procede**: responde o motivo, sem mudar o código
   - **pergunta, preferência ou decisão de produto**: não responde; avisa no log que precisa de você
3. O revisor confere, resolve a thread e aprova. O merge continua com você.

Só mexe em PR **criado pelo dono do `ADO_PAT`**, e nunca usa push forçado. Depois de 3 respostas automáticas na mesma
thread, para e deixa com você. **O agente não compila nem roda os testes do projeto**: confira a pipeline do PR.

## Credenciais

| Variável | Onde obter |
|---|---|
| `CLICKUP_TOKEN` | ClickUp, nas configurações do usuário, em API |
| `CLICKUP_TEAM_ID` | Número logo após `app.clickup.com/` na URL |
| `CLICKUP_LIST_IDS` ou `CLICKUP_SPACE_IDS` | URL da lista ou do space monitorado |
| `ADO_PAT` | Azure DevOps, Personal access tokens, escopo **Code: Read & write** |
| `ANTHROPIC_API_KEY` | Claude Console (ou `CLAUDE_CODE_OAUTH_TOKEN`, de `claude setup-token`) |

O serviço comenta, aprova e envia commits como o dono do `ADO_PAT`. A correção dos seus PRs exige que o PAT seja **seu**.
Se usar só o review, prefira uma conta de serviço: com a sua, as aprovações saem no seu nome e suas respostas nas
threads são ignoradas, por parecerem do próprio serviço.

## Rodar

```bash
cp .env.example .env      # preencha; não faça commit deste arquivo
docker compose up --build -d
docker compose logs -f
```

Depois de mudar o `.env`, rode `docker compose up -d` de novo. O `docker compose restart` não relê o arquivo.

Sem Docker: Node 22.18+, git e `npm install -g @anthropic-ai/claude-code@2.1.358`, depois `npm start`.

`DRY_RUN=true` faz os reviews e as correções de verdade (e consome créditos do Claude), mas só mostra no log o que faria.
Cada task é simulada uma vez. Quando estiver satisfeito, mude para `false` e rode `docker compose up -d`.

## Webhook (opcional)

Sem webhook, o serviço consulta o ClickUp a cada `POLL_SECONDS`. Para reagir na hora, exponha a porta
50000 por HTTPS e registre o endereço:

```bash
docker compose run --rm code-review node src/register-webhook.ts https://seu-dominio.com/webhook/clickup
```

Copie o segredo exibido para `CLICKUP_WEBHOOK_SECRET` e rode `docker compose up -d`. A consulta periódica continua ativa e
cobre eventos perdidos. Mudanças no PR são sempre percebidas pela consulta.

## Segurança

- O Claude só lê arquivos (e, na correção, edita os da pasta temporária): não executa o código do PR, não acessa a web nem recebe os tokens do ClickUp e do Azure.
- Erro, tempo esgotado ou análise incompleta nunca aprovam. Commit enviado durante o review também impede a aprovação.
- Quem escreve o código do PR pode tentar influenciar o revisor com texto no próprio código. As instruções
  mandam ignorar isso, mas a proteção não é absoluta. Em branches críticas, mantenha um revisor humano obrigatório.
- Depois do approve o serviço não acompanha mais o PR. Ative no Azure a política da branch que
  zera os votos quando há commits novos.

## Limites

- Uma instância só, um review por vez. PR de fork não é suportado.
- Links dentro de respostas a comentários do ClickUp não são lidos; o link deve estar no comentário principal.
- `MAX_BUDGET_USD` vale por chamada ao Claude, não por PR. O custo de cada etapa aparece no log.
- Após `MAX_ATTEMPTS` falhas seguidas, espera um commit ou uma resposta nova.

## Código

TypeScript executado direto pelo Node, sem etapa de build. O `tsc` só confere os tipos.

```
src/
  index.ts                  ponto de entrada: consulta periódica e servidor
  app.ts                    monta as peças do serviço
  config.ts                 lê e valida o .env
  server.ts                 /health e webhook do ClickUp
  register-webhook.ts       comando avulso que cadastra o webhook
  review/                   as regras do serviço
    task-flow.ts            acompanha a task: planning -> in progress -> complete
    pull-request-flow.ts    leva o PR do primeiro review até a aprovação
    reviewer.ts             as três etapas com o Claude: revisar, validar, verificar
    prompts.ts, schemas.ts  o que é perguntado ao Claude e o formato da resposta
    workspace.ts            baixa o código do PR em uma pasta temporária
    publisher.ts            envia ao PR o que está pendente, sem duplicar
    comments.ts             textos dos comentários
    state.ts                o que fica salvo em disco
  fixes/                    correção dos seus PRs: fix-flow.ts é o fluxo
  clients/                  ClickUp, Azure DevOps, Claude e leitura de links de PR
  shared/                   log, HTTP e execução de programas
prompts/code-review.md      o roteiro de review do time
test/                       cenários; test/support/ tem os serviços falsos
```

Para entender o serviço, comece por `task-flow.ts` e siga para `pull-request-flow.ts`.

## Testes

```bash
npm install          # só na primeira vez
npm run typecheck
npm test             # exige Node 22.18+
```

Os testes simulam ClickUp, Azure, git e Claude localmente, sem credenciais. Sem Node 22 instalado, rode pelo Docker:

```bash
docker build -t code-review-test .
docker run --rm -v ./test:/app/test:ro code-review-test npm test
```
