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

export interface DirEntry {
  name: string;
  path: string;
  sha: string;
  type: string;
}

export type FetchResult =
  | { status: 'ok'; file: RemoteFile }
  | { status: 'not_modified' }
  | { status: 'not_found' };

export type ListDirResult =
  | { status: 'ok'; entries: DirEntry[]; etag?: string }
  | { status: 'not_modified' }
  | { status: 'not_found' };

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

function contentsUrl(cfg: GitHubConfig, filePath: string): string {
  const cleanPath = filePath.replace(/^\/+/, '');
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

export async function fetchFile(
  cfg: GitHubConfig,
  filePath: string,
  etag?: string
): Promise<FetchResult> {
  const url = `${contentsUrl(cfg, filePath)}?ref=${encodeURIComponent(cfg.branch || 'main')}`;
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
    return { status: 'not_modified' };
  }
  if (resp.status === 404) {
    return { status: 'not_found' };
  }
  if (!resp.ok) {
    throw new Error(`Error al leer ${filePath} (${resp.status}): ${await parseError(resp)}`);
  }

  const data = (await resp.json()) as { content: string; sha: string; path: string };
  return {
    status: 'ok',
    file: {
      content: decodeBase64Utf8(data.content),
      sha: data.sha,
      path: data.path,
      etag: resp.headers.get('etag') || undefined,
    },
  };
}

export async function listDirectory(
  cfg: GitHubConfig,
  dirPath: string,
  etag?: string
): Promise<ListDirResult> {
  const url = `${contentsUrl(cfg, dirPath)}?ref=${encodeURIComponent(cfg.branch || 'main')}`;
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
    return { status: 'not_modified' };
  }
  if (resp.status === 404) {
    return { status: 'not_found' };
  }
  if (!resp.ok) {
    throw new Error(`Error al listar ${dirPath} (${resp.status}): ${await parseError(resp)}`);
  }

  const data = (await resp.json()) as unknown;
  const entries: DirEntry[] = Array.isArray(data)
    ? data
        .filter(
          (item): item is DirEntry =>
            typeof item === 'object' &&
            item !== null &&
            typeof (item as DirEntry).name === 'string' &&
            typeof (item as DirEntry).path === 'string' &&
            typeof (item as DirEntry).sha === 'string' &&
            typeof (item as DirEntry).type === 'string'
        )
        .map((item) => ({
          name: item.name,
          path: item.path,
          sha: item.sha,
          type: item.type,
        }))
    : [];

  return {
    status: 'ok',
    entries,
    etag: resp.headers.get('etag') || undefined,
  };
}

export async function upsertFile(
  cfg: GitHubConfig,
  filePath: string,
  content: string,
  sha: string,
  message: string
): Promise<string> {
  const payload: Record<string, string> = {
    message,
    content: encodeBase64Utf8(content),
    branch: cfg.branch || 'main',
  };
  if (sha) {
    payload.sha = sha;
  }

  const resp = await fetch(contentsUrl(cfg, filePath), {
    method: 'PUT',
    headers: {
      ...headers(cfg),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  if (resp.status === 409 || resp.status === 422) {
    throw new GitHubConflictError();
  }
  if (!resp.ok) {
    throw new Error(`Error al guardar ${filePath} (${resp.status}): ${await parseError(resp)}`);
  }

  const data = (await resp.json()) as { content: { sha: string } };
  return data.content.sha;
}

function commitMessageForOps(filePath: string, ops: TaskOp[]): string {
  const label = filePath.split('/').pop() || filePath;
  if (ops.length === 1) {
    const op = ops[0];
    if (op.kind === 'toggle') return `todo(${label}): ${op.done ? 'complete' : 'reopen'} task`;
    if (op.kind === 'add') return `todo(${label}): add task`;
    if (op.kind === 'edit') return `todo(${label}): update task`;
    if (op.kind === 'delete') return `todo(${label}): delete task`;
  }
  return `todo(${label}): sync ${ops.length} changes`;
}

export async function syncFileOps(
  cfg: GitHubConfig,
  filePath: string,
  baseContent: string,
  baseSha: string,
  ops: TaskOp[],
  defaultTemplate = ''
): Promise<RemoteFile> {
  if (ops.length === 0) {
    return { content: baseContent, sha: baseSha, path: filePath };
  }

  let currentContent = baseContent;
  let currentSha = baseSha;
  const msg = commitMessageForOps(filePath, ops);

  const maxAttempts = 4;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (attempt > 0 || !currentSha) {
      const res = await fetchFile(cfg, filePath);
      if (res.status === 'ok') {
        currentContent = res.file.content;
        currentSha = res.file.sha;
      } else if (res.status === 'not_found') {
        currentContent = defaultTemplate;
        currentSha = '';
      }
    }

    const doc = MarkdownDocument.parse(currentContent);
    doc.applyOps(ops);
    const nextContent = doc.serialize();

    try {
      const newSha = await upsertFile(cfg, filePath, nextContent, currentSha, msg);
      return {
        content: nextContent,
        sha: newSha,
        path: filePath,
      };
    } catch (err) {
      if (err instanceof GitHubConflictError) {
        continue;
      }
      throw err;
    }
  }

  throw new Error(`No se pudo sincronizar ${filePath} tras varios reintentos.`);
}

const LOG_HEADER = '# Log\n\n';

/**
 * Prepends a log entry line (newest first) into `_Log.md` with automatic conflict retry.
 */
export async function prependLogEntry(
  cfg: GitHubConfig,
  logPath: string,
  entryLine: string
): Promise<RemoteFile> {
  const maxAttempts = 4;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const res = await fetchFile(cfg, logPath);
    let content = LOG_HEADER;
    let sha = '';
    if (res.status === 'ok') {
      content = res.file.content;
      sha = res.file.sha;
    }

    // Avoid duplicate identical line at top
    if (content.includes(entryLine)) {
      return { content, sha, path: logPath };
    }

    let nextContent: string;
    if (content.startsWith('#')) {
      const firstNl = content.indexOf('\n');
      if (firstNl === -1) {
        nextContent = `${content}\n\n${entryLine}\n`;
      } else {
        const header = content.slice(0, firstNl + 1);
        const rest = content.slice(firstNl + 1).replace(/^\r?\n+/, '');
        nextContent = `${header}\n${entryLine}\n${rest}`;
      }
    } else {
      nextContent = `${LOG_HEADER}${entryLine}\n${content}`;
    }

    try {
      const newSha = await upsertFile(cfg, logPath, nextContent, sha, 'todo(_Log.md): log activity');
      return { content: nextContent, sha: newSha, path: logPath };
    } catch (err) {
      if (err instanceof GitHubConflictError) {
        continue;
      }
      throw err;
    }
  }
  throw new Error('No se pudo escribir en _Log.md tras varios reintentos.');
}
