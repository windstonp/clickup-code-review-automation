/** Textos que o serviço responde nas threads dos revisores. */

/** Marca as respostas automáticas, para contar quantas a thread já teve. */
export const SIGNATURE = '_Correção automática_';

export function fixedReply(evidence: string, fix: string, commit: string): string {
  return `✅ **Corrigido** no commit \`${commit.slice(0, 8)}\`.

- **Verificação:** o apontamento procede. ${evidence}
- **Correção:** ${fix}

${SIGNATURE}`;
}

export function rejectedReply(evidence: string): string {
  return `☑️ **Verificado: não procede. Nenhuma alteração foi feita.**

${evidence}

${SIGNATURE}`;
}
