import crypto from 'node:crypto';
import type { Claude } from '../clients/claude.ts';
import { log } from '../shared/log.ts';
import { reviewPrompt, validationPrompt, verificationPrompt } from './prompts.ts';
import type { RepliesByItem } from './prompts.ts';
import { REVIEW_SCHEMA, VALIDATION_SCHEMA, VERIFICATION_SCHEMA } from './schemas.ts';
import type { Finding, ReviewAnswer, ValidationAnswer, Verdict, VerificationAnswer } from './schemas.ts';
import type { ReviewItem } from './state.ts';
import type { Workspace } from './workspace.ts';

export type IdentifiedFinding = Finding & { id: string };

/** As perguntas que o serviço faz ao Claude sobre um PR. */
export class Reviewer {
  private readonly claude: Claude;
  private readonly reviewPromptFile: string;

  constructor(claude: Claude, reviewPromptFile: string) {
    this.claude = claude;
    this.reviewPromptFile = reviewPromptFile;
  }

  /** Review completo com o script do time, seguido da checagem de que cada apontamento procede. */
  async review(workspace: Workspace, previousItems: ReviewItem[]): Promise<IdentifiedFinding[]> {
    const answer = await this.claude.ask<ReviewAnswer>({
      step: 'code review',
      prompt: reviewPrompt(previousItems),
      schema: REVIEW_SCHEMA,
      cwd: workspace.dir,
      systemPromptFile: this.reviewPromptFile,
    });
    if (!answer.analise_completa) throw new Error(`Review incompleto: ${answer.motivo_incompleta}`);
    if (!answer.problemas.length) return [];

    const findings = answer.problemas.map((problem) => ({ ...problem, id: newItemId() }));
    return this.discardFalsePositives(workspace, findings);
  }

  /** Confere os itens abertos, por id. Um item que o modelo não devolver fica fora do resultado. */
  async verify(workspace: Workspace, items: ReviewItem[], replies: RepliesByItem): Promise<Map<string, Verdict>> {
    const { itens } = await this.claude.ask<VerificationAnswer>({
      step: 'verificação das correções',
      prompt: verificationPrompt(items, replies),
      schema: VERIFICATION_SCHEMA,
      cwd: workspace.dir,
    });
    return new Map(itens.map((verdict) => [verdict.id, verdict]));
  }

  private async discardFalsePositives(workspace: Workspace, findings: IdentifiedFinding[]): Promise<IdentifiedFinding[]> {
    const { avaliacoes } = await this.claude.ask<ValidationAnswer>({
      step: 'validação dos apontamentos',
      prompt: validationPrompt(findings),
      schema: VALIDATION_SCHEMA,
      cwd: workspace.dir,
    });
    const rejected = new Map(avaliacoes.filter((a) => !a.procede).map((a) => [a.id, a.motivo]));

    return findings.filter((finding) => {
      if (!rejected.has(finding.id)) return true;
      log(`  descartado "${finding.titulo}": ${rejected.get(finding.id)}`);
      return false;
    });
  }
}

function newItemId(): string {
  return `CR-${crypto.randomBytes(3).toString('hex')}`;
}
