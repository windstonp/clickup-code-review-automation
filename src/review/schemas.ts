/** Formatos de resposta pedidos ao Claude. Cada interface descreve o schema logo abaixo dela. */

export interface Finding {
  titulo: string;
  severidade: 'GRAVE' | 'ALTO' | 'MÉDIO' | 'BAIXO';
  bug: boolean;
  problema: string;
  impacto: string;
  regra_afetada: string;
  evidencia: string;
  arquivo: string;
  linha: number;
}

export interface ReviewAnswer {
  analise_completa: boolean;
  motivo_incompleta: string;
  problemas: Finding[];
}

const text = { type: 'string' };

export const REVIEW_SCHEMA = {
  type: 'object',
  required: ['analise_completa', 'motivo_incompleta', 'problemas'],
  properties: {
    analise_completa: { type: 'boolean', description: 'false se alguma parte relevante do PR não pôde ser analisada' },
    motivo_incompleta: text,
    problemas: {
      type: 'array',
      items: {
        type: 'object',
        required: ['titulo', 'severidade', 'bug', 'problema', 'impacto', 'regra_afetada', 'evidencia', 'arquivo', 'linha'],
        properties: {
          titulo: text,
          severidade: { enum: ['GRAVE', 'ALTO', 'MÉDIO', 'BAIXO'] },
          bug: { type: 'boolean', description: 'true quando também é BUG/FALHA' },
          problema: text,
          impacto: text,
          regra_afetada: { type: 'string', description: 'vazio quando não aplicável' },
          evidencia: text,
          arquivo: { type: 'string', description: 'caminho relativo à raiz do repositório, sem o prefixo pr/' },
          linha: { type: 'integer', description: 'linha na versão do PR; 0 se não houver' },
        },
      },
    },
  },
};

export interface ValidationAnswer {
  avaliacoes: { id: string; procede: boolean; motivo: string }[];
}

export const VALIDATION_SCHEMA = {
  type: 'object',
  required: ['avaliacoes'],
  properties: {
    avaliacoes: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'procede', 'motivo'],
        properties: { id: text, procede: { type: 'boolean' }, motivo: text },
      },
    },
  },
};

export interface Verdict {
  id: string;
  situacao: 'corrigido' | 'parcial' | 'pendente' | 'nao_procede';
  evidencia: string;
}

export interface VerificationAnswer {
  itens: Verdict[];
}

export const VERIFICATION_SCHEMA = {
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
          situacao: { enum: ['corrigido', 'parcial', 'pendente', 'nao_procede'] },
          evidencia: text,
        },
      },
    },
  },
};
