import type { GitHubConfig } from './github';
import type { TaskOp } from './markdown';

export type DocKey = 'todo' | 'routines' | 'recurring' | 'log';

const CONFIG_KEY = 'obsidian_todo_config_v1';
const MULTI_CACHE_KEY = 'obsidian_todo_multicache_v2';
const MULTI_QUEUE_KEY = 'obsidian_todo_multiqueue_v2';
const BASE_TASKS_CACHE_KEY = 'obsidian_todo_basetasks_v1';

export type BaseTasksCache = Record<string, { content: string; sha: string }>;

export interface CachedDoc {
  content: string;
  sha: string;
  updatedAt: number;
}

export type MultiCache = Record<DocKey, CachedDoc>;
export type MultiQueue = Record<'todo' | 'routines' | 'recurring', TaskOp[]>;

export function emptyCache(): MultiCache {
  return {
    todo: { content: '', sha: '', updatedAt: 0 },
    routines: { content: '', sha: '', updatedAt: 0 },
    recurring: { content: '', sha: '', updatedAt: 0 },
    log: { content: '', sha: '', updatedAt: 0 },
  };
}

export function emptyQueue(): MultiQueue {
  return {
    todo: [],
    routines: [],
    recurring: [],
  };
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

export function loadMultiCache(): MultiCache {
  try {
    const raw = localStorage.getItem(MULTI_CACHE_KEY);
    if (!raw) return emptyCache();
    const parsed = JSON.parse(raw) as Partial<MultiCache>;
    return { ...emptyCache(), ...parsed };
  } catch {
    return emptyCache();
  }
}

export function saveMultiCache(cache: MultiCache): void {
  localStorage.setItem(MULTI_CACHE_KEY, JSON.stringify(cache));
}

export function loadMultiQueue(): MultiQueue {
  try {
    const raw = localStorage.getItem(MULTI_QUEUE_KEY);
    if (!raw) return emptyQueue();
    const parsed = JSON.parse(raw) as Partial<MultiQueue>;
    return { ...emptyQueue(), ...parsed };
  } catch {
    return emptyQueue();
  }
}

export function saveMultiQueue(queue: MultiQueue): void {
  localStorage.setItem(MULTI_QUEUE_KEY, JSON.stringify(queue));
}

export function loadBaseTasksCache(): BaseTasksCache {
  try {
    const raw = localStorage.getItem(BASE_TASKS_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed as BaseTasksCache;
  } catch {
    return {};
  }
}

export function saveBaseTasksCache(cache: BaseTasksCache): void {
  localStorage.setItem(BASE_TASKS_CACHE_KEY, JSON.stringify(cache));
}
