import { useState } from "react";
import Modal from "./Modal";
import {
  Producto, Presentacion, empaques, presentacionGranel, pareceCodigo,
  redondearCentavos, redondearCantidad, formatCantidad, abreviaturaUnidad,
} from "../../lib/ventas";

// `decimales`: precisión al convertir dinero en cantidad (un cable no se corta al milímetro)
const SUELTO: Record<string, { rapidas: number[]; plural: string; decimales: number }> = {
  kg: { rapidas: [0.5, 1, 2, 5, 10], plural: "kilos", decimales: 3 },
  metro: { rapidas: [1, 2, 5, 10, 20], plural: "metros", decimales: 2 },
  litro: { rapidas: [0.25, 0.5, 1, 5, 10], plural: "litros", decimales: 3 },
};
const IMPORTES_RAPIDOS = [20, 50, 100, 200, 500];

const botonRapido = "min-h-[3rem] rounded-xl border border-line bg-surface px-2 py-1 text-center font-semibold text-ink hover:border-brand hover:bg-surface2";
const campo = "w-full min-w-0 rounded-xl border border-line px-3 py-3 text-lg font-semibold";
const botonAgregar = "rounded-xl bg-brand px-4 font-semibold text-white hover:bg-brand-hover disabled:cursor-not-allowed disabled:opacity-40";

// Se abre al tocar un producto a granel o con varias presentaciones: un toque agrega y cierra.
export default function SelectorProducto({ producto, money, onAgregar, onCodigo, onClose }: {
  producto: Producto;
  money: (n: number) => string;
  onAgregar: (presentacion: Presentacion, cantidad: number) => void;
  onCodigo: (codigo: string) => void; // el lector disparó con el selector abierto
  onClose: () => void;
}) {
  const [otra, setOtra] = useState("");
  const [importe, setImporte] = useState("");
  const granel = presentacionGranel(producto);
  const precio = granel ? Number(granel.precio_unitario) : 0;
  const unidad = abreviaturaUnidad(producto.unidad_base);
  const suelto = SUELTO[producto.unidad_base] || SUELTO.kg;
  const lista = empaques(producto);

  const cantidadDeImporte = (dinero: number) => (precio > 0 ? redondearCantidad(dinero / precio, suelto.decimales) : 0);
  const cantidadEscrita = redondearCantidad(Number(otra) || 0);
  const cantidadPorImporte = cantidadDeImporte(Number(importe) || 0);

  const agregarSuelto = (cantidad: number) => {
    if (granel && cantidad >= 0.001) onAgregar(granel, cantidad);
  };

  const enviar = (texto: string, cantidad: number) => (e: React.FormEvent) => {
    e.preventDefault();
    if (pareceCodigo(texto)) onCodigo(texto.trim());
    else agregarSuelto(cantidad);
  };

  return (
    <Modal titulo={producto.nombre} detalle={`Quedan ${formatCantidad(Number(producto.stock_actual))} ${unidad}`} onClose={onClose}>
      {granel && precio > 0 && (
        <section>
          <h3 className="mb-2 font-semibold text-ink">Suelto, {money(precio)} por {unidad}</h3>

          <div className="grid grid-cols-5 gap-2">
            {suelto.rapidas.map((n) => (
              <button key={n} type="button" className={botonRapido} onClick={() => agregarSuelto(n)}>
                {n} {unidad}
                <span className="block text-xs font-normal text-muted">{money(redondearCentavos(precio * n))}</span>
              </button>
            ))}
          </div>
          <form className="mt-2 flex gap-2" onSubmit={enviar(otra, cantidadEscrita)}>
            <input autoFocus type="number" min="0" step="0.001" inputMode="decimal" aria-label={`Otros ${suelto.plural}`} placeholder={`Otros ${suelto.plural}`} value={otra} onChange={(e) => setOtra(e.target.value)} className={campo} />
            <button type="submit" disabled={!(cantidadEscrita >= 0.001)} className={`${botonAgregar} w-44 shrink-0`}>
              Agregar{cantidadEscrita >= 0.001 ? ` ${money(redondearCentavos(precio * cantidadEscrita))}` : ""}
            </button>
          </form>

          <h4 className="mb-2 mt-4 text-sm font-semibold text-muted">O por dinero</h4>
          <div className="grid grid-cols-5 gap-2">
            {IMPORTES_RAPIDOS.map((dinero) => (
              <button key={dinero} type="button" className={botonRapido} onClick={() => agregarSuelto(cantidadDeImporte(dinero))}>
                ${dinero}
                <span className="block text-xs font-normal text-muted">{formatCantidad(cantidadDeImporte(dinero))} {unidad}</span>
              </button>
            ))}
          </div>
          <form className="mt-2 flex gap-2" onSubmit={enviar(importe, cantidadPorImporte)}>
            <input type="number" min="0" step="0.01" inputMode="decimal" aria-label="Otro importe" placeholder="Otro importe" value={importe} onChange={(e) => setImporte(e.target.value)} className={campo} />
            <button type="submit" disabled={!(cantidadPorImporte >= 0.001)} className={`${botonAgregar} w-44 shrink-0`}>
              Agregar{cantidadPorImporte >= 0.001 ? ` ${formatCantidad(cantidadPorImporte)} ${unidad}` : ""}
            </button>
          </form>
        </section>
      )}

      {granel && !(precio > 0) && (
        <p className="rounded-xl bg-red-50 p-3 text-sm text-red-600">Este producto no tiene precio por {unidad}. Corrígelo en la gestión de productos para venderlo suelto.</p>
      )}

      {lista.length > 0 && (
        <section className={granel ? "mt-5 border-t border-line pt-4" : ""}>
          <h3 className="mb-2 font-semibold text-ink">{granel ? "Por empaque completo" : "Elige la presentación"}</h3>
          <div className="grid grid-cols-2 gap-2">
            {lista.map((pr, i) => (
              <button key={pr.id} type="button" autoFocus={!granel && i === 0} className={`${botonRapido} py-3`} onClick={() => onAgregar(pr, 1)}>
                {pr.nombre}
                <span className="block text-lg font-bold text-brand-text">{money(Number(pr.precio_unitario))}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {!granel && lista.length === 0 && <p className="text-sm text-muted">Este producto no tiene presentaciones activas.</p>}
    </Modal>
  );
}
