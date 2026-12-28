import fs from 'node:fs';
import path from 'node:path';
import type { PullRequestRef, ThreadStatus } from '../clients/azure-devops.ts';
import type { Finding } from './schemas.ts';

/** Um apontamento já validado, acompanhado até ser resolvido no PR. */
export interface ReviewItem extends Finding {
  /** Vai no texto do comentário; é como o serviço reconhece a própria thread. */
  id: string;
  status: 'aberto' | 'corrigido' | 'nao_procede';
  /** Se o comentário pode ficar preso à linha do código. */
  inline: boolean;
  threadId?: number;
  /** Resposta e fechamento de thread ainda não enviados ao Azure. */
  pendingReply?: string;
  closeThread?: ThreadStatus;
}

export interface TrackedPullRequest extends PullRequestRef {
  /**
   * - new: ainda não analisado
   * - reviewing: análise em andamento (ou interrompida)
   * - waiting: há itens abertos; espera commit ou resposta
   * - approved: aprovado pelo serviço
   * - merged: mesclado sem aprovação do serviço; exige conferência manual
   * - abandoned: abandonado no Azure
   */
  phase: 'new' | 'reviewing' | 'waiting' | 'approved' | 'merged' | 'abandoned';
  items: ReviewItem[];
  /** Commit + respostas da última análise. Enquanto não mudar, não há trabalho novo. */
  fingerprint?: string;
  /** Commit aprovado. */
  commit?: string;
  failure?: { fingerprint: string; count: number; retryAt: number };
}

export interface TrackedTask {
  name: string;
  active: boolean;
  prs: TrackedPullRequest[];
}

/** Estado em arquivo JSON, com gravação atômica. Uma única instância do serviço deve usá-lo. */
export class StateStore {
  readonly tasks: Record<string, TrackedTask>;
  private readonly file: string;

  constructor(file: string) {
    this.file = file;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    this.tasks = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).tasks : {};
  }

  save(): void {
    const temporary = `${this.file}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify({ tasks: this.tasks }, null, 2));
    fs.renameSync(temporary, this.file);
  }
}
