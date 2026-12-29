/** Formatos de resposta pedidos ao Claude. Cada interface descreve o schema logo abaixo dela. */

export interface CheckAnswer {
  itens: {
    id: string;
    situacao: 'procede' | 'nao_procede' | 'decisao_humana';
    evidencia: string;
  }[];
}

const text = { type: 'string' };

export const CHECK_SCHEMA = {
  type: 'object',
  required: ['itens'],
  properties: {
    itens: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'situacao', 'evidencia'],
        properties: {
          id: text,
          situacao: { enum: ['procede', 'nao_procede', 'decisao_humana'] },
          evidencia: text,
        },
      },
    },
  },
};

export interface FixAnswer {
  itens: { id: string; corrigido: boolean; explicacao: string }[];
}

export const FIX_SCHEMA = {
  type: 'object',
  required: ['itens'],
  properties: {
    itens: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'corrigido', 'explicacao'],
        properties: {
          id: text,
          corrigido: { type: 'boolean', description: 'false se o item não pôde ser corrigido por completo' },
          explicacao: { type: 'string', description: 'o que mudou e em quais arquivos, ou por que não foi corrigido' },
        },
      },
    },
  },
};
