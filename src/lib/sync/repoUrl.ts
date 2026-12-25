const REPO_URL =
  /^(?:(?:https?:\/\/)?(?:[^@/\s]+@)?(?:www\.)?github\.com\/|(?:ssh:\/\/)?git@github\.com[:/])([\w-]+)\/([\w.-]+?)(?:\.git)?(?:\/([^?#]*?))?\/?(?:[?#].*)?$/i;

/** O repositório de um endereço do GitHub (navegador, clone HTTPS ou SSH). `null` = não é um. */
export function parseRepoUrl(text: string): { owner: string; repo: string; branch?: string } | null {
  const match = REPO_URL.exec(text.trim());
  if (!match) return null;
  const [, owner, repo, rest = ''] = match;
  // "/tree/a/b" pode ser a branch "a/b" ou a pasta "b" da branch "a": não adivinha.
  const branch = /^tree\/([^/]+)$/.exec(rest)?.[1];
  try {
    return { owner, repo, ...(branch ? { branch: decodeURIComponent(branch) } : {}) };
  } catch {
    return { owner, repo };
  }
}

/** A página do GitHub que cria o token, já com a permissão que o sync usa. */
export function newTokenUrl(owner: string): string {
  const params = new URLSearchParams({ name: 'DevFlow Sync', contents: 'write' });
  if (owner.trim()) params.set('target_name', owner.trim());
  return `https://github.com/settings/personal-access-tokens/new?${params}`;
}
