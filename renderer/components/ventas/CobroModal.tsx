import { useRef, useState } from "react";
import { Banknote, CreditCard, Landmark } from "lucide-react";
import Modal from "./Modal";
import { pareceCodigo, redondearCentavos } from "../../lib/ventas";

export type MetodoPago = "efectivo" | "tarjeta" | "transferencia";

export interface DatosCobro {
  metodo_pago: MetodoPago;
  descuento_porcentaje: number;
  pago_recibido?: number; // solo efectivo y si se capturó; sin él es pago exacto
}

const METODOS = [
  { key: "efectivo", label: "Efectivo", icon: Banknote },
  { key: "tarjeta", label: "Tarjeta", icon: CreditCard },
  { key: "transferencia", label: "Transferencia", icon: Landmark },
] as const;

export default function CobroModal({ subtotal, money, procesando, onConfirmar, onClose }: {
  subtotal: number;
  money: (n: number) => string;
  procesando: boolean;
  onConfirmar: (datos: DatosCobro) => void;
  onClose: () => void;
}) {
  const [metodo, setMetodo] = useState<MetodoPago>("efectivo");
  const [recibido, setRecibido] = useState(""); // vacío = pago exacto
  const [descuento, setDescuento] = useState(0);
  const recibidoRef = useRef<HTMLInputElement>(null);
  const confirmarRef = useRef<HTMLButtonElement>(null);

  const descuentoMonto = redondearCentavos((subtotal * descuento) / 100);
  const total = redondearCentavos(subtotal - descuentoMonto);
  const efectivo = metodo === "efectivo";
  const recibidoNum = recibido === "" ? total : Number(recibido);
  const faltante = efectivo ? redondearCentavos(total - recibidoNum) : 0;
  const cambio = efectivo && faltante <= 0 ? redondearCentavos(recibidoNum - total) : 0;
  const invalido = efectivo && (!Number.isFinite(recibidoNum) || faltante > 0.004);

  const confirmar = (e: React.FormEvent) => {
    e.preventDefault();
    // Un código escaneado por error en el campo de efectivo no debe cerrar la venta
    if (efectivo && pareceCodigo(recibido)) return setRecibido("");
    if (invalido || procesando) return;
    onConfirmar({
      metodo_pago: metodo,
      descuento_porcentaje: descuento,
      pago_recibido: efectivo && recibido !== "" ? recibidoNum : undefined,
    });
  };

  const elegirMetodo = (m: MetodoPago) => {
    setMetodo(m);
    setRecibido("");
    // El foco queda donde Enter confirma la venta
    setTimeout(() => (m === "efectivo" ? recibidoRef : confirmarRef).current?.focus(), 0);
  };

  const rapido = "rounded-xl border border-line bg-surface px-3 py-2 font-semibold text-ink hover:border-brand hover:bg-surface2";

  return (
    <Modal titulo="Cobrar" onClose={onClose}>
      <form onSubmit={confirmar} className="space-y-4">
        <div className="text-center">
          <p className="text-5xl font-bold tabular-nums text-ink">{money(total)}</p>
          {descuento > 0 && (
            <p className="mt-1 text-sm text-muted">Subtotal {money(subtotal)}, descuento {money(descuentoMonto)}</p>
          )}
        </div>

        <div className="grid grid-cols-3 gap-2">
          {METODOS.map(({ key, label, icon: Icon }) => (
            <button key={key} type="button" onClick={() => elegirMetodo(key)} aria-pressed={metodo === key}
              className={`flex flex-col items-center gap-1 rounded-xl border px-2 py-2 text-sm font-semibold ${metodo === key ? "border-brand bg-brand text-white" : "border-line bg-surface text-ink hover:bg-surface2"}`}>
              <Icon className="h-5 w-5" />
              {label}
            </button>
          ))}
        </div>

        {efectivo ? (
          <div className="space-y-2">
            <label htmlFor="pago-recibido" className="block text-sm font-semibold text-ink">¿Con cuánto paga el cliente?</label>
            <input id="pago-recibido" ref={recibidoRef} autoFocus type="number" min="0" step="0.01" inputMode="decimal" value={recibido}
              onChange={(e) => setRecibido(e.target.value)} placeholder={`Exacto (${money(total)})`}
              className="w-full rounded-xl border border-line px-3 py-3 text-xl font-semibold tabular-nums" />
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => setRecibido("")} className={rapido}>Exacto</button>
              {[20, 50, 100, 200, 500, 1000].filter((v) => v > total).slice(0, 4).map((v) => (
                <button key={v} type="button" onClick={() => { setRecibido(String(v)); confirmarRef.current?.focus(); }} className={rapido}>${v}</button>
              ))}
            </div>
            <p aria-live="polite" className={`flex justify-between text-2xl font-bold tabular-nums ${invalido ? "text-red-600" : "text-brand-text"}`}>
              <span>{invalido ? "Faltan" : "Cambio"}</span>
              <span>{money(invalido ? Math.max(faltante, 0) : cambio)}</span>
            </p>
          </div>
        ) : (
          <p className="text-sm text-muted">
            {metodo === "tarjeta" ? `Cobra ${money(total)} en la terminal antes de confirmar.` : `Revisa que llegó la transferencia de ${money(total)} antes de confirmar.`}
          </p>
        )}

        <label className="flex items-center justify-between gap-3 text-sm font-semibold text-ink">
          Descuento (%)
          <input type="number" min="0" max="100" step="1" value={descuento || ""} placeholder="0"
            onChange={(e) => setDescuento(Math.min(100, Math.max(0, parseFloat(e.target.value) || 0)))}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              (efectivo ? recibidoRef : confirmarRef).current?.focus();
            }}
            className="w-24 rounded-xl border border-line px-3 py-2 text-right" />
        </label>

        <button ref={confirmarRef} type="submit" disabled={invalido || procesando}
          className="w-full rounded-xl bg-brand py-4 text-lg font-bold text-white hover:bg-brand-hover disabled:cursor-not-allowed disabled:opacity-40">
          {procesando ? "Procesando..." : "Confirmar venta"}
        </button>
      </form>
    </Modal>
  );
}
