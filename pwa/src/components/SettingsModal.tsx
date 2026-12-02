import { useState } from 'react';
import { X, KeyRound, ShieldCheck } from 'lucide-react';
import type { GitHubConfig } from '../lib/github';

interface SettingsModalProps {
  initial: GitHubConfig;
  canClose: boolean;
  onSave: (cfg: GitHubConfig) => void;
  onClose: () => void;
}

export function SettingsModal({ initial, canClose, onSave, onClose }: SettingsModalProps) {
  const [owner, setOwner] = useState(initial.owner);
  const [repo, setRepo] = useState(initial.repo);
  const [branch, setBranch] = useState(initial.branch || 'main');
  const [path, setPath] = useState(initial.path || '_ToDo.md');
  const [token, setToken] = useState(initial.token);
  const [error, setError] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!owner.trim() || !repo.trim() || !path.trim() || !token.trim()) {
      setError('Completa usuario, repositorio, ruta y token.');
      return;
    }
    onSave({
      owner: owner.trim(),
      repo: repo.trim(),
      branch: branch.trim() || 'main',
      path: path.trim(),
      token: token.trim(),
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-2xl border border-[#414868] bg-[#24283b] p-5 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <KeyRound className="h-5 w-5 text-[#7aa2f7]" />
            <h2 className="text-lg font-semibold text-[#c0caf5]">Conexión con GitHub</h2>
          </div>
          {canClose && (
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-[#a9b1d6] hover:bg-[#414868]/50"
              aria-label="Cerrar"
            >
              <X className="h-5 w-5" />
            </button>
          )}
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-[#a9b1d6]">Usuario / Owner</span>
              <input
                type="text"
                value={owner}
                onChange={(e) => setOwner(e.target.value)}
                placeholder="tu-usuario"
                className="w-full rounded-xl border border-[#414868] bg-[#1a1b26] px-3 py-2.5 text-sm text-[#c0caf5] placeholder-[#565f89] focus:border-[#7aa2f7] focus:outline-none"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-[#a9b1d6]">Repositorio</span>
              <input
                type="text"
                value={repo}
                onChange={(e) => setRepo(e.target.value)}
                placeholder="obsidian-vault"
                className="w-full rounded-xl border border-[#414868] bg-[#1a1b26] px-3 py-2.5 text-sm text-[#c0caf5] placeholder-[#565f89] focus:border-[#7aa2f7] focus:outline-none"
              />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-[#a9b1d6]">Rama</span>
              <input
                type="text"
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
                placeholder="main"
                className="w-full rounded-xl border border-[#414868] bg-[#1a1b26] px-3 py-2.5 text-sm text-[#c0caf5] placeholder-[#565f89] focus:border-[#7aa2f7] focus:outline-none"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-[#a9b1d6]">Ruta de la nota</span>
              <input
                type="text"
                value={path}
                onChange={(e) => setPath(e.target.value)}
                placeholder="_ToDo.md"
                className="w-full rounded-xl border border-[#414868] bg-[#1a1b26] px-3 py-2.5 text-sm text-[#c0caf5] placeholder-[#565f89] focus:border-[#7aa2f7] focus:outline-none"
              />
            </label>
          </div>

          <label className="block">
            <span className="mb-1 block text-xs font-medium text-[#a9b1d6]">
              GitHub Fine-Grained PAT
            </span>
            <input
              type="password"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="github_pat_..."
              className="w-full rounded-xl border border-[#414868] bg-[#1a1b26] px-3 py-2.5 text-sm text-[#c0caf5] placeholder-[#565f89] focus:border-[#7aa2f7] focus:outline-none"
            />
          </label>

          <div className="flex items-start gap-2 rounded-xl bg-[#1a1b26]/70 p-3 text-xs text-[#a9b1d6]">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#9ece6a]" />
            <span>
              El token se guarda solo en tu dispositivo (localStorage) y se comunica directamente con{' '}
              <code className="text-[#7aa2f7]">api.github.com</code>. Dale permiso únicamente de{' '}
              <strong>Contents: Read and write</strong> en tu repo de Obsidian.
            </span>
          </div>

          {error && <p className="text-xs font-medium text-[#f7768e]">{error}</p>}

          <button
            type="submit"
            className="w-full rounded-xl bg-[#7aa2f7] py-3 text-sm font-semibold text-[#1a1b26] active:scale-[0.99] transition"
          >
            Guardar y sincronizar
          </button>
        </form>
      </div>
    </div>
  );
}
