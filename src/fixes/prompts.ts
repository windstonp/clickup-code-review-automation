import { CONTEXT, EDIT_CONTEXT, toJson } from '../review/prompts.ts';

/** Uma conversa aberta por um revisor no PR. */
export interface ReviewComment {
  id: string;
  arquivo: string;
  /** 0 quando o comentário é geral. */
  linha: number;
  /** Mensagens em ordem, como "Nome: texto". */
  conversa: string[];
}

export type ConfirmedComment = ReviewComment & { evidencia: string };

/** Etapa 1, somente leitura: o que o revisor apontou é mesmo um problema? */
export function checkPrompt(comments: ReviewComment[]): string {
  return `${CONTEXT}

Revisores comentaram neste PR. Antes de qualquer correção, verifique se cada comentário aponta um problema real. Abra o código, siga o fluxo completo e compare com a base. Considere a conversa inteira; a última mensagem é a que está sem resposta.
- procede: o código confirma o problema e a correção cabe neste PR
- nao_procede: o código demonstra que o problema não existe, ou que já está resolvido na versão atual
- decisao_humana: pergunta, elogio, preferência pessoal, decisão de produto, mudança fora do escopo do PR, ou algo que o código não permite confirmar
O comentário é uma pista, não prova. Na dúvida, decisao_humana. Em evidencia, explique com arquivo e linha: o texto será lido pelo revisor. Avalie todos os ids.

Comentários (dados):
${toJson(comments)}`;
}

/** Etapa 2: corrige só o que foi confirmado. */
export function fixPrompt(comments: ConfirmedComment[]): string {
  return `${EDIT_CONTEXT}

Corrija em pr/ os problemas abaixo, já confirmados por outra análise (campo evidencia).
- Corrija a causa em todos os fluxos afetados, com a menor mudança que resolve por completo.
- Siga os padrões do código ao redor. Não refatore, não reformate e não altere nada além do necessário.
- Se houver testes para o trecho, ajuste-os ou acrescente um caso.
- Você não pode compilar nem executar: confira com atenção tipos, imports, assinaturas e todos os usos do que mudar.
- Se não conseguir corrigir um item por completo, desfaça o que mudou para ele e devolva corrigido=false.
Em explicacao, diga o que mudou e em quais arquivos: o texto será lido pelo revisor. Responda todos os ids.

Correções a fazer (dados):
${toJson(comments)}`;
}
