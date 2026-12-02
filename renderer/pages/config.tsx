import React, { useEffect, useState } from "react";
import apiFetch from "../lib/api";
import Swal from "sweetalert2";
import { useRouter } from "next/router";
import { DatabaseBackup, KeyRound, Palette, Store } from "lucide-react";
import AppearancePanel from "../components/AppearancePanel";
import RespaldosPanel from "../components/RespaldosPanel";
import LicenciaPanel, { useLicencia } from "../components/LicenciaPanel";

const MONEDAS: { code: string; label: string }[] = [
  { code: "MXN", label: "MXN · Peso mexicano" },
  { code: "USD", label: "USD · Dólar estadounidense" },
  { code: "EUR", label: "EUR · Euro" },
  { code: "COP", label: "COP · Peso colombiano" },
  { code: "ARS", label: "ARS · Peso argentino" },
  { code: "CLP", label: "CLP · Peso chileno" },
  { code: "PEN", label: "PEN · Sol peruano" },
  { code: "GTQ", label: "GTQ · Quetzal" },
  { code: "CRC", label: "CRC · Colón costarricense" },
];

type Tab = "tienda" | "apariencia" | "respaldos" | "licencia";

const inputCls = "w-full rounded-xl border border-line bg-surface px-3 py-2 text-ink focus:border-brand focus:ring-4 focus:ring-brand/15 outline-none";
const labelCls = "block text-sm font-medium text-brand-text mb-1";

export default function ConfiguracionPage() {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>("tienda");
  const [licencia, setLicencia] = useLicencia();
  const [form, setForm] = useState({
    nombre_empresa: "",
    logo: "",
    direccion: "",
    telefono: "",
    rfc: "",
    moneda: "MXN",
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const resp = await apiFetch("/api/config/configuracion");
        if (resp.ok && resp.data) setForm({ ...form, ...resp.data, rfc: resp.data.rfc ?? "" });
      } catch (e) {
        setError("Error al cargar configuración");
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function handleInput(e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) {
    setForm({ ...form, [e.target.name]: e.target.value });
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const resp = await apiFetch("/api/config/configuracion", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      if (!resp.ok) {
        setError(resp.error || "Error al actualizar");
      } else {
        await Swal.fire({
          title: "¡Guardado!",
          text: "La configuración ha sido actualizada.",
          icon: "success",
          confirmButtonText: "OK",
          timer: 1600,
        });
        router.push("/menuPrincipal");
      }
    } catch (e) {
      setError("Error al actualizar");
    } finally {
      setSaving(false);
    }
  }

  const monedaConocida = MONEDAS.some((m) => m.code === form.moneda);

  const tabBtn = (key: Tab, label: string, Icon: any) => (
    <button
      type="button"
      onClick={() => setTab(key)}
      aria-selected={tab === key}
      role="tab"
      className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold ${
        tab === key ? "bg-brand text-white shadow-soft" : "text-ink hover:bg-surface2"
      }`}
    >
      <Icon className="h-4 w-4" /> {label}
    </button>
  );

  return (
    <div className="min-h-screen bg-app p-6">
      <button
        onClick={() => (window.location.href = "/menuPrincipal")}
        className="mb-4 rounded-xl bg-brand px-4 py-2 font-semibold text-white shadow hover:bg-brand-hover"
      >
        ← Volver al menú principal
      </button>

      <div className="mx-auto w-full max-w-2xl">
        <h1 className="mb-4 text-2xl font-bold text-brand-text">Configuración</h1>

        <div role="tablist" className="mb-4 inline-flex gap-1 rounded-xl border border-line bg-surface p-1">
          {tabBtn("tienda", "Tienda", Store)}
          {tabBtn("apariencia", "Apariencia", Palette)}
          {tabBtn("respaldos", "Respaldos", DatabaseBackup)}
          {tabBtn("licencia", "Licencia", KeyRound)}
        </div>

        <div key={tab} className="step-enter rounded-xl border border-line bg-surface p-8 shadow-soft">
          {tab === "apariencia" ? (
            <AppearancePanel />
          ) : tab === "respaldos" ? (
            <RespaldosPanel />
          ) : tab === "licencia" ? (
            <LicenciaPanel licencia={licencia} onCambio={setLicencia} />
          ) : loading ? (
            <p className="text-muted">Cargando...</p>
          ) : (
            <form className="space-y-4" onSubmit={handleSubmit}>
              <div>
                <label className={labelCls} htmlFor="nombre_empresa">Nombre de la tienda</label>
                <input id="nombre_empresa" name="nombre_empresa" value={form.nombre_empresa} onChange={handleInput} placeholder="Nombre de la tienda" required className={inputCls} />
              </div>
              <div>
                <label className={labelCls} htmlFor="direccion">Dirección</label>
                <textarea id="direccion" name="direccion" value={form.direccion} onChange={handleInput} placeholder="Dirección" required className={inputCls} />
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className={labelCls} htmlFor="telefono">Teléfono</label>
                  <input id="telefono" name="telefono" value={form.telefono} onChange={handleInput} placeholder="Teléfono" required className={inputCls} />
                </div>
                <div>
                  <label className={labelCls} htmlFor="rfc">RFC (opcional)</label>
                  <input id="rfc" name="rfc" value={form.rfc} onChange={handleInput} placeholder="RFC" className={inputCls} />
                </div>
              </div>
              <div>
                <label className={labelCls} htmlFor="moneda">Moneda</label>
                <select id="moneda" name="moneda" value={form.moneda} onChange={handleInput} className={inputCls}>
                  {!monedaConocida && <option value={form.moneda}>{form.moneda}</option>}
                  {MONEDAS.map((m) => (
                    <option key={m.code} value={m.code}>{m.label}</option>
                  ))}
                </select>
                <p className="mt-1 text-xs text-muted">Se usa en ventas, tickets, inventario y reportes.</p>
              </div>
              <button
                type="submit"
                disabled={saving}
                className="mt-2 w-full rounded-xl bg-brand px-4 py-2 font-semibold text-white shadow hover:bg-brand-hover disabled:opacity-60"
              >
                {saving ? "Guardando..." : "Guardar cambios"}
              </button>
              {error && <div className="mt-2 text-red-600">{error}</div>}
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
