#!/usr/bin/env node
// Substitui o Claude nos testes. Reage ao conteúdo de pr/app.js:
//   FALHA_API    -> erro da API
//   BUG          -> aponta um problema (e um falso positivo); depois, continua pendente
//   BUG PARCIAL  -> correção parcial
//   outra coisa  -> sem problemas; itens abertos contam como corrigidos
// Nos comentários de revisores: "falso" não procede, "dúvida" é decisão humana, o resto procede.
import fs from 'node:fs';

const prompt = fs.readFileSync(0, 'utf8');
const code = fs.readFileSync('pr/app.js', 'utf8');
fs.readFileSync('base/app.js');
fs.readFileSync('contexto/diff.patch');

const leaked = Object.keys(process.env).filter((name) => /CLICKUP|ADO_/.test(name));
if (leaked.length) {
  console.error('tokens vazaram', leaked);
  process.exit(1);
}

if (code.includes('FALHA_API')) {
  console.log(JSON.stringify({ is_error: true, subtype: 'success', result: 'erro simulado' }));
} else {
  console.log(JSON.stringify({ is_error: false, subtype: 'success', total_cost_usd: 0, structured_output: answer() }));
}

function answer() {
  if (prompt.includes('Comentários (dados)')) {
    assertTools('Read,Grep,Glob');
    const situation = (text: string) => (text.includes('falso') ? 'nao_procede' : text.includes('dúvida') ? 'decisao_humana' : 'procede');
    return { itens: promptData().map(({ id, conversa }) => ({ id, situacao: situation(conversa.at(-1)!), evidencia: 'app.js:1' })) };
  }
  if (prompt.includes('Correções a fazer (dados)')) {
    assertTools('Read,Grep,Glob,Edit,Write');
    fs.writeFileSync('pr/app.js', code.replace('BUG', 'corrigido'));
    fs.writeFileSync('pr/.git', 'gitdir: /adulterado'); // o serviço não pode confiar neste arquivo
    return { itens: promptData().map(({ id }) => ({ id, corrigido: true, explicacao: 'troquei o valor' })) };
  }

  const ids = [...new Set([...prompt.matchAll(/"id": "(CR-\w+)"/g)].map((match) => match[1]))];

  if (prompt.includes('segundo revisor')) {
    // O segundo apontamento é um falso positivo e deve ser descartado.
    return { avaliacoes: ids.map((id, index) => ({ id, procede: index === 0, motivo: 'm' })) };
  }
  if (prompt.includes('Itens (dados)')) {
    const situacao = !code.includes('BUG') ? 'corrigido' : code.includes('PARCIAL') ? 'parcial' : 'pendente';
    return { itens: ids.map((id) => ({ id, situacao, evidencia: 'app.js:1' })) };
  }
  return {
    analise_completa: true,
    motivo_incompleta: '',
    problemas: code.includes('BUG') ? [finding('Preço zerado'), finding('Falso positivo')] : [],
  };
}

function promptData(): { id: string; conversa: string[] }[] {
  return JSON.parse(prompt.split('(dados):\n')[1]);
}

function assertTools(expected: string) {
  const tools = process.argv[process.argv.indexOf('--tools') + 1];
  if (tools !== expected) throw new Error(`ferramentas inesperadas: ${tools}`);
}

function finding(titulo: string) {
  return {
    titulo, severidade: 'ALTO', bug: true, problema: 'p', impacto: 'i', regra_afetada: 'r', evidencia: 'e', arquivo: 'app.js', linha: 1,
  };
}
