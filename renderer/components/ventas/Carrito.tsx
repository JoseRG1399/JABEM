import { useEffect, useRef, useState } from "react";
import { Minus, Plus, Trash2 } from "lucide-react";
import { LineaCarrito, formatCantidad, pareceCodigo, abreviaturaUnidad } from "../../lib/ventas";

export interface FaltaStock { disponible: number; requerido: number }

// Cantidad de empaques: se puede teclear (p. ej. 20) sin pulsar + veinte veces
function Cantidad({ linea, onCambiar }: { linea: LineaCarrito; onCambiar: (n: number) => void }) {
  const [texto, setTexto] = useState<string | null>(null); // null = no se está editando
  const guardar = () => {
    const n = Number(texto);
    if (texto !== null && !pareceCodigo(texto) && Number.isInteger(n) && n > 0) onCambiar(n);
    setTexto(null);
  };
  const boton = "flex h-9 w-9 items-center justify-center rounded-lg border border-line text-ink hover:bg-surface2";

  return (
    <div className="flex items-center gap-1">
      <button type="button" className={boton} onClick={() => onCambiar(linea.cantidad - 1)} aria-label={`Quitar uno de ${linea.producto.nombre}`}>
        <Minus className="h-4 w-4" />
      </button>
      <input
        type="text" inputMode="numeric" aria-label={`Cantidad de ${linea.producto.nombre}`}
        value={texto ?? String(linea.cantidad)}
        onFocus={(e) => e.target.select()}
        onChange={(e) => setTexto(e.target.value)}
        onBlur={guardar}
        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        className="h-9 w-12 rounded-lg border border-line text-center font-bold tabular-nums"
      />
      <button type="button" className={boton} onClick={() => onCambiar(linea.cantidad + 1)} aria-label={`Agregar uno de ${linea.producto.nombre}`}>
        <Plus className="h-4 w-4" />
      </button>
    </div>
  );
}

export default function Carrito({ lineas, ultima, faltantes, total, money, onCambiar, onQuitar, onVaciar, onCobrar }: {
  lineas: LineaCarrito[];
  ultima: { key: number; vez: number } | null; // última línea tocada: se resalta y se muestra
  faltantes: Record<number, FaltaStock>;
  total: number;
  money: (n: number) => string;
  onCambiar: (key: number, cantidad: number) => void;
  onQuitar: (key: number) => void;
  onVaciar: () => void;
  onCobrar: () => void;
}) {
  const ultimaRef = useRef<HTMLLIElement>(null);
  const [resaltada, setResaltada] = useState<number | null>(null);

  useEffect(() => {
    if (!ultima) return;
    ultimaRef.current?.scrollIntoView({ block: "nearest" });
    setResaltada(ultima.key);
    const t = setTimeout(() => setResaltada(null), 900);
    return () => clearTimeout(t);
  }, [ultima]);

  return (
    <aside aria-label="Venta actual" className="flex min-h-0 flex-col rounded-2xl border border-line bg-surface">
      <div className="flex items-center justify-between border-b border-line px-4 py-2">
        <h2 className="font-bold text-ink">Venta actual</h2>
        {lineas.length > 0 && (
          <button type="button" onClick={onVaciar} className="rounded-lg px-2 py-1 text-sm text-muted hover:bg-surface2 hover:text-ink">Vaciar</button>
        )}
      </div>

      <ul className="min-h-[6rem] flex-1 overflow-y-auto">
        {lineas.length === 0 && <li className="px-4 py-8 text-center text-sm text-muted">Toca un producto o escanea su código.</li>}
        {lineas.map((linea) => {
          const falta = faltantes[linea.producto.id];
          return (
            <li key={linea.key} ref={ultima?.key === linea.key ? ultimaRef : undefined}
              className={`border-b border-line px-3 py-2 transition-colors duration-500 ${resaltada === linea.key ? "bg-brand/15" : ""}`}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-semibold leading-tight text-ink">{linea.producto.nombre}</p>
                  <p className="text-xs text-muted">
                    {linea.esGranel ? "A granel" : linea.presentacion.nombre}, {money(Number(linea.presentacion.precio_unitario))}{linea.esGranel ? ` por ${abreviaturaUnidad(linea.producto.unidad_base)}` : ""}
                  </p>
                </div>
                <button type="button" onClick={() => onQuitar(linea.key)} aria-label={`Quitar ${linea.producto.nombre}`} className="rounded-lg p-2 text-muted hover:bg-red-50 hover:text-red-600">
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
              <div className="mt-1 flex items-center justify-between">
                {linea.esGranel
                  ? <span className="font-semibold tabular-nums text-ink">{formatCantidad(linea.cantidad)} {abreviaturaUnidad(linea.producto.unidad_base)}</span>
                  : <Cantidad linea={linea} onCambiar={(n) => onCambiar(linea.key, n)} />}
                <span className="font-bold tabular-nums text-ink">{money(linea.subtotal)}</span>
              </div>
              {falta && (
                <p className="mt-1 rounded-md bg-red-50 px-2 py-1 text-xs font-semibold text-red-700">
                  No alcanza: hay {formatCantidad(falta.disponible)} {abreviaturaUnidad(linea.producto.unidad_base)} y pides {formatCantidad(falta.requerido)}.
                </p>
              )}
            </li>
          );
        })}
      </ul>

      <div className="border-t border-line p-3">
        <div className="mb-2 flex items-baseline justify-between">
          <span className="font-semibold text-muted">Total</span>
          <span className="text-4xl font-bold tabular-nums text-ink">{money(total)}</span>
        </div>
        <button type="button" onClick={onCobrar} disabled={lineas.length === 0}
          className="flex w-full items-center justify-center gap-3 rounded-xl bg-brand py-4 text-xl font-bold text-white hover:bg-brand-hover disabled:cursor-not-allowed disabled:opacity-40">
          Cobrar
          <kbd className="rounded border border-white/50 px-1.5 text-xs font-semibold">F9</kbd>
        </button>
      </div>
    </aside>
  );
}
