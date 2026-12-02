import { useState } from "react";
import Modal from "./Modal";
import {
  Producto, Presentacion, empaques, presentacionGranel, pareceCodigo,
  redondearCentavos, redondearKg, formatCantidad,
} from "../../lib/ventas";

const KILOS_RAPIDOS = [0.5, 1, 2, 5, 10];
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
  const [kilos, setKilos] = useState("");
  const [importe, setImporte] = useState("");
  const granel = presentacionGranel(producto);
  const precioKg = granel ? Number(granel.precio_unitario) : 0;
  const lista = empaques(producto);

  const pesoDeImporte = (dinero: number) => (precioKg > 0 ? redondearKg(dinero / precioKg) : 0);
  const pesoEscrito = redondearKg(Number(kilos) || 0);
  const pesoPorImporte = pesoDeImporte(Number(importe) || 0);

  const agregarPeso = (peso: number) => {
    if (granel && peso >= 0.001) onAgregar(granel, peso);
  };

  const enviar = (texto: string, peso: number) => (e: React.FormEvent) => {
    e.preventDefault();
    if (pareceCodigo(texto)) onCodigo(texto.trim());
    else agregarPeso(peso);
  };

  return (
    <Modal titulo={producto.nombre} detalle={`Quedan ${formatCantidad(Number(producto.stock_actual))} ${producto.unidad_base}`} onClose={onClose}>
      {granel && precioKg > 0 && (
        <section>
          <h3 className="mb-2 font-semibold text-ink">A granel, {money(precioKg)} por kg</h3>

          <div className="grid grid-cols-5 gap-2">
            {KILOS_RAPIDOS.map((kg) => (
              <button key={kg} type="button" className={botonRapido} onClick={() => agregarPeso(kg)}>
                {kg} kg
                <span className="block text-xs font-normal text-muted">{money(redondearCentavos(precioKg * kg))}</span>
              </button>
            ))}
          </div>
          <form className="mt-2 flex gap-2" onSubmit={enviar(kilos, pesoEscrito)}>
            <input autoFocus type="number" min="0" step="0.001" inputMode="decimal" aria-label="Otros kilos" placeholder="Otros kilos" value={kilos} onChange={(e) => setKilos(e.target.value)} className={campo} />
            <button type="submit" disabled={!(pesoEscrito >= 0.001)} className={`${botonAgregar} w-44 shrink-0`}>
              Agregar{pesoEscrito >= 0.001 ? ` ${money(redondearCentavos(precioKg * pesoEscrito))}` : ""}
            </button>
          </form>

          <h4 className="mb-2 mt-4 text-sm font-semibold text-muted">O por dinero</h4>
          <div className="grid grid-cols-5 gap-2">
            {IMPORTES_RAPIDOS.map((dinero) => (
              <button key={dinero} type="button" className={botonRapido} onClick={() => agregarPeso(pesoDeImporte(dinero))}>
                ${dinero}
                <span className="block text-xs font-normal text-muted">{formatCantidad(pesoDeImporte(dinero))} kg</span>
              </button>
            ))}
          </div>
          <form className="mt-2 flex gap-2" onSubmit={enviar(importe, pesoPorImporte)}>
            <input type="number" min="0" step="0.01" inputMode="decimal" aria-label="Otro importe" placeholder="Otro importe" value={importe} onChange={(e) => setImporte(e.target.value)} className={campo} />
            <button type="submit" disabled={!(pesoPorImporte >= 0.001)} className={`${botonAgregar} w-44 shrink-0`}>
              Agregar{pesoPorImporte >= 0.001 ? ` ${formatCantidad(pesoPorImporte)} kg` : ""}
            </button>
          </form>
        </section>
      )}

      {granel && !(precioKg > 0) && (
        <p className="rounded-xl bg-red-50 p-3 text-sm text-red-600">Este producto no tiene precio por kg. Corrígelo en la gestión de productos para venderlo suelto.</p>
      )}

      {lista.length > 0 && (
        <section className={granel ? "mt-5 border-t border-line pt-4" : ""}>
          <h3 className="mb-2 font-semibold text-ink">{granel ? "Por bulto o empaque" : "Elige la presentación"}</h3>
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
