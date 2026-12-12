import { useState } from 'react';
import { CornerDownLeft, X } from 'lucide-react';

interface NewProximamenteModalProps {
  sectionName: string;
  onClose: () => void;
  onSubmit: (text: string) => void;
}

export function NewProximamenteModal({
  sectionName,
  onClose,
  onSubmit,
}: NewProximamenteModalProps) {
  const [text, setText] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed) return;
    onSubmit(trimmed);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-2 font-mono backdrop-blur-xs sm:items-center sm:p-4"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md border border-[#e0af68]/60 bg-[#0f111a] shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-[#292e42] bg-[#16161e] px-3.5 py-2.5">
          <h2 className="text-xs font-bold tracking-wider text-[#e0af68] uppercase">
            + {sectionName}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-[#565f89] hover:text-[#c0caf5]"
            aria-label="Cerrar"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3 p-3.5">
          <div className="flex items-center border border-[#292e42] bg-[#16161e] focus-within:border-[#e0af68]">
            <span className="pl-3 text-xs font-bold text-[#e0af68]">❯</span>
            <input
              type="text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              autoFocus
              placeholder="nueva tarea para próximamente..."
              className="flex-1 bg-transparent px-2.5 py-2.5 text-xs text-[#c0caf5] placeholder-[#414868] focus:outline-none"
            />
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="border border-[#292e42] px-3 py-1.5 text-[11px] text-[#787c99]"
            >
              [ cancelar ]
            </button>
            <button
              type="submit"
              disabled={!text.trim()}
              className="flex items-center gap-1.5 border border-[#e0af68] bg-[#e0af68]/15 px-3 py-1.5 text-[11px] font-semibold text-[#e0af68] active:bg-[#e0af68] active:text-[#0f111a] disabled:opacity-40"
            >
              <CornerDownLeft className="h-3.5 w-3.5" />
              añadir
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}

interface NewBaseTaskModalProps {
  existingCategories: { label: string; raw: string }[];
  onClose: () => void;
  onCreate: (opts: {
    name: string;
    fecha: string;
    categoria: string;
    subcategoria: string;
  }) => void;
}

export function NewBaseTaskModal({
  existingCategories,
  onClose,
  onCreate,
}: NewBaseTaskModalProps) {
  const [name, setName] = useState('');
  const [fecha, setFecha] = useState('');
  const [categoria, setCategoria] = useState('');
  const [subcategoria, setSubcategoria] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) return;
    onCreate({
      name: trimmedName,
      fecha: fecha.trim(),
      categoria: categoria.trim(),
      subcategoria: subcategoria.trim(),
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-2 font-mono backdrop-blur-xs sm:items-center sm:p-4"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md border border-[#ff9e64]/60 bg-[#0f111a] shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-[#292e42] bg-[#16161e] px-3.5 py-2.5">
          <h2 className="text-xs font-bold tracking-wider text-[#ff9e64] uppercase">
            + Nueva tarea (Tareas)
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-[#565f89] hover:text-[#c0caf5]"
            aria-label="Cerrar"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3 p-3.5 text-xs">
          <div>
            <label className="mb-1 block text-[10px] tracking-wider text-[#787c99] uppercase">
              Nombre *
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoFocus
              required
              placeholder="Ej: Entrega práctica NLP"
              className="w-full border border-[#292e42] bg-[#16161e] px-2.5 py-2 text-xs text-[#c0caf5] placeholder-[#414868] focus:border-[#ff9e64] focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block text-[10px] tracking-wider text-[#787c99] uppercase">
              Fecha (opcional)
            </label>
            <input
              type="date"
              value={fecha}
              onChange={(e) => setFecha(e.target.value)}
              className="w-full border border-[#292e42] bg-[#16161e] px-2.5 py-2 text-xs text-[#c0caf5] focus:border-[#ff9e64] focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block text-[10px] tracking-wider text-[#787c99] uppercase">
              Categoría (opcional)
            </label>
            {existingCategories.length > 0 && (
              <div className="mb-1.5 flex flex-wrap gap-1">
                {existingCategories.map((cat) => {
                  const active = categoria === cat.raw;
                  return (
                    <button
                      key={cat.raw}
                      type="button"
                      onClick={() => setCategoria(active ? '' : cat.raw)}
                      className={`border px-2 py-0.5 text-[10px] transition ${
                        active
                          ? 'border-[#bb9af7] bg-[#bb9af7]/20 font-semibold text-[#bb9af7]'
                          : 'border-[#292e42] bg-[#16161e] text-[#787c99] active:border-[#bb9af7]'
                      }`}
                    >
                      {cat.label}
                    </button>
                  );
                })}
              </div>
            )}
            <input
              type="text"
              value={categoria}
              onChange={(e) => setCategoria(e.target.value)}
              placeholder="[[MUIA.base]] o categoría..."
              className="w-full border border-[#292e42] bg-[#16161e] px-2.5 py-2 text-xs text-[#c0caf5] placeholder-[#414868] focus:border-[#ff9e64] focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block text-[10px] tracking-wider text-[#787c99] uppercase">
              Subcategoría (opcional)
            </label>
            <input
              type="text"
              value={subcategoria}
              onChange={(e) => setSubcategoria(e.target.value)}
              placeholder="Ej: Metaheurísticas"
              className="w-full border border-[#292e42] bg-[#16161e] px-2.5 py-2 text-xs text-[#c0caf5] placeholder-[#414868] focus:border-[#ff9e64] focus:outline-none"
            />
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="border border-[#292e42] px-3 py-1.5 text-[11px] text-[#787c99]"
            >
              [ cancelar ]
            </button>
            <button
              type="submit"
              disabled={!name.trim()}
              className="flex items-center gap-1.5 border border-[#ff9e64] bg-[#ff9e64]/15 px-3 py-1.5 text-[11px] font-semibold text-[#ff9e64] active:bg-[#ff9e64] active:text-[#0f111a] disabled:opacity-40"
            >
              <CornerDownLeft className="h-3.5 w-3.5" />
              crear tarea
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
