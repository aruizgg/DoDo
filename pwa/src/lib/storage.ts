import type { GitHubConfig } from './github';
import type { TaskOp } from './markdown';

const CONFIG_KEY = 'obsidian_todo_config_v1';
const CACHE_KEY = 'obsidian_todo_cache_v1';
const QUEUE_KEY = 'obsidian_todo_queue_v1';

export interface CachedDoc {
  content: string;
  sha: string;
  updatedAt: number;
}

export function loadConfig(): GitHubConfig {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<GitHubConfig>;
      return {
        owner: parsed.owner || '',
        repo: parsed.repo || '',
        branch: parsed.branch || 'main',
        path: parsed.path || '_ToDo.md',
        token: parsed.token || '',
      };
    }
  } catch {
    // ignore corrupted storage
  }
  return {
    owner: '',
    repo: '',
    branch: 'main',
    path: '_ToDo.md',
    token: '',
  };
}

export function isConfigValid(cfg: GitHubConfig): boolean {
  return Boolean(cfg.owner.trim() && cfg.repo.trim() && cfg.path.trim() && cfg.token.trim());
}

export function saveConfig(cfg: GitHubConfig): void {
  localStorage.setItem(CONFIG_KEY, JSON.stringify(cfg));
}

export function loadCache(): CachedDoc | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as CachedDoc;
  } catch {
    return null;
  }
}

export function saveCache(cache: CachedDoc): void {
  localStorage.setItem(CACHE_KEY, JSON.stringify(cache));
}

export function loadQueue(): TaskOp[] {
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    if (!raw) return [];
    return JSON.parse(raw) as TaskOp[];
  } catch {
    return [];
  }
}

export function saveQueue(ops: TaskOp[]): void {
  localStorage.setItem(QUEUE_KEY, JSON.stringify(ops));
}
