import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { extractPullRequests } from '../src/clients/pull-request-links.ts';
import { isValidSignature } from '../src/server.ts';
import { PR_LINK } from './support/fake-services.ts';

test('extrai links de PR e recusa outra organização', () => {
  const found = (text: string) => extractPullRequests(text, 'acme').map((pr) => `${pr.project}/${pr.repo}/${pr.id}`);
  assert.deepEqual(found(`veja ${PR_LINK}?_a=files e de novo ${PR_LINK}`), ['Meu Projeto/loja/7']);
  assert.deepEqual(found('https://acme.visualstudio.com/DefaultCollection/P/_git/r/pullrequest/8'), ['P/r/8']);
  assert.deepEqual(found('https://dev.azure.com/acme/_git/r/pullrequest/9'), ['r/r/9']);
  assert.deepEqual(found('https://dev.azure.com/outra/P/_git/r/pullrequest/8'), []);
  assert.deepEqual(found('https://dev.azure.com.evil.com/acme/P/_git/r/pullrequest/8'), []);
});

test('assinatura do webhook', () => {
  const signature = crypto.createHmac('sha256', 's').update('{}').digest('hex');
  assert.equal(isValidSignature(Buffer.from('{}'), signature, 's'), true);
  assert.equal(isValidSignature(Buffer.from('{ }'), signature, 's'), false);
  assert.equal(isValidSignature(Buffer.from('{}'), signature, ''), false);
  assert.equal(isValidSignature(Buffer.from('{}'), undefined, 's'), false);
});
