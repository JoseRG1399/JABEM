import React, { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ArrowLeft, ArrowRight, Check, Droplet, Info, Lightbulb, Package, Plus, Ruler, Scale, Shapes, Trash2, X } from "lucide-react";
import apiFetch from "../lib/api";
import { esFraccionable } from "../../shared/unidades";

type Unidad = "kg" | "metro" | "litro" | "bulto" | "pieza";
type Mode = "nuevo" | "presentaciones";

type Categoria = { id: number; nombre: string };
type Row = { key: number; nombre: string; factor: string; precio: string; codigo: string; es_default: boolean };

interface Props {
  mode: Mode;
  productoId?: number; // solo para mode="presentaciones"
  categorias: Categoria[];
  onClose: () => void;
  onSaved: () => void; // refrescar la lista del padre
}

const UNIDADES: { key: Unidad; titulo: string; corto: string; plural: string; ejemplo: string; icon: any }[] = [
  { key: "kg", titulo: "Por peso (kilogramos)", corto: "kg", plural: "kilogramos", ejemplo: "Croquetas, semillas o alimento a granel que se pesa en báscula.", icon: Scale },
  { key: "metro", titulo: "Por metro", corto: "m", plural: "metros", ejemplo: "Cable, manguera, cadena o tela que se corta a la medida.", icon: Ruler },
  { key: "litro", titulo: "Por litro", corto: "L", plural: "litros", ejemplo: "Thinner, aguarrás o aceite que se despacha a granel.", icon: Droplet },
  { key: "pieza", titulo: "Por pieza", corto: "pza", plural: "piezas", ejemplo: "Herramientas, accesorios, juguetes: se cuentan de uno en uno.", icon: Shapes },
  { key: "bulto", titulo: "Por bulto o costal", corto: "bulto", plural: "bultos", ejemplo: "Productos que llegan y se cuentan en sacos o bultos completos.", icon: Package },
];

const unidadInfo = (u: string) => UNIDADES.find((x) => x.key === u);

// Plantillas rápidas según la unidad base
function plantillas(base: Unidad): { nombre: string; factor: string; pideFactor?: string; ayuda: string }[] {
  if (base === "kg")
    return [
      { nombre: "Kg suelto", factor: "1", ayuda: "Venta por peso: el cliente pide la cantidad que quiere." },
      { nombre: "Medio kilo", factor: "0.5", ayuda: "Bolsa de medio kilo." },
      { nombre: "Costal", factor: "", pideFactor: "¿Cuántos kg trae el costal?", ayuda: "Costal o bulto cerrado de varios kilos." },
    ];
  if (base === "metro")
    return [
      { nombre: "Metro suelto", factor: "1", ayuda: "Se corta a la medida que pida el cliente." },
      { nombre: "Rollo", factor: "", pideFactor: "¿Cuántos metros trae el rollo?", ayuda: "Rollo cerrado." },
    ];
  if (base === "litro")
    return [
      { nombre: "Litro suelto", factor: "1", ayuda: "Se despacha la cantidad que pida el cliente." },
      { nombre: "Medio litro", factor: "0.5", ayuda: "Envase de medio litro." },
      { nombre: "Cubeta", factor: "", pideFactor: "¿Cuántos litros trae la cubeta?", ayuda: "Cubeta, galón o tambo cerrado." },
    ];
  if (base === "pieza")
    return [
      { nombre: "Pieza", factor: "1", ayuda: "Se vende de una en una." },
      { nombre: "Caja", factor: "", pideFactor: "¿Cuántas piezas trae la caja?", ayuda: "Caja o paquete con varias piezas." },
    ];
  return [
    { nombre: "Bulto completo", factor: "1", ayuda: "Se vende el bulto cerrado." },
    { nombre: "Medio bulto", factor: "0.5", ayuda: "La mitad de un bulto." },
  ];
}

// La "unidad" de la presentación se deduce sola: así el usuario no tiene que decidirla.
// (Ventas reconoce la venta suelta con unidad kg, metro o litro y equivalencia 1.)
function inferUnidad(base: Unidad, factor: number): Unidad {
  if (factor === 1) return base;
  if (esFraccionable(base) && factor < 1) return base;
  return "bulto";
}

let rowSeq = 1;
const nuevaFila = (p: Partial<Row> = {}): Row => ({ key: rowSeq++, nombre: "", factor: "", precio: "", codigo: "", es_default: false, ...p });

const num = (v: string) => (v === "" || v === undefined ? NaN : Number(v));
const fmtNum = (n: number) => (Number.isInteger(n) ? String(n) : String(Number(n.toFixed(4))));

