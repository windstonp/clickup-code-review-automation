#!/usr/bin/env node
// Substitui o Claude nos testes. Reage ao conteúdo de pr/app.js:
//   FALHA_API    -> erro da API
//   BUG          -> aponta um problema (e um falso positivo); depois, continua pendente
//   BUG PARCIAL  -> correção parcial
//   outra coisa  -> sem problemas; itens abertos contam como corrigidos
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

function finding(titulo: string) {
  return {
    titulo, severidade: 'ALTO', bug: true, problema: 'p', impacto: 'i', regra_afetada: 'r', evidencia: 'e', arquivo: 'app.js', linha: 1,
  };
}
