import React, { useEffect, useState } from "react";

// Estado y activación de la licencia. Solo funciona en la app de escritorio (usa window.ipc).
export type Licencia = {
  tipo: "activada" | "prueba" | "vencida";
  equipo: string;
  diasRestantes: number;
  cliente?: string;
  numero?: string;
};

export const textoPrueba = (l: Licencia) =>
  l.tipo === "vencida"
    ? "La prueba terminó: no se pueden registrar ventas"
    : `Prueba: ${l.diasRestantes === 1 ? "queda 1 día" : `quedan ${l.diasRestantes} días`}`;

// null mientras carga o fuera de la app de escritorio
export function useLicencia() {
  const [licencia, setLicencia] = useState<Licencia | null>(null);
  useEffect(() => {
    if (typeof window.ipc?.invoke !== "function") return;
    window.ipc.invoke<any>("licencia:estado").then((r) => r?.ok && setLicencia(r.data)).catch(() => {});
  }, []);
  return [licencia, setLicencia] as const;
}

export default function LicenciaPanel({ licencia, onCambio }: { licencia: Licencia | null; onCambio: (l: Licencia) => void }) {
  const [texto, setTexto] = useState("");
  const [error, setError] = useState("");
  const [copiado, setCopiado] = useState(false);

  if (!licencia) return <p className="text-sm text-muted">La licencia solo se maneja en la aplicación instalada.</p>;

  if (licencia.tipo === "activada") {
    return (
      <div className="space-y-1 text-ink">
        <p className="font-bold text-brand-text">Licencia activada</p>
        <p className="text-sm">A nombre de: <strong>{licencia.cliente}</strong></p>
        <p className="text-sm">Número: {licencia.numero}</p>
        <p className="text-sm text-muted">Equipo: {licencia.equipo}</p>
      </div>
    );
  }

  const activar = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    const r = await window.ipc.invoke<any>("licencia:activar", texto);
    if (r.ok) onCambio(r.data);
    else setError(r.error);
  };

  const copiar = () => navigator.clipboard.writeText(licencia.equipo).then(() => setCopiado(true)).catch(() => {});

  return (
    <form onSubmit={activar} className="space-y-4 text-ink">
      <p className={`font-bold ${licencia.tipo === "vencida" ? "text-red-600" : "text-ink"}`}>{textoPrueba(licencia)}</p>

      <div>
        <p className="text-sm font-semibold">Código de este equipo</p>
        <div className="mt-1 flex items-center gap-2">
          <code className="select-all rounded-lg bg-surface2 px-3 py-2 text-xl font-bold tracking-wider">{licencia.equipo}</code>
          <button type="button" onClick={copiar} className="rounded-xl border border-line px-3 py-2 text-sm font-semibold hover:bg-surface2">
            {copiado ? "Copiado" : "Copiar"}
          </button>
        </div>
        <p className="mt-1 text-sm text-muted">Envíalo a tu proveedor para recibir tu licencia.</p>
      </div>

      <label className="block text-sm font-semibold">
        Pega aquí tu licencia
        <textarea value={texto} onChange={(e) => setTexto(e.target.value)} rows={4} required spellCheck={false}
          className="mt-1 w-full rounded-xl border border-line px-3 py-2 text-sm font-normal" />
      </label>
      <label className="block text-sm text-muted">
        o elige el archivo:{" "}
        <input type="file" accept=".lic,.txt" onChange={(e) => e.target.files?.[0]?.text().then(setTexto)} />
      </label>

      {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">{error}</p>}
      <button type="submit" className="w-full rounded-xl bg-brand px-4 py-2 font-semibold text-white hover:bg-brand-hover">Activar licencia</button>
    </form>
  );
}
