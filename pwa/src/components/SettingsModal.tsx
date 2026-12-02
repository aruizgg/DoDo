import { useState } from 'react';
import { X, ShieldCheck } from 'lucide-react';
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
      setError('ERR: completa owner, repo, ruta y token.');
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 font-mono backdrop-blur-xs">
      <div className="w-full max-w-md border border-[#7aa2f7]/60 bg-[#0f111a] shadow-[0_0_0_1px_rgba(122,162,247,0.15)]">
        {/* Terminal titlebar */}
        <div className="flex items-center justify-between border-b border-[#292e42] bg-[#16161e] px-3.5 py-2.5">
          <span className="text-xs font-semibold tracking-wider text-[#7aa2f7] uppercase">
            ❯ config.json
          </span>
          {canClose && (
            <button
              type="button"
              onClick={onClose}
              className="p-1 text-[#565f89] hover:text-[#c0caf5]"
              aria-label="Cerrar"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        <form onSubmit={handleSubmit} className="space-y-3 p-4">
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="mb-1 block text-[11px] text-[#7aa2f7]">owner</span>
              <input
                type="text"
                value={owner}
                onChange={(e) => setOwner(e.target.value)}
                placeholder="tu-usuario"
                className="w-full border border-[#292e42] bg-[#16161e] px-2.5 py-2 text-xs text-[#c0caf5] placeholder-[#414868] focus:border-[#7aa2f7] focus:outline-none"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-[11px] text-[#7aa2f7]">repo</span>
              <input
                type="text"
                value={repo}
                onChange={(e) => setRepo(e.target.value)}
                placeholder="obsidian-vault"
                className="w-full border border-[#292e42] bg-[#16161e] px-2.5 py-2 text-xs text-[#c0caf5] placeholder-[#414868] focus:border-[#7aa2f7] focus:outline-none"
              />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="mb-1 block text-[11px] text-[#7aa2f7]">branch</span>
              <input
                type="text"
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
                placeholder="main"
                className="w-full border border-[#292e42] bg-[#16161e] px-2.5 py-2 text-xs text-[#c0caf5] placeholder-[#414868] focus:border-[#7aa2f7] focus:outline-none"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-[11px] text-[#7aa2f7]">path</span>
              <input
                type="text"
                value={path}
                onChange={(e) => setPath(e.target.value)}
                placeholder="_ToDo.md"
                className="w-full border border-[#292e42] bg-[#16161e] px-2.5 py-2 text-xs text-[#c0caf5] placeholder-[#414868] focus:border-[#7aa2f7] focus:outline-none"
              />
            </label>
          </div>

          <label className="block">
            <span className="mb-1 block text-[11px] text-[#7aa2f7]">github_pat</span>
            <input
              type="password"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="github_pat_..."
              className="w-full border border-[#292e42] bg-[#16161e] px-2.5 py-2 text-xs text-[#c0caf5] placeholder-[#414868] focus:border-[#7aa2f7] focus:outline-none"
            />
          </label>

          <div className="flex items-start gap-2 border border-[#292e42] bg-[#16161e] p-2.5 text-[11px] leading-relaxed text-[#787c99]">
            <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#9ece6a]" />
            <span>
              Guardado solo en localStorage de tu dispositivo. Conexión directa a{' '}
              <span className="text-[#7aa2f7]">api.github.com</span>.
            </span>
          </div>

          {error && <p className="text-xs text-[#f7768e]">{error}</p>}

          <button
            type="submit"
            className="w-full border border-[#7aa2f7] bg-[#7aa2f7]/15 py-2.5 text-xs font-semibold tracking-wider text-[#7aa2f7] uppercase transition active:bg-[#7aa2f7] active:text-[#0f111a]"
          >
            [ guardar y sincronizar ]
          </button>
        </form>
      </div>
    </div>
  );
}
