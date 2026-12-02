import React, { useEffect, useState } from "react";
import Swal from "sweetalert2";

// Sección "Respaldos" de Configuración. Solo funciona en la app de escritorio (usa window.ipc).
const primario = "rounded-xl bg-brand px-4 py-2 font-semibold text-white hover:bg-brand-hover disabled:opacity-60";
const secundario = "rounded-xl border border-line bg-surface px-4 py-2 font-semibold text-ink hover:bg-surface2 disabled:opacity-60";

export default function RespaldosPanel() {
  const [estado, setEstado] = useState<any>(null);
  const [error, setError] = useState("");
  const [ocupado, setOcupado] = useState(false);

  const llamar = async (canal: string) => {
    setOcupado(true);
    setError("");
    try {
      const r: any = await window.ipc.invoke(`respaldo:${canal}`);
      if (!r.ok) setError(r.error);
      return r.ok ? r.data : null;
    } catch (e) {
      setError("Los respaldos solo funcionan en la aplicación instalada.");
      return null;
    } finally {
      setOcupado(false);
    }
  };

  const cargar = async (canal = "estado") => {
    const data = await llamar(canal);
    if (data) setEstado(data);
  };

  useEffect(() => {
    if (typeof window.ipc?.invoke !== "function") setError("Los respaldos solo funcionan en la aplicación instalada.");
    else cargar();
  }, []);

  const guardarCopia = async () => {
    const data = await llamar("guardar");
    if (data?.archivo) Swal.fire({ title: "Copia guardada", text: data.archivo, icon: "success" });
  };

  const fecha = (iso?: string) => (iso ? new Date(iso).toLocaleString("es-MX", { dateStyle: "long", timeStyle: "short" }) : "todavía no hay");

  return (
    <div className="space-y-6 text-ink">
      {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">{error}</p>}

      {estado && (
        <>
          <section className="space-y-2">
            <h2 className="font-bold">Respaldo automático</h2>
            <p className="text-sm">Último: <strong>{fecha(estado.ultimo)}</strong></p>
            <p className="text-sm text-muted">Se guarda al abrir y al cerrar la app, y cada 4 horas. Se conservan los últimos 30 días.</p>
            <p className="break-all text-xs text-muted">{estado.carpetaLocal}</p>
            {estado.error && <p className="text-sm font-semibold text-red-600">El último intento falló: {estado.error}</p>}
          </section>

          <section className="space-y-2 border-t border-line pt-4">
            <h2 className="font-bold">Segunda copia fuera de esta computadora</h2>
            {estado.carpetaExtra ? (
              <p className="break-all text-sm">{estado.carpetaExtra}</p>
            ) : (
              <p className="rounded-lg bg-yellow-50 px-3 py-2 text-sm font-semibold text-yellow-700">
                Si esta computadora se daña, los respaldos se pierden con ella. Elige una memoria USB o una carpeta en la nube.
              </p>
            )}
            {estado.errorExtra && <p className="text-sm font-semibold text-red-600">No se pudo copiar: {estado.errorExtra}</p>}
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={ocupado} className={primario} onClick={() => cargar("elegir-carpeta")}>Elegir carpeta</button>
              {estado.carpetaExtra && <button type="button" disabled={ocupado} className={secundario} onClick={() => cargar("quitar-carpeta")}>Dejar de copiar ahí</button>}
            </div>
          </section>

          <section className="space-y-2 border-t border-line pt-4">
            <h2 className="font-bold">Copia manual y restauración</h2>
            <p className="text-sm text-muted">Restaurar reemplaza productos, ventas y usuarios con los del archivo, y reinicia la app.</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={ocupado} className={secundario} onClick={guardarCopia}>Guardar una copia</button>
              <button type="button" disabled={ocupado} className={secundario} onClick={() => llamar("restaurar")}>Restaurar un respaldo</button>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
