import { useState, useEffect, useMemo, useRef } from "react";
import { Search } from "lucide-react";
import Swal from "sweetalert2";
import apiFetch from "../../lib/api";
import Ticket from "../../components/Ticket";
import Carrito, { FaltaStock } from "../../components/ventas/Carrito";
import SelectorProducto from "../../components/ventas/SelectorProducto";
import CobroModal, { DatosCobro } from "../../components/ventas/CobroModal";
import {
  Producto, Presentacion, LineaCarrito, presentacionGranel, empaques, precioValido,
  redondearCentavos, formatCantidad, sinAcentos, crearFormatoMoneda, abreviaturaUnidad,
} from "../../lib/ventas";

export default function Ventas() {
  const [productos, setProductos] = useState<Producto[]>([]);
  const [cargando, setCargando] = useState(true);
  const [empresa, setEmpresa] = useState<any>(null);
  const [user, setUser] = useState<any>(null);

  const [busqueda, setBusqueda] = useState("");
  const [categoria, setCategoria] = useState(""); // "" = todas
  const [marcado, setMarcado] = useState(0); // resultado que agrega Enter
  const [aviso, setAviso] = useState("");

  const [carrito, setCarrito] = useState<LineaCarrito[]>([]);
  const [ultima, setUltima] = useState<{ key: number; vez: number } | null>(null);
  const [elegido, setElegido] = useState<Producto | null>(null); // selector abierto
  const [cobrando, setCobrando] = useState(false);
  const [procesando, setProcesando] = useState(false);
  const [venta, setVenta] = useState<any>(null); // ticket abierto

  const buscadorRef = useRef<HTMLInputElement>(null);
  const fondoRef = useRef<HTMLDivElement>(null);
  const siguienteKey = useRef(1);
  const enviando = useRef(false); // evita registrar dos veces con doble Enter

  const modalAbierto = !!elegido || cobrando || !!venta;
  const money = useMemo(() => crearFormatoMoneda(empresa?.moneda), [empresa]);

  // Se enfoca después de que React cierre el modal y quite `inert` del fondo
  const enfocarBuscador = () => setTimeout(() => buscadorRef.current?.focus(), 0);

  const cargarProductos = async () => {
    const resp = await apiFetch<Producto[]>("/api/sales/productos");
    setCargando(false);
    if (resp.ok) setProductos(resp.data || []);
    else Swal.fire("No se pudieron cargar los productos", resp.error || "Vuelve a entrar a Ventas.", "error");
  };

  useEffect(() => {
    const stored = window.localStorage.getItem("jabemUser");
    if (stored) setUser(JSON.parse(stored));
    cargarProductos();
    apiFetch<any>("/api/config/configuracion").then((r) => r.ok && setEmpresa(r.data));
    enfocarBuscador();
  }, []);

  // Mientras hay un modal, Tab y el lector no deben llegar a lo que está detrás
  useEffect(() => {
    if (fondoRef.current) (fondoRef.current as any).inert = modalAbierto;
  }, [modalAbierto]);

  const categorias = useMemo(
    () => Array.from(new Set(productos.map((p) => p.categoria?.nombre).filter(Boolean) as string[])).sort(),
    [productos]
  );

  // Más vendidos primero. Al buscar se ignora la categoría para encontrar en todo el catálogo.
  const visibles = useMemo(() => {
    const termino = sinAcentos(busqueda.trim());
    return productos
      .filter((p) =>
        termino
          ? sinAcentos(`${p.nombre} ${p.categoria?.nombre || ""}`).includes(termino)
          : !categoria || p.categoria?.nombre === categoria
      )
      .sort((a, b) => (b.vendidos || 0) - (a.vendidos || 0) || a.nombre.localeCompare(b.nombre, "es"));
  }, [productos, busqueda, categoria]);

  // ===== Carrito =====
  const agregar = (producto: Producto, presentacion: Presentacion, cantidad: number) => {
    if (!precioValido(presentacion)) {
      Swal.fire("Precio inválido", `Corrige el precio de "${presentacion.nombre}" en la gestión de productos.`, "error");
      return;
    }
    const esGranel = presentacion.id === presentacionGranel(producto)?.id;
    const precio = Number(presentacion.precio_unitario);
    // Los empaques se suman en una línea; cada pesada o corte va por separado
    const previa = esGranel ? undefined : carrito.find((l) => l.presentacion.id === presentacion.id);
    const key = previa ? previa.key : siguienteKey.current++;
    const nuevaCantidad = (previa?.cantidad || 0) + cantidad;
    const linea: LineaCarrito = { key, producto, presentacion, esGranel, cantidad: nuevaCantidad, subtotal: redondearCentavos(precio * nuevaCantidad) };

    setCarrito(previa ? carrito.map((l) => (l.key === key ? linea : l)) : [...carrito, linea]);
    setUltima({ key, vez: Date.now() });
    setElegido(null);
    setBusqueda("");
    setMarcado(0);
    setAviso("");
    enfocarBuscador();
  };

  // Un solo empaque se agrega directo; a granel o con varias presentaciones se elige
  const tocarProducto = (producto: Producto) => {
    const lista = empaques(producto);
    if (!presentacionGranel(producto) && lista.length === 1) agregar(producto, lista[0], 1);
    else setElegido(producto);
  };

  // Código de barras: primero el de la presentación (agrega), luego el del producto
  const agregarPorCodigo = (codigo: string) => {
    for (const producto of productos) {
      const pr = producto.presentaciones.find((x) => x.codigo_barras === codigo);
      if (!pr) continue;
      if (pr.id === presentacionGranel(producto)?.id) setElegido(producto);
      else agregar(producto, pr, 1);
      setBusqueda("");
      return true;
    }
    const producto = productos.find((p) => p.codigo_barras === codigo);
    if (producto) {
      setBusqueda("");
      tocarProducto(producto);
      return true;
    }
    return false;
  };

  const noEncontrado = (texto: string) => {
    setElegido(null);
    setBusqueda("");
    setAviso(`No hay ningún producto con existencia para "${texto}".`);
    enfocarBuscador();
  };

  const enTeclaBuscador = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const paso = e.key === "ArrowDown" ? 1 : -1;
      setMarcado((m) => Math.min(Math.max(m + paso, 0), Math.max(visibles.length - 1, 0)));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const texto = e.currentTarget.value.trim();
      if (!texto || e.repeat || agregarPorCodigo(texto)) return;
      if (visibles[marcado]) tocarProducto(visibles[marcado]);
      else noEncontrado(texto);
    } else if (e.key === "Escape") {
      setBusqueda("");
      setAviso("");
    }
  };

  const cambiarCantidad = (key: number, cantidad: number) => {
    if (cantidad <= 0) return quitar(key);
    setCarrito((c) => c.map((l) => (l.key === key ? { ...l, cantidad, subtotal: redondearCentavos(Number(l.presentacion.precio_unitario) * cantidad) } : l)));
  };

  const quitar = (key: number) => {
    setCarrito((c) => c.filter((l) => l.key !== key));
    enfocarBuscador();
  };

  const vaciar = async () => {
    const r = await Swal.fire({
      title: "¿Vaciar la venta actual?",
      icon: "warning",
      showCancelButton: true,
      confirmButtonText: "Vaciar",
      cancelButtonText: "Seguir vendiendo",
      returnFocus: false,
    });
    if (r.isConfirmed) setCarrito([]);
    enfocarBuscador();
  };

  const subtotal = redondearCentavos(carrito.reduce((suma, l) => suma + l.subtotal, 0));

  // Existencia suficiente por producto (en unidad base), sumando todas sus líneas
  const faltantes = useMemo(() => {
    const demanda: Record<number, number> = {};
    for (const l of carrito) {
      const factor = l.esGranel ? 1 : Number(l.presentacion.factor_a_base) || 1;
      demanda[l.producto.id] = (demanda[l.producto.id] || 0) + l.cantidad * factor;
    }
    const resultado: Record<number, FaltaStock> = {};
    for (const [id, requerido] of Object.entries(demanda)) {
      const disponible = Number(productos.find((p) => p.id === Number(id))?.stock_actual || 0);
      if (requerido > disponible + 1e-6) resultado[Number(id)] = { disponible, requerido };
    }
    return resultado;
  }, [carrito, productos]);

  // ===== Cobro =====
  const abrirCobro = () => {
    if (carrito.length === 0 || modalAbierto) return;
    (document.activeElement as HTMLElement | null)?.blur(); // guarda una cantidad a medio teclear
    setCobrando(true);
  };

  const confirmarVenta = async (datos: DatosCobro) => {
    if (enviando.current) return;
    if (!user) {
      Swal.fire("Sin sesión", "Vuelve a iniciar sesión para cobrar.", "error");
      return;
    }
    enviando.current = true;
    setProcesando(true);
    const resp = await apiFetch<any>("/api/sales", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        usuario_id: user.id,
        ...datos,
        items: carrito.map((l) => ({ presentacion_id: l.presentacion.id, cantidad: l.cantidad })),
      }),
    });
    enviando.current = false;
    setProcesando(false);

    if (!resp.ok) {
      setCobrando(false);
      await Swal.fire({ title: "No se registró la venta", text: resp.error || "Intenta de nuevo.", icon: "error", returnFocus: false });
      enfocarBuscador();
      cargarProductos(); // la existencia pudo cambiar
      return;
    }
    setCobrando(false);
    setCarrito([]);
    setVenta(resp.data);
    cargarProductos();
  };

  const cerrarModal = () => {
    if (procesando) return;
    setElegido(null);
    setCobrando(false);
    setVenta(null);
    enfocarBuscador();
  };

  // ===== Atajos: F2 buscar, F9 cobrar, Escape cerrar =====
  useEffect(() => {
    const alPulsar = (e: KeyboardEvent) => {
      if (Swal.isVisible()) return;
      if (e.key === "Escape" && modalAbierto) {
        e.preventDefault();
        cerrarModal();
      } else if (e.key === "F2") {
        e.preventDefault();
        if (!modalAbierto) buscadorRef.current?.focus();
      } else if (e.key === "F9") {
        e.preventDefault();
        abrirCobro();
      } else if (!modalAbierto && e.key.length === 1 && e.key !== " " && !e.ctrlKey && !e.metaKey && !e.altKey) {
        // El lector o el teclado escriben aunque el foco esté en un botón
        const tag = (document.activeElement as HTMLElement | null)?.tagName;
        if (tag !== "INPUT" && tag !== "TEXTAREA" && tag !== "SELECT") buscadorRef.current?.focus();
      }
    };
    window.addEventListener("keydown", alPulsar);
    return () => window.removeEventListener("keydown", alPulsar);
  });

  const chip = (activa: boolean) =>
    `shrink-0 rounded-full border px-4 py-1.5 text-sm font-semibold capitalize ${activa ? "border-brand bg-brand text-white" : "border-line bg-surface text-ink hover:bg-surface2"}`;

  return (
    <>
      <div ref={fondoRef} className="grid min-h-0 flex-1 gap-3 md:grid-cols-[minmax(0,1fr)_20rem] md:grid-rows-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_24rem]">
        <section aria-label="Productos" className="flex min-h-0 flex-col gap-2">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-muted" />
            <input
              ref={buscadorRef}
              type="text"
              autoComplete="off"
              aria-label="Buscar producto"
              placeholder="Escribe un nombre o escanea el código"
              value={busqueda}
              onChange={(e) => { setBusqueda(e.target.value); setMarcado(0); setAviso(""); }}
              onKeyDown={enTeclaBuscador}
              className="w-full rounded-xl border-2 border-line py-3 pl-11 pr-14 text-lg focus:border-brand"
            />
            <kbd className="absolute right-3 top-1/2 -translate-y-1/2 rounded border border-line px-1.5 text-xs font-semibold text-muted">F2</kbd>
          </div>

          {aviso && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">{aviso}</p>}

          {categorias.length > 1 && !busqueda.trim() && (
            <div className="flex shrink-0 gap-2 overflow-x-auto p-0.5">
              <button type="button" className={chip(!categoria)} onClick={() => { setCategoria(""); enfocarBuscador(); }}>Todo</button>
              {categorias.map((c) => (
                <button key={c} type="button" className={chip(categoria === c)} onClick={() => { setCategoria(c); enfocarBuscador(); }}>{c}</button>
              ))}
            </div>
          )}

          <div className="min-h-0 flex-1 overflow-y-auto">
            {visibles.length === 0 ? (
              <p className="py-10 text-center text-muted">
                {cargando ? "Cargando productos..." : busqueda.trim() ? "Ningún producto coincide. Revisa el nombre o la existencia." : "No hay productos con existencia. Regístralos o ajusta el inventario."}
              </p>
            ) : (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-2 p-0.5">
                {visibles.map((p, i) => {
                  const granel = presentacionGranel(p);
                  const principal = granel || p.presentaciones[0];
                  const varias = !granel && p.presentaciones.length > 1;
                  const enter = !!busqueda.trim() && i === marcado;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => tocarProducto(p)}
                      ref={enter ? (el) => el?.scrollIntoView({ block: "nearest" }) : undefined}
                      className={`flex min-h-[7rem] flex-col justify-between rounded-xl border-2 bg-surface p-3 text-left hover:border-brand ${enter ? "border-brand bg-surface2" : "border-line"}`}
                    >
                      <span className="line-clamp-2 font-semibold leading-tight text-ink">{p.nombre}</span>
                      <span className="mt-2 block">
                        {principal ? (
                          <span className="block text-xl font-bold tabular-nums text-brand-text">
                            {money(Number(principal.precio_unitario))}
                            {granel && <span className="text-sm font-semibold"> /{abreviaturaUnidad(p.unidad_base)}</span>}
                          </span>
                        ) : (
                          <span className="block text-sm text-red-600">Sin presentación</span>
                        )}
                        <span className="block text-xs text-muted">
                          {varias ? `${p.presentaciones.length} presentaciones, ` : ""}quedan {formatCantidad(Number(p.stock_actual))}{granel ? ` ${abreviaturaUnidad(p.unidad_base)}` : ""}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        <Carrito
          lineas={carrito}
          ultima={ultima}
          faltantes={faltantes}
          total={subtotal}
          money={money}
          onCambiar={cambiarCantidad}
          onQuitar={quitar}
          onVaciar={vaciar}
          onCobrar={abrirCobro}
        />
      </div>

      {elegido && (
        <SelectorProducto
          producto={elegido}
          money={money}
          onAgregar={(presentacion, cantidad) => agregar(elegido, presentacion, cantidad)}
          onCodigo={(codigo) => { setElegido(null); if (!agregarPorCodigo(codigo)) noEncontrado(codigo); }}
          onClose={cerrarModal}
        />
      )}

      {cobrando && (
        <CobroModal subtotal={subtotal} money={money} procesando={procesando} onConfirmar={confirmarVenta} onClose={cerrarModal} />
      )}

      {venta && <Ticket sale={venta} onClose={cerrarModal} empresa={empresa} />}
    </>
  );
}
