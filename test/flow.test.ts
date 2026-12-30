import assert from 'node:assert/strict';
import test from 'node:test';
import { ME, PR_LINK, startFakeServices } from './support/fake-services.ts';

test('fluxo completo: aponta, acompanha, confirma, aprova e conclui', async (t) => {
  const services = await startFakeServices(t);
  const { statuses, threads, votes } = services.written;

  await services.runCycle();
  assert.deepEqual(statuses, ['in progress']);
  assert.equal(threads.length, 1, 'o falso positivo não é comentado');
  assert.match(threads[0].comments![0].content!, /BUG\/FALHA — ALTO: Preço zerado/);
  assert.doesNotMatch(threads[0].comments![0].content!, /automático|CR-/, 'sem assinatura');
  assert.equal(threads[0].threadContext!.filePath, '/app.js');

  await services.runCycle();
  assert.equal(threads[0].comments!.length, 1, 'sem mudança, sem novo comentário');

  services.push('BUG PARCIAL\n');
  services.restart(); // no meio do processo
  await services.runCycle();
  assert.match(threads[0].comments![1].content!, /Correção parcial/);
  assert.deepEqual(votes, []);

  services.push('corrigido\n');
  await services.runCycle();
  assert.match(threads[0].comments![2].content!, /Corrigido/);
  assert.equal(threads[0].status, 'fixed');
  assert.deepEqual(votes, [10]);
  assert.deepEqual(statuses, ['in progress', 'complete']);
  assert.match(threads[1].comments![0].content!, /nenhum item pendente/);
  assert.doesNotMatch(threads[1].comments![0].content!, /automático/);

  await services.runCycle();
  assert.deepEqual(votes, [10]);
  assert.equal(services.tasks.outra.status!.status, 'planning', 'task sem a tag não é tocada');
});

test('sem link espera em planning e começa quando o link é comentado', async (t) => {
  const services = await startFakeServices(t, { linkOn: 'none', code: 'limpo\n' });
  await services.runCycle();
  assert.deepEqual(services.written.statuses, []);

  services.commentLink();
  await services.runCycle();
  assert.deepEqual(services.written.statuses, ['in progress', 'complete']);
  assert.deepEqual(services.written.votes, [10]);
});

test('só pega task atribuída ao dono do token', async (t) => {
  const services = await startFakeServices(t, { code: 'limpo\n' });
  services.tasks.rev.assignees = [{ id: 99 }];
  await services.runCycle();
  assert.deepEqual(services.written, { statuses: [], votes: [], threads: [] });

  services.tasks.rev.assignees.push({ id: ME });
  await services.runCycle();
  assert.deepEqual(services.written.votes, [10]);
});

test('resposta de uma pessoa provoca nova verificação', async (t) => {
  const services = await startFakeServices(t);
  await services.runCycle();
  const { reviewer } = services.app;
  const verify = reviewer.verify.bind(reviewer);
  const received: string[][] = [];
  reviewer.verify = (workspace, items, replies) => {
    received.push(...Object.values(replies));
    return verify(workspace, items, replies);
  };

  services.replyAs('dev', 1, 'já tratado em outro lugar');
  await services.runCycle();
  await services.runCycle();
  assert.deepEqual(received, [['dev: já tratado em outro lugar']], 'verifica uma vez só');
});

test('dois PRs com o mesmo código recebem um review só', async (t) => {
  const services = await startFakeServices(t);
  services.tasks.pai.description += ` e ${PR_LINK.replace(/7$/, '8')}`;
  await services.runCycle();
  assert.deepEqual(services.app.state.tasks.rev.prs.map((pr) => pr.id), [7]);
  assert.equal(services.written.threads.length, 1);
});

test('erro do Claude não aprova', async (t) => {
  const services = await startFakeServices(t, { linkOn: 'comment', code: 'FALHA_API\n' });
  await services.runCycle();
  assert.deepEqual(services.written.votes, []);
  assert.deepEqual(services.written.statuses, ['in progress']);
  assert.equal(services.app.state.tasks.rev.prs[0].failure!.count, 1);
});

test('commit enviado durante o review impede a aprovação', async (t) => {
  const services = await startFakeServices(t, { code: 'limpo\n' });
  const { reviewer } = services.app;
  const review = reviewer.review.bind(reviewer);
  reviewer.review = async (...args) => {
    const findings = await review(...args);
    services.push('BUG\n');
    return findings;
  };
  await services.runCycle();
  assert.deepEqual(services.written.votes, []);
});

test('queda ao publicar não duplica comentário', async (t) => {
  const services = await startFakeServices(t);
  const { azure } = services.app;
  const createThread = azure.createThread.bind(azure);
  azure.createThread = async (...args) => {
    await createThread(...args);
    throw new Error('queda após publicar');
  };
  await services.runCycle();

  services.restart();
  await services.runCycle();
  assert.equal(services.written.threads.length, 1);
  assert.equal(services.app.state.tasks.rev.prs[0].items[0].threadId, 1);
});

test('task movida por uma pessoa encerra o acompanhamento', async (t) => {
  const services = await startFakeServices(t);
  await services.runCycle();
  services.tasks.rev.status = { status: 'blocked' };
  services.push('corrigido\n');
  await services.runCycle();
  assert.deepEqual(services.written.votes, []);
  assert.equal(services.app.state.tasks.rev.active, false);
});

test('simulação não escreve nada', async (t) => {
  const services = await startFakeServices(t, { dryRun: true, code: 'limpo\n' });
  await services.runCycle();
  await services.runCycle();
  assert.deepEqual(services.written, { statuses: [], votes: [], threads: [] });
});
