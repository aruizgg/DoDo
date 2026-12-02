import { MarkdownDocument, type TaskOp } from './markdown';

export interface GitHubConfig {
  owner: string;
  repo: string;
  branch: string;
  path: string;
  token: string;
}

export interface RemoteFile {
  content: string;
  sha: string;
  path: string;
  etag?: string;
}

export class GitHubConflictError extends Error {
  constructor() {
    super('GitHub 409 Conflict');
    this.name = 'GitHubConflictError';
  }
}

function encodeBase64Utf8(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function decodeBase64Utf8(b64: string): string {
  const clean = b64.replace(/\n/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

function contentsUrl(cfg: GitHubConfig): string {
  const cleanPath = cfg.path.replace(/^\/+/, '');
  const encodedPath = cleanPath.split('/').map(encodeURIComponent).join('/');
  return `https://api.github.com/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/contents/${encodedPath}`;
}

function headers(cfg: GitHubConfig): Record<string, string> {
  return {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${cfg.token}`,
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

async function parseError(resp: Response): Promise<string> {
  try {
    const data = (await resp.json()) as { message?: string };
    if (data.message) return data.message;
  } catch {
    // ignore
  }
  return `HTTP ${resp.status}`;
}

export async function fetchRemoteFile(cfg: GitHubConfig): Promise<RemoteFile> {
  const res = await fetchRemoteFileIfModified(cfg);
  if (!res) {
    throw new Error('Respuesta inesperada 304 sin ETag');
  }
  return res;
}

export async function fetchRemoteFileIfModified(
  cfg: GitHubConfig,
  etag?: string
): Promise<RemoteFile | null> {
  const url = `${contentsUrl(cfg)}?ref=${encodeURIComponent(cfg.branch || 'main')}`;
  const reqHeaders = headers(cfg);
  if (etag) {
    reqHeaders['If-None-Match'] = etag;
  }

  const resp = await fetch(url, {
    method: 'GET',
    headers: reqHeaders,
    cache: 'no-store',
  });

  if (resp.status === 304) {
    return null;
  }

  if (!resp.ok) {
    throw new Error(`Error al leer GitHub (${resp.status}): ${await parseError(resp)}`);
  }

  const data = (await resp.json()) as { content: string; sha: string; path: string };
  return {
    content: decodeBase64Utf8(data.content),
    sha: data.sha,
    path: data.path,
    etag: resp.headers.get('etag') || undefined,
  };
}

export async function updateRemoteFile(
  cfg: GitHubConfig,
  content: string,
  sha: string,
  message: string
): Promise<string> {
  const resp = await fetch(contentsUrl(cfg), {
    method: 'PUT',
    headers: {
      ...headers(cfg),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      message,
      content: encodeBase64Utf8(content),
      sha,
      branch: cfg.branch || 'main',
    }),
  });

  if (resp.status === 409 || resp.status === 422) {
    throw new GitHubConflictError();
  }
  if (!resp.ok) {
    throw new Error(`Error al guardar en GitHub (${resp.status}): ${await parseError(resp)}`);
  }

  const data = (await resp.json()) as { content: { sha: string } };
  return data.content.sha;
}

function commitMessageForOps(ops: TaskOp[]): string {
  if (ops.length === 1) {
    const op = ops[0];
    if (op.kind === 'toggle') return op.done ? 'todo(mobile): complete task' : 'todo(mobile): reopen task';
    if (op.kind === 'add') return 'todo(mobile): add task';
    if (op.kind === 'edit') return 'todo(mobile): edit task';
    if (op.kind === 'delete') return 'todo(mobile): delete task';
  }
  return `todo(mobile): sync ${ops.length} changes`;
}

export async function syncOpsWithGitHub(
  cfg: GitHubConfig,
  baseContent: string,
  baseSha: string,
  ops: TaskOp[]
): Promise<RemoteFile> {
  if (ops.length === 0) {
    return { content: baseContent, sha: baseSha, path: cfg.path };
  }

  let currentContent = baseContent;
  let currentSha = baseSha;
  const msg = commitMessageForOps(ops);

  const maxAttempts = 4;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (attempt > 0 || !currentSha) {
      const latest = await fetchRemoteFile(cfg);
      currentContent = latest.content;
      currentSha = latest.sha;
    }

    const doc = MarkdownDocument.parse(currentContent);
    doc.applyOps(ops);
    const nextContent = doc.serialize();

    try {
      const newSha = await updateRemoteFile(cfg, nextContent, currentSha, msg);
      return {
        content: nextContent,
        sha: newSha,
        path: cfg.path,
      };
    } catch (err) {
      if (err instanceof GitHubConflictError) {
        continue;
      }
      throw err;
    }
  }

  throw new Error('No se pudo sincronizar tras varios reintentos por conflicto concurrente.');
}
