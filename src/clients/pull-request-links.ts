import type { PullRequestRef } from './azure-devops.ts';

/**
 * Formatos aceitos (o projeto é omitido quando tem o nome do repositório):
 *   https://dev.azure.com/ORG/PROJETO/_git/REPO/pullrequest/123
 *   https://ORG.visualstudio.com/[DefaultCollection/]PROJETO/_git/REPO/pullrequest/123
 */
const PULL_REQUEST_LINK = new RegExp([
  /https?:\/\/(?:[^\s/@"'<>]+@)?/, // pode vir com "usuario@"
  /(?:dev\.azure\.com\/(?<org>[^\s/"'<>]+)|(?<legacyOrg>[\w-]+)\.visualstudio\.com(?:\/DefaultCollection)?)/,
  /\/(?:(?<project>[^\s/"'<>]+)\/)?_git\/(?<repo>[^\s/"'<>?#]+)/,
  /\/pullrequest\/(?<id>\d+)/,
].map((part) => part.source).join(''), 'gi');

/**
 * Extrai os PRs citados em um texto, sem repetição. Só aceita a organização configurada, para que um
 * link qualquer na task não direcione o serviço (e o PAT) para outro lugar.
 */
export function extractPullRequests(text: string, organization: string): PullRequestRef[] {
  const found = new Map<string, PullRequestRef>();
  for (const { groups = {} } of text.matchAll(PULL_REQUEST_LINK)) {
    const org = decode(groups.org || groups.legacyOrg);
    if (org.toLowerCase() !== organization.toLowerCase()) continue;

    const repo = decode(groups.repo);
    const project = decode(groups.project || groups.repo);
    const key = `${project}/${repo}/${groups.id}`.toLowerCase();
    found.set(key, { key, project, repo, id: Number(groups.id) });
  }
  return [...found.values()];
}

function decode(urlPart: string): string {
  try {
    return decodeURIComponent(urlPart);
  } catch {
    return urlPart;
  }
}
