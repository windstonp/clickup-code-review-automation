import fs from 'node:fs';
import path from 'node:path';
import type { PullRequestRef, ThreadStatus } from '../clients/azure-devops.ts';
import type { Failure } from '../shared/retry.ts';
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
  failure?: Failure;
}

export interface TrackedTask {
  name: string;
  active: boolean;
  prs: TrackedPullRequest[];
}

/** Andamento das correções em um PR do usuário. */
export interface FixProgress {
  /** Comentários já tratados, como "thread.comentário". */
  handled: string[];
  /** Respostas ainda não enviadas ao Azure. */
  pendingReplies: { threadId: number; answeredCommentId: number; content: string }[];
  failure?: Failure;
}

/** Estado em arquivo JSON, com gravação atômica. Uma única instância do serviço deve usá-lo. */
export class StateStore {
  readonly tasks: Record<string, TrackedTask>;
  /** Por chave do PR. */
  readonly fixes: Record<string, FixProgress>;
  private readonly file: string;

  constructor(file: string) {
    this.file = file;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const saved = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
    this.tasks = saved.tasks ?? {};
    this.fixes = saved.fixes ?? {};
  }

  save(): void {
    const temporary = `${this.file}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify({ tasks: this.tasks, fixes: this.fixes }, null, 2));
    fs.renameSync(temporary, this.file);
  }
}
