import { X } from "lucide-react";

// Ventana emergente de ventas. Escape lo maneja la pantalla (un solo lugar para los atajos).
export default function Modal({ titulo, detalle, onClose, children }: {
  titulo: string;
  detalle?: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <div
      className="overlay-enter fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div role="dialog" aria-modal="true" aria-label={titulo} className="modal-enter flex max-h-full w-full max-w-lg flex-col rounded-2xl border border-line bg-surface shadow-elevated">
        <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-3">
          <div>
            <h2 className="text-xl font-bold text-ink">{titulo}</h2>
            {detalle && <p className="text-sm text-muted">{detalle}</p>}
          </div>
          <button type="button" onClick={onClose} aria-label="Cerrar" className="rounded-lg p-2 text-muted hover:bg-surface2 hover:text-ink">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="overflow-y-auto px-5 py-4">{children}</div>
      </div>
    </div>
  );
}
