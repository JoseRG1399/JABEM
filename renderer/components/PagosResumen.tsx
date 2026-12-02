import React from "react";
import { Banknote, CreditCard, Landmark } from "lucide-react";

type Metodos = Record<string, { ventas: number; total: number }> | undefined;

const ITEMS = [
  { key: "efectivo", label: "Efectivo", icon: Banknote },
  { key: "tarjeta", label: "Tarjeta", icon: CreditCard },
  { key: "transferencia", label: "Transferencia", icon: Landmark },
];

// Ventas del período por método de pago (para cuadrar caja y banco).
export default function PagosResumen({ data, formatCurrency, cancelaciones }: { data: Metodos; formatCurrency: (n: number) => string; cancelaciones?: { n: number; total: number } }) {
  return (
    <div className="mb-6">
      <h3 className="mb-3 font-semibold text-ink">Ventas por método de pago</h3>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {ITEMS.map(({ key, label, icon: Icon }) => {
          const m = data?.[key] || { ventas: 0, total: 0 };
          return (
            <div key={key} className="flex items-center gap-3 rounded-lg bg-surface2 p-4">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand/15 text-brand-text">
                <Icon className="h-5 w-5" />
              </span>
              <div>
                <div className="text-sm text-muted">{label} · {m.ventas} {m.ventas === 1 ? "venta" : "ventas"}</div>
                <div className="text-lg font-semibold text-ink">{formatCurrency(m.total)}</div>
              </div>
            </div>
          );
        })}
      </div>
      {cancelaciones && cancelaciones.n > 0 && (
        <p className="mt-2 text-sm text-red-600">
          Ventas canceladas (no incluidas en estos totales): {cancelaciones.n} por {formatCurrency(cancelaciones.total)}
        </p>
      )}
    </div>
  );
}
