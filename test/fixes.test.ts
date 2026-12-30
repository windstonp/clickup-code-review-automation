import assert from 'node:assert/strict';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { ME, startFakeServices } from './support/fake-services.ts';

type Services = Awaited<ReturnType<typeof startFakeServices>>;

/** Demanda do usuário em code review, com PR criado por ele ("bot" é o dono do PAT). */
async function startWithDemand(t: TestContext, options: { dryRun?: boolean } = {}): Promise<Services> {
  const services = await startFakeServices(t, options);
  services.tasks.pai.status = { status: 'code review' };
  services.tasks.pai.assignees = [{ id: ME }];
  return services;
}

const branchContent = (services: Services) => services.git('show', 'feature:app.js');
const branchHead = (services: Services) => services.git('rev-parse', 'feature');
const answers = (services: Services, threadId: number) =>
  services.written.threads[threadId - 1].comments!.slice(1).map((comment) => comment.content!);

test('verifica cada comentário, corrige o que procede e responde', async (t) => {
  const services = await startWithDemand(t);
  const before = branchHead(services);
  const real = services.openThread('bryan', 'o preço sai zerado');
  const wrong = services.openThread('bryan', 'falso alarme');
  const question = services.openThread('bryan', 'dúvida: por que assim?');
  const resolved = services.openThread('bryan', 'já resolvido', 'fixed');
  const answered = services.openThread('bryan', 'já respondido por mim');
  services.replyAs('bot', answered, 'vou ver');

  await services.app.fixes.runCycle();
  assert.equal(branchContent(services), 'corrigido');
  assert.equal(services.git('log', '-1', '--format=%an <%ae>|%P', 'feature'), `João <joao@acme.com>|${before}`);
  assert.equal(services.git('diff', '--name-only', before, 'feature'), 'app.js');
  assert.match(answers(services, real)[0], new RegExp(`Corrigido.*${branchHead(services).slice(0, 8)}[^]*o apontamento procede[^]*troquei o valor`));
  assert.match(answers(services, wrong)[0], /não procede/);
  assert.doesNotMatch(answers(services, real)[0] + answers(services, wrong)[0], /automática/, 'sem assinatura');
  assert.deepEqual(answers(services, question), [], 'dúvida fica para o usuário');
  assert.deepEqual(answers(services, resolved), []);
  assert.deepEqual(answers(services, answered), ['vou ver']);
  assert.ok([real, wrong, question].every((id) => services.written.threads[id - 1].status === 'active'), 'quem comentou é que resolve');
  assert.deepEqual([services.written.votes, services.written.statuses], [[], []]);

  const head = branchHead(services);
  services.restart();
  await services.app.fixes.runCycle();
  assert.equal(branchHead(services), head);
  assert.equal(answers(services, real).length, 1, 'não responde de novo');
});

test('não mexe em PR criado por outra pessoa', async (t) => {
  const services = await startWithDemand(t);
  services.pr.createdBy.id = 'colega';
  const before = branchHead(services);
  const thread = services.openThread('bryan', 'o preço sai zerado');
  await services.app.fixes.runCycle();
  assert.equal(branchHead(services), before);
  assert.deepEqual(answers(services, thread), []);
});

test('não mexe em demanda de outra pessoa', async (t) => {
  const services = await startWithDemand(t);
  services.tasks.pai.assignees = [{ id: 99 }];
  const thread = services.openThread('bryan', 'o preço sai zerado');
  await services.app.fixes.runCycle();
  assert.deepEqual(answers(services, thread), []);
});

test('correção em simulação não envia commit nem resposta, e roda uma vez só', async (t) => {
  const services = await startWithDemand(t, { dryRun: true });
  const before = branchHead(services);
  const thread = services.openThread('bryan', 'o preço sai zerado');
  await services.app.fixes.runCycle();
  assert.equal(branchHead(services), before);
  assert.deepEqual(answers(services, thread), []);
  assert.deepEqual(Object.values(services.app.state.fixes)[0].handled, ['1.1']);
});

test('commit enviado durante a correção não é sobrescrito', async (t) => {
  const services = await startWithDemand(t);
  const thread = services.openThread('bryan', 'o preço sai zerado');
  const known = services.pr.lastMergeSourceCommit;
  services.push('BUG com outra mudança\n');
  const newest = branchHead(services);
  services.pr.lastMergeSourceCommit = known; // o Azure ainda não informou o commit novo

  await services.app.fixes.runCycle();
  assert.equal(branchHead(services), newest);
  assert.deepEqual(answers(services, thread), []);

  services.pr.lastMergeSourceCommit = { commitId: newest };
  await services.app.fixes.runCycle();
  assert.equal(branchContent(services), 'corrigido com outra mudança');
  assert.equal(answers(services, thread).length, 1);
});

test('queda entre o commit e a resposta não corrige nem responde duas vezes', async (t) => {
  const services = await startWithDemand(t);
  const thread = services.openThread('bryan', 'o preço sai zerado');
  const { azure } = services.app;
  const reply = azure.reply.bind(azure);
  azure.reply = async (...args) => {
    await reply(...args);
    throw new Error('queda após responder');
  };
  await services.app.fixes.runCycle();
  const head = branchHead(services);

  services.restart();
  await services.app.fixes.runCycle();
  assert.equal(branchHead(services), head);
  assert.equal(answers(services, thread).length, 1);
  assert.deepEqual(Object.values(services.app.state.fixes)[0].pendingReplies, []);
});

test('para depois de três respostas automáticas na mesma thread', async (t) => {
  const services = await startWithDemand(t);
  const thread = services.openThread('bryan', 'falso 0');
  for (let round = 1; round <= 5; round++) {
    await services.app.fixes.runCycle();
    services.replyAs('bryan', thread, `falso ${round}`);
  }
  assert.equal(answers(services, thread).filter((content) => content.includes('não procede')).length, 3);
});
