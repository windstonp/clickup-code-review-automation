/** Textos que o serviço responde nas threads dos revisores. */

export function fixedReply(evidence: string, fix: string, commit: string): string {
  return `✅ **Corrigido** no commit \`${commit.slice(0, 8)}\`.

- **Verificação:** o apontamento procede. ${evidence}
- **Correção:** ${fix}`;
}

export function rejectedReply(evidence: string): string {
  return `☑️ **Verificado: não procede. Nenhuma alteração foi feita.**

${evidence}`;
}