const inputCls = "w-full rounded-xl border border-line bg-surface px-3 py-2 text-ink outline-none focus:border-brand focus:ring-4 focus:ring-brand/15";
const labelCls = "mb-1 block text-sm font-semibold text-ink";

function Hint({ children, tone = "info" }: { children: React.ReactNode; tone?: "info" | "warn" | "ok" }) {
  const styles = {
    info: "border-accent/30 bg-accent/10 text-ink",
    warn: "border-yellow-300 bg-yellow-50 text-ink",
    ok: "border-green-200 bg-green-50 text-ink",
  }[tone];
  const Icon = tone === "warn" ? AlertTriangle : tone === "ok" ? Check : Lightbulb;
  return (
    <div className={`flex gap-2 rounded-xl border p-3 text-sm ${styles}`}>
      <Icon className="mt-0.5 h-4 w-4 shrink-0" />
      <div>{children}</div>
    </div>
  );
}

export default function ProductWizard({ mode, productoId, categorias, onClose, onSaved }: Props) {
  const esNuevo = mode === "nuevo";
  const steps = esNuevo ? ["Producto", "Medida", "Inventario", "Venta", "Revisión"] : ["Producto", "Presentaciones", "Revisión"];

  const [step, setStep] = useState(0);
  const [done, setDone] = useState<null | { nombre: string; n: number }>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [moneda, setMoneda] = useState("MXN");

  const [cats, setCats] = useState<Categoria[]>(categorias);
  useEffect(() => setCats(categorias), [categorias]);
  const [nuevaCat, setNuevaCat] = useState<null | string>(null);
  const [creandoCat, setCreandoCat] = useState(false);

  const [producto, setProducto] = useState({
    nombre: "",
    descripcion: "",
    categoria_id: "",
    unidad_base: "" as "" | Unidad,
    stock_actual: "0",
    stock_minimo: "0",
    precio_compra: "0",
    codigo_barras: "",
  });
  const [rows, setRows] = useState<Row[]>([]);
  const [existente, setExistente] = useState<any>(null); // producto existente (modo presentaciones)
  const [cargando, setCargando] = useState(!esNuevo);
  const panelRef = useRef<HTMLDivElement>(null);

  const base: Unidad | "" = esNuevo ? producto.unidad_base : existente?.unidad_base || "";
  const info = base ? unidadInfo(base) : undefined;
  const costo = esNuevo ? num(producto.precio_compra) : Number(existente?.precio_compra ?? 0);

  const money = (n: number) => {
    try {
      return new Intl.NumberFormat("es-MX", { style: "currency", currency: moneda }).format(n || 0);
    } catch {
      return `$${(n || 0).toFixed(2)}`;
    }
  };

  // Moneda de la tienda
  useEffect(() => {
    apiFetch("/api/config/configuracion").then((r) => { if (r.ok && r.data?.moneda) setMoneda(r.data.moneda); }).catch(() => {});
  }, []);

  // Modo "agregar presentaciones": cargar el producto
  useEffect(() => {
    if (esNuevo || !productoId) return;
    (async () => {
      const r = await apiFetch(`/api/alta-productos/productos-detalle?id=${productoId}`);
      if (r.ok && r.data) setExistente(r.data);
      else setError(r.error || "No se pudo cargar el producto");
      setCargando(false);
    })();
  }, [esNuevo, productoId]);

  // Al llegar al paso de presentaciones por primera vez, sugerir una fila inicial
  const yaSugerido = useRef(false);
  useEffect(() => {
    const enPasoVentas = esNuevo ? step === 3 : step === 1;
    if (enPasoVentas && base && rows.length === 0 && !yaSugerido.current) {
      yaSugerido.current = true;
      const t = plantillas(base)[0];
      const sinDefault = esNuevo || !(existente?.presentaciones || []).some((p: any) => p.es_default);
      setRows([nuevaFila({ nombre: t.nombre, factor: t.factor, es_default: sinDefault })]);
    }
  }, [step, base, rows.length, esNuevo, existente]);

  // Cerrar con Escape
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !saving) cerrar(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  useEffect(() => { panelRef.current?.scrollTo({ top: 0, behavior: "smooth" }); }, [step]);

  const dirty = producto.nombre !== "" || rows.some((r) => r.nombre || r.precio);
  function cerrar() {
    if (done || !dirty || window.confirm("¿Salir del asistente? Se perderán los datos que aún no guardaste.")) onClose();
  }

  const setP = (patch: Partial<typeof producto>) => { setProducto((p) => ({ ...p, ...patch })); setError(null); };
  const setRow = (key: number, patch: Partial<Row>) => { setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r))); setError(null); };

  async function crearCategoria() {
    const nombre = (nuevaCat || "").trim();
    if (!nombre) return setError("Escribe el nombre de la nueva categoría");
    setCreandoCat(true);
    const r = await apiFetch("/api/alta-productos/categorias-alta", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ nombre, descripcion: "" }),
    });
    setCreandoCat(false);
    if (!r.ok) return setError(r.error || "No se pudo crear la categoría");
    const id = (r.data as any)?.id;
    setCats((c) => [...c, { id, nombre }].sort((a, b) => a.nombre.localeCompare(b.nombre)));
    setP({ categoria_id: String(id) });
    setNuevaCat(null);
  }

  // ---------- Validaciones ----------
  const filaError = (r: Row, i: number): string | null => {
    const n = `Presentación ${i + 1}`;
    if (!r.nombre.trim()) return `${n}: escribe un nombre (por ejemplo "Kg suelto").`;
    const f = num(r.factor);
    if (!(f > 0)) return `${n}: indica a cuánto equivale (debe ser mayor que 0).`;
    const p = num(r.precio);
    if (!(p >= 0)) return `${n}: escribe el precio de venta.`;
    return null;
  };

  function validarPaso(i: number): string | null {
    const nombrePaso = steps[i];
    if (esNuevo) {
      if (i === 0) {
        if (producto.nombre.trim().length < 2) return "Escribe el nombre del producto.";
        if (!producto.categoria_id) return "Elige una categoría (o crea una nueva).";
      }
      if (i === 1 && !producto.unidad_base) return "Elige cómo se mide este producto.";
      if (i === 2) {
        if (!(num(producto.stock_actual) >= 0)) return "El inventario inicial debe ser 0 o más.";
        if (!(num(producto.stock_minimo) >= 0)) return "El aviso de stock bajo debe ser 0 o más.";
        if (!(num(producto.precio_compra) >= 0)) return "El costo debe ser 0 o más.";
      }
      if (i === 3) return validarFilas();
    } else if (nombrePaso === "Presentaciones") {
      return validarFilas();
    }
    return null;
  }

  function validarFilas(): string | null {
    if (rows.length === 0) return "Agrega al menos una presentación de venta.";
    for (let i = 0; i < rows.length; i++) { const e = filaError(rows[i], i); if (e) return e; }
    const nombres = rows.map((r) => r.nombre.trim().toLowerCase());
    if (new Set(nombres).size !== nombres.length) return "Hay dos presentaciones con el mismo nombre.";
    const codigos = rows.map((r) => r.codigo.trim()).filter(Boolean);
    if (new Set(codigos).size !== codigos.length) return "Hay códigos de barras repetidos.";
    return null;
  }

  function siguiente() {
    const e = validarPaso(step);
    if (e) return setError(e);
    setError(null);
    setStep((s) => Math.min(s + 1, steps.length - 1));
  }
  const atras = () => { setError(null); setStep((s) => Math.max(0, s - 1)); };

  // ---------- Guardado ----------
  async function guardar() {
    // Revalidar todo por si algo cambió
    for (let i = 0; i < steps.length - 1; i++) {
      const e = validarPaso(i);
      if (e) { setStep(i); return setError(e); }
    }
    setSaving(true);
    setError(null);
    const presPayload = rows.map((r) => {
      const f = num(r.factor);
      return {
        nombre: r.nombre.trim(),
        unidad: inferUnidad(base as Unidad, f),
        factor_a_base: f,
        precio_unitario: num(r.precio),
        codigo_barras: r.codigo.trim() || null,
        es_default: r.es_default,
      };
    });
    let r;
    if (esNuevo) {
      r = await apiFetch("/api/productRegister/producto-completo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          producto: {
            nombre: producto.nombre.trim(),
            descripcion: producto.descripcion.trim(),
            categoria_id: Number(producto.categoria_id),
            unidad_base: producto.unidad_base,
            stock_actual: num(producto.stock_actual),
            stock_minimo: num(producto.stock_minimo),
            precio_compra: num(producto.precio_compra),
            codigo_barras: producto.codigo_barras.trim() || null,
          },
          presentaciones: presPayload,
        }),
      });
    } else {
      r = await apiFetch("/api/alta-productos/presentaciones", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(presPayload.map((p) => ({ ...p, producto_id: productoId }))),
      });
    }
    setSaving(false);
    if (!r.ok) return setError(r.error || "No se pudo guardar. Revisa los datos e inténtalo de nuevo.");
    onSaved();
    setDone({ nombre: esNuevo ? producto.nombre.trim() : existente?.nombre || "el producto", n: presPayload.length });
  }

  function reiniciar() {
    setDone(null);
    setStep(0);
    setRows([]);
    yaSugerido.current = false;
    setProducto({ nombre: "", descripcion: "", categoria_id: "", unidad_base: "", stock_actual: "0", stock_minimo: "0", precio_compra: "0", codigo_barras: "" });
  }

  // ---------- Piezas de UI ----------
  const generarCodigo = (nombre: string) => `${(nombre || "PROD").replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 8)}${Math.floor(100000 + Math.random() * 900000)}`;

  const agregarPlantilla = (t: ReturnType<typeof plantillas>[number]) => {
    setRows((rs) => [...rs, nuevaFila({ nombre: t.nombre, factor: t.factor, es_default: rs.length === 0 && (esNuevo || !(existente?.presentaciones || []).some((p: any) => p.es_default)) })]);
    setError(null);
  };
  const quitarFila = (key: number) => setRows((rs) => {
    const next = rs.filter((r) => r.key !== key);
    if (next.length && esNuevo && !next.some((r) => r.es_default)) next[0] = { ...next[0], es_default: true };
    return next;
  });
  const marcarDefault = (key: number) => setRows((rs) => rs.map((r) => ({ ...r, es_default: r.key === key })));

  const tieneSuelto = rows.some((r) => num(r.factor) === 1);

  const renderPresentaciones = () => {
    if (!base) return null;
    const tpls = plantillas(base as Unidad);
    return (
      <div className="space-y-4">
        <Hint>
          Una <strong>presentación</strong> es cada forma en la que vendes este producto. Para cada una dinos a cuántos{" "}
          <strong>{info?.plural}</strong> equivale y su precio. Así, cuando vendas, el inventario descuenta lo correcto solo.
        </Hint>

        {!esNuevo && (existente?.presentaciones || []).length > 0 && (
          <div className="rounded-xl border border-line bg-surface2 p-3 text-sm">
            <div className="mb-1 font-semibold text-ink">Ya tiene estas presentaciones:</div>
            <ul className="list-inside list-disc text-muted">
              {existente.presentaciones.map((p: any) => (
                <li key={p.id}>{p.nombre} — equivale a {fmtNum(Number(p.factor_a_base))} {info?.corto} — {money(Number(p.precio_unitario))}{p.es_default ? " (por defecto)" : ""}{p.activo === false ? " · desactivada" : ""}</li>
              ))}
            </ul>
          </div>
        )}

        <div>
          <div className="mb-2 text-sm font-semibold text-ink">Agregar con un clic:</div>
          <div className="flex flex-wrap gap-2">
            {tpls.map((t) => (
              <button key={t.nombre} type="button" title={t.ayuda} onClick={() => agregarPlantilla(t)}
                className="inline-flex items-center gap-1 rounded-full border border-brand/40 bg-brand/10 px-3 py-1.5 text-sm font-medium text-brand-text hover:bg-brand/20">
                <Plus className="h-3.5 w-3.5" /> {t.nombre}
              </button>
            ))}
            <button type="button" onClick={() => setRows((rs) => [...rs, nuevaFila()])}
              className="inline-flex items-center gap-1 rounded-full border border-line bg-surface px-3 py-1.5 text-sm font-medium text-ink hover:bg-surface2">
              <Plus className="h-3.5 w-3.5" /> Otra
            </button>
          </div>
        </div>

        <div className="space-y-3">
          {rows.map((r, i) => {
            const f = num(r.factor);
            const p = num(r.precio);
            const porBase = f > 0 && p >= 0 ? p / f : NaN;
            const ganancia = f > 0 && p >= 0 && costo > 0 ? p - f * costo : NaN;
            const margen = !isNaN(ganancia) && p > 0 ? (ganancia / p) * 100 : NaN;
            const tpl = tpls.find((t) => t.nombre === r.nombre && t.pideFactor);
            return (
              <div key={r.key} className="step-enter rounded-xl border border-line bg-surface p-4 shadow-soft">
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-sm font-semibold text-brand-text">Presentación {i + 1}</span>
                  <button type="button" onClick={() => quitarFila(r.key)} className="rounded-lg p-1.5 text-muted hover:bg-red-50 hover:text-red-600" title="Quitar">
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="sm:col-span-3">
                    <label className={labelCls}>Nombre que verá el cajero</label>
                    <input className={inputCls} value={r.nombre} placeholder='Ej. "Kg suelto", "Costal 20 kg", "Pieza"' onChange={(e) => setRow(r.key, { nombre: e.target.value })} />
                  </div>
                  <div>
                    <label className={labelCls}>{tpl?.pideFactor || `Equivale a (${info?.corto})`}</label>
                    <div className="relative">
                      <input className={`${inputCls} pr-14`} type="number" min="0" step="any" value={r.factor} placeholder={base === "kg" ? "1" : "1"} onChange={(e) => setRow(r.key, { factor: e.target.value })} />
                      <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-muted">{info?.corto}</span>
                    </div>
                  </div>
                  <div>
                    <label className={labelCls}>Precio de venta</label>
                    <div className="relative">
                      <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-muted">$</span>
                      <input className={`${inputCls} pl-7`} type="number" min="0" step="0.01" value={r.precio} placeholder="0.00" onChange={(e) => setRow(r.key, { precio: e.target.value })} />
                    </div>
                  </div>
                  <div className="flex items-end">
                    <label className="flex cursor-pointer items-center gap-2 pb-2 text-sm text-ink">
                      <input type="radio" name="pres-default" checked={r.es_default} onChange={() => marcarDefault(r.key)} className="h-4 w-4 accent-[rgb(var(--brand))]" />
                      Sugerida al vender
                    </label>
                  </div>
                </div>

                {(!isNaN(porBase) || !isNaN(ganancia)) && (
                  <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 rounded-lg bg-surface2 px-3 py-2 text-sm text-muted">
                    {!isNaN(porBase) && f !== 1 && <span>Sale a <strong className="text-ink">{money(porBase)}</strong> por {info?.corto}</span>}
                    {!isNaN(ganancia) && (
                      <span>
                        Ganas <strong className={ganancia >= 0 ? "text-green-600" : "text-red-600"}>{money(ganancia)}</strong> por venta
                        {!isNaN(margen) && <> ({margen.toFixed(0)}%)</>}
                        {ganancia < 0 && " — ¡estás vendiendo por debajo del costo!"}
                      </span>
                    )}
                  </div>
                )}

                <details className="mt-3">
                  <summary className="cursor-pointer text-sm text-muted hover:text-ink">Código de barras (opcional)</summary>
                  <div className="mt-2 flex gap-2">
                    <input className={inputCls} value={r.codigo} placeholder="Escanea o escribe el código" onChange={(e) => setRow(r.key, { codigo: e.target.value })} />
                    <button type="button" onClick={() => setRow(r.key, { codigo: generarCodigo(producto.nombre || existente?.nombre || r.nombre) })}
                      className="shrink-0 rounded-xl border border-line bg-surface px-3 text-sm font-medium text-ink hover:bg-surface2">Generar</button>
                  </div>
                </details>
              </div>
            );
          })}
        </div>

        {esFraccionable(base) && !tieneSuelto && rows.length > 0 && (
          <Hint tone="warn">
            Para <strong>vender suelto</strong> en caja necesitas una presentación que equivalga a <strong>1 {info?.corto}</strong> (por ejemplo "{plantillas(base as Unidad)[0].nombre}"). Sin ella solo podrás vender por empaque.
          </Hint>
        )}
      </div>
    );
  };

  const renderRevision = () => (
    <div className="space-y-4">
      <Hint tone="ok">Casi listo. Revisa que todo esté bien y pulsa <strong>Guardar</strong>.</Hint>
      {esNuevo ? (
        <div className="rounded-xl border border-line bg-surface p-4">
          <h4 className="mb-2 font-semibold text-ink">Producto</h4>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
            <div className="flex justify-between gap-2"><dt className="text-muted">Nombre</dt><dd className="font-medium text-ink">{producto.nombre}</dd></div>
            <div className="flex justify-between gap-2"><dt className="text-muted">Categoría</dt><dd className="font-medium text-ink">{cats.find((c) => String(c.id) === producto.categoria_id)?.nombre}</dd></div>
            <div className="flex justify-between gap-2"><dt className="text-muted">Se mide en</dt><dd className="font-medium text-ink">{info?.plural}</dd></div>
            <div className="flex justify-between gap-2"><dt className="text-muted">Inventario inicial</dt><dd className="font-medium text-ink">{fmtNum(num(producto.stock_actual))} {info?.corto}</dd></div>
            <div className="flex justify-between gap-2"><dt className="text-muted">Avisar si quedan menos de</dt><dd className="font-medium text-ink">{fmtNum(num(producto.stock_minimo))} {info?.corto}</dd></div>
            <div className="flex justify-between gap-2"><dt className="text-muted">Costo por {info?.corto}</dt><dd className="font-medium text-ink">{money(num(producto.precio_compra))}</dd></div>
          </dl>
        </div>
      ) : (
        <div className="rounded-xl border border-line bg-surface p-4 text-sm">
          Agregarás presentaciones a <strong className="text-ink">{existente?.nombre}</strong>.
        </div>
      )}
      <div className="overflow-hidden rounded-xl border border-line">
        <table className="w-full text-sm">
          <thead className="bg-surface2 text-left text-brand-text">
            <tr><th className="px-3 py-2">Presentación</th><th className="px-3 py-2">Equivale a</th><th className="px-3 py-2 text-right">Precio</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} className="border-t border-line">
                <td className="px-3 py-2 text-ink">{r.nombre}{r.es_default && <span className="ml-2 rounded-full bg-brand/15 px-2 py-0.5 text-xs text-brand-text">sugerida</span>}</td>
                <td className="px-3 py-2 text-muted">{fmtNum(num(r.factor))} {info?.corto}</td>
                <td className="px-3 py-2 text-right font-medium text-ink">{money(num(r.precio))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {esNuevo && num(producto.precio_compra) === 0 && (
        <Hint tone="warn">Dejaste el costo en 0: los reportes de ganancia mostrarán que ganas el 100%. Puedes volver al paso 3 para corregirlo.</Hint>
      )}
    </div>
  );

  // ---------- Contenido por paso ----------
  const nombrePasoActual = steps[step];
  let contenido: React.ReactNode = null;

  if (!esNuevo && cargando) {
    contenido = <p className="py-10 text-center text-muted">Cargando producto…</p>;
  } else if (esNuevo && step === 0) {
    contenido = (
      <div className="space-y-4">
        <Hint>Empecemos por lo básico: ¿cómo se llama el producto y a qué grupo pertenece?</Hint>
        <div>
          <label className={labelCls} htmlFor="w-nombre">Nombre del producto *</label>
          <input id="w-nombre" autoFocus className={inputCls} value={producto.nombre} placeholder='Ej. "Croquetas adulto 20 kg"' onChange={(e) => setP({ nombre: e.target.value })} onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), siguiente())} />
        </div>
        <div>
          <label className={labelCls} htmlFor="w-cat">Categoría *</label>
          {nuevaCat === null ? (
            <div className="flex gap-2">
              <select id="w-cat" className={inputCls} value={producto.categoria_id} onChange={(e) => setP({ categoria_id: e.target.value })}>
                <option value="">Selecciona una categoría</option>
                {cats.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
              </select>
              <button type="button" onClick={() => setNuevaCat("")} className="shrink-0 rounded-xl border border-brand/40 bg-brand/10 px-3 text-sm font-semibold text-brand-text hover:bg-brand/20">+ Nueva</button>
            </div>
          ) : (
            <div className="step-enter flex gap-2">
              <input autoFocus className={inputCls} value={nuevaCat} placeholder="Nombre de la nueva categoría" onChange={(e) => setNuevaCat(e.target.value)} onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), crearCategoria())} />
              <button type="button" disabled={creandoCat} onClick={crearCategoria} className="shrink-0 rounded-xl bg-brand px-3 text-sm font-semibold text-white hover:bg-brand-hover disabled:opacity-60">{creandoCat ? "…" : "Crear"}</button>
              <button type="button" onClick={() => setNuevaCat(null)} className="shrink-0 rounded-xl border border-line px-3 text-sm text-ink hover:bg-surface2">Cancelar</button>
            </div>
          )}
        </div>
        <div>
          <label className={labelCls} htmlFor="w-desc">Descripción <span className="font-normal text-muted">(opcional)</span></label>
          <textarea id="w-desc" className={inputCls} rows={2} value={producto.descripcion} placeholder="Marca, sabor, notas…" onChange={(e) => setP({ descripcion: e.target.value })} />
        </div>
        <details>
          <summary className="cursor-pointer text-sm text-muted hover:text-ink">Opciones avanzadas</summary>
          <div className="mt-2">
            <label className={labelCls} htmlFor="w-cb">Código de barras del producto (opcional)</label>
            <div className="flex gap-2">
              <input id="w-cb" className={inputCls} value={producto.codigo_barras} onChange={(e) => setP({ codigo_barras: e.target.value })} />
              <button type="button" onClick={() => setP({ codigo_barras: generarCodigo(producto.nombre) })} className="shrink-0 rounded-xl border border-line bg-surface px-3 text-sm font-medium text-ink hover:bg-surface2">Generar</button>
            </div>
          </div>
        </details>
      </div>
    );
  } else if (esNuevo && step === 1) {
    contenido = (
      <div className="space-y-4">
        <Hint>
          Elige la <strong>unidad en la que llevarás el inventario</strong>. Esta es la medida "de fondo": todo lo que vendas (suelto, costales, rollos, cubetas, cajas…) se convertirá a ella.
        </Hint>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {UNIDADES.map((u) => {
            const activo = producto.unidad_base === u.key;
            const Icon = u.icon;
            return (
              <button key={u.key} type="button" onClick={() => setP({ unidad_base: u.key })} aria-pressed={activo}
                className={`lift relative rounded-xl border-2 p-4 text-left ${activo ? "border-brand bg-brand/10" : "border-line bg-surface"}`}>
                {activo && <Check className="absolute right-3 top-3 h-5 w-5 text-brand-text" />}
                <Icon className="mb-2 h-7 w-7 text-brand-text" />
                <div className="font-semibold text-ink">{u.titulo}</div>
                <p className="mt-1 text-xs text-muted">{u.ejemplo}</p>
              </button>
            );
          })}
        </div>
        {esFraccionable(producto.unidad_base) && <Hint>Podrás vender "{plantillas(producto.unidad_base as Unidad)[0].nombre}" en la cantidad que pida el cliente y también empaques cerrados del mismo producto.</Hint>}
      </div>
    );
  } else if (esNuevo && step === 2) {
    contenido = (
      <div className="space-y-4">
        <Hint>Dinos con cuánto empiezas y cuánto te cuesta. Todo se expresa en <strong>{info?.plural}</strong>.</Hint>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <label className={labelCls}>¿Cuántos {info?.corto} tienes hoy?</label>
            <input className={inputCls} type="number" min="0" step="any" value={producto.stock_actual} onChange={(e) => setP({ stock_actual: e.target.value })} />
            <p className="mt-1 text-xs text-muted">Pon 0 si aún no recibes mercancía.</p>
          </div>
          <div>
            <label className={labelCls}>Avísame si quedan menos de</label>
            <input className={inputCls} type="number" min="0" step="any" value={producto.stock_minimo} onChange={(e) => setP({ stock_minimo: e.target.value })} />
            <p className="mt-1 text-xs text-muted">En {info?.corto}. Se marca como stock bajo.</p>
          </div>
          <div>
            <label className={labelCls}>¿Cuánto te cuesta cada {info?.corto}?</label>
            <div className="relative">
              <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-muted">$</span>
              <input className={`${inputCls} pl-7`} type="number" min="0" step="0.01" value={producto.precio_compra} onChange={(e) => setP({ precio_compra: e.target.value })} />
            </div>
            <p className="mt-1 text-xs text-muted">Precio de compra por {info?.corto}, para calcular tu ganancia.</p>
          </div>
        </div>
        {num(producto.stock_actual) > 0 && num(producto.precio_compra) > 0 && (
          <Hint tone="ok">Valor de tu inventario inicial: <strong>{money(num(producto.stock_actual) * num(producto.precio_compra))}</strong></Hint>
        )}
      </div>
    );
  } else if ((esNuevo && step === 3) || (!esNuevo && nombrePasoActual === "Presentaciones")) {
    contenido = renderPresentaciones();
  } else if (!esNuevo && step === 0) {
    contenido = (
      <div className="space-y-4">
        <Hint>Vas a agregar nuevas formas de venta a este producto.</Hint>
        <div className="rounded-xl border border-line bg-surface p-4">
          <div className="text-lg font-semibold text-ink">{existente?.nombre}</div>
          <div className="text-sm text-muted">{existente?.categoria?.nombre} · inventario en {info?.plural}</div>
        </div>
      </div>
    );
  } else {
    contenido = renderRevision();
  }

  // ---------- Render ----------
  return (
    <div className="overlay-enter fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 sm:p-6" role="dialog" aria-modal="true" aria-label={esNuevo ? "Nuevo producto" : "Agregar presentaciones"}>
      <div ref={panelRef} className="modal-enter max-h-[94vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-line bg-surface shadow-elevated">
        <div className="sticky top-0 z-10 border-b border-line bg-surface/95 px-5 pb-4 pt-4 backdrop-blur">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-lg font-bold text-brand-text">{esNuevo ? "Nuevo producto" : `Agregar presentaciones${existente ? ` · ${existente.nombre}` : ""}`}</h2>
            <button type="button" onClick={cerrar} className="rounded-lg p-1.5 text-muted hover:bg-surface2 hover:text-ink" aria-label="Cerrar"><X className="h-5 w-5" /></button>
          </div>
          {!done && (
            <ol className="flex items-center">
              {steps.map((s, i) => {
                const hecho = i < step;
                const actual = i === step;
                return (
                  <li key={s} className="flex flex-1 items-center last:flex-none">
                    <button type="button" disabled={!hecho} onClick={() => { setError(null); setStep(i); }} className="flex items-center gap-2 disabled:cursor-default">
                      <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold transition-colors ${hecho ? "bg-brand text-white" : actual ? "bg-brand text-white ring-4 ring-brand/25" : "bg-line text-muted"}`}>
                        {hecho ? <Check className="h-4 w-4" /> : i + 1}
                      </span>
                      <span className={`hidden text-sm sm:inline ${actual ? "font-semibold text-ink" : "text-muted"}`}>{s}</span>
                    </button>
                    {i < steps.length - 1 && <span className={`mx-2 h-0.5 flex-1 rounded transition-colors ${hecho ? "bg-brand" : "bg-line"}`} />}
                  </li>
                );
              })}
            </ol>
          )}
        </div>

        <div className="p-5">
          {done ? (
            <div className="step-enter py-8 text-center">
              <div className="modal-enter mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-brand text-white"><Check className="h-9 w-9" /></div>
              <h3 className="text-xl font-bold text-ink">¡Listo!</h3>
              <p className="mt-1 text-muted">
                {esNuevo ? <>Se guardó <strong className="text-ink">{done.nombre}</strong> con {done.n} {done.n === 1 ? "presentación" : "presentaciones"}.</> : <>Se agregaron {done.n} {done.n === 1 ? "presentación" : "presentaciones"} a <strong className="text-ink">{done.nombre}</strong>.</>}
              </p>
              <div className="mt-6 flex flex-col justify-center gap-3 sm:flex-row">
                {esNuevo && <button type="button" onClick={reiniciar} className="rounded-xl bg-brand px-5 py-2 font-semibold text-white hover:bg-brand-hover">Agregar otro producto</button>}
                <button type="button" onClick={onClose} className="rounded-xl border border-line px-5 py-2 font-semibold text-ink hover:bg-surface2">Cerrar</button>
              </div>
            </div>
          ) : (
            <>
              <div className="mb-4">
                <div className="text-xs font-semibold uppercase tracking-wide text-muted">Paso {step + 1} de {steps.length}</div>
                <h3 className="text-xl font-bold text-ink">
                  {esNuevo
                    ? ["¿Qué producto vas a agregar?", "¿Cómo se mide?", "Inventario y costo", "¿Cómo lo vas a vender?", "Revisa y guarda"][step]
                    : ["Producto seleccionado", "¿Cómo lo vas a vender?", "Revisa y guarda"][step]}
                </h3>
              </div>
              <div key={step} className="step-enter">{contenido}</div>
              {error && (
                <div role="alert" className="step-enter mt-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">
                  <Info className="mt-0.5 h-4 w-4 shrink-0" /> {error}
                </div>
              )}
            </>
          )}
        </div>

        {!done && (
          <div className="sticky bottom-0 flex items-center justify-between gap-3 border-t border-line bg-surface/95 px-5 py-3 backdrop-blur">
            <button type="button" onClick={step === 0 ? cerrar : atras} disabled={saving} className="inline-flex items-center gap-2 rounded-xl border border-line px-4 py-2 font-medium text-ink hover:bg-surface2 disabled:opacity-50">
              {step === 0 ? "Cancelar" : <><ArrowLeft className="h-4 w-4" /> Atrás</>}
            </button>
            {step < steps.length - 1 ? (
              <button type="button" onClick={siguiente} disabled={!esNuevo && cargando} className="inline-flex items-center gap-2 rounded-xl bg-brand px-5 py-2 font-semibold text-white shadow hover:bg-brand-hover disabled:opacity-50">
                Siguiente <ArrowRight className="h-4 w-4" />
              </button>
            ) : (
              <button type="button" onClick={guardar} disabled={saving} className="inline-flex items-center gap-2 rounded-xl bg-brand px-5 py-2 font-semibold text-white shadow hover:bg-brand-hover disabled:opacity-60">
                {saving ? "Guardando…" : <><Check className="h-4 w-4" /> Guardar</>}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
