import type { ReviewItem, TrackedPullRequest } from './state.ts';

/** Textos que o serviço escreve no PR. */

const SEVERITY_ICON = { GRAVE: '🔴', ALTO: '🟠', 'MÉDIO': '🟡', BAIXO: '🔵' };

export function findingComment(item: ReviewItem): string {
  const details = [
    `- **Problema:** ${item.problema}`,
    `- **Impacto:** ${item.impacto}`,
    item.regra_afetada && `- **Regra afetada:** ${item.regra_afetada}`,
    `- **Evidência:** ${item.evidencia}`,
    item.arquivo && `- **Local:** \`${item.arquivo}${item.linha > 0 ? `:${item.linha}` : ''}\``,
  ].filter(Boolean).join('\n');

  return `### ${SEVERITY_ICON[item.severidade]} ${item.bug ? 'BUG/FALHA — ' : ''}${item.severidade}: ${item.titulo}

${details}

_Code review automático · ${item.id}_`;
}

export const fixedReply = (evidence: string) => `✅ **Corrigido.** ${evidence}`;
export const partialReply = (evidence: string) => `⚠️ **Correção parcial.** ${evidence}`;
export const withdrawnReply = (evidence: string) => `☑️ **Apontamento retirado: não procede.** ${evidence}`;

export function approvalComment(pr: TrackedPullRequest, commit: string): string {
  const fixed = pr.items.filter((item) => item.status === 'corrigido').length;
  const summary = `Commit analisado: \`${commit.slice(0, 8)}\`.${fixed ? ` Itens corrigidos: ${fixed}.` : ''}`;
  return `✅ **Code review concluído: nenhum item pendente.**\n\n${summary}\n\n_Code review automático_`;
}
