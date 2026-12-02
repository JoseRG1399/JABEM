import path from "path";
import fs from "fs";
import { app, BrowserWindow, ipcMain } from "electron";
import serve from "electron-serve";
import { createWindow } from "./helpers";
import { iniciarRespaldos, respaldoAutomatico } from "./respaldos";
import { iniciarLicencias, motivoSinVentas } from "./licencias";
// Use type-only imports to avoid bundling at build time
import type { PrismaClient as PrismaClientType } from "@prisma/client";
import bcrypt from "bcryptjs";
import { aplicarMigracionesPendientes } from "./helpers/migrations";
// Lógica de negocio compartida con la Next API de desarrollo (carpeta /shared, una sola fuente)
import { crearVenta } from "../shared/ventas-crear";
import { cancelarVenta } from "../shared/ventas-cancelar";
import { listarProductosVenta } from "../shared/ventas-productos";
import { ajustarStock } from "../shared/inventario";
import { crearUsuario, actualizarUsuario, eliminarUsuario } from "../shared/usuarios";
import { agruparVentas } from "../shared/reportes";
import { autenticar, cambiarPassword } from "../shared/auth";
import { cajaAbrirTurno, cajaCerrarTurno, cajaHistorial, cajaRegistrarRetiro, cajaTurnoActual } from "../shared/caja";

const isProd = process.env.NODE_ENV === "production";

// Todas las ventanas (la principal y las de impresión) se abren maximizadas
app.on("browser-window-created", (_event, ventana) => ventana.maximize());

// ===== SESIONES (autorización en el proceso main) =====
// La sesión vive aquí, ligada a la ventana (webContents.id) que hizo login. El renderer solo guarda
// datos de presentación en localStorage: el rol y el usuario que cuentan son los de esta tabla,
// que además se revalidan contra la DB en cada llamada (usuario desactivado o con rol cambiado).
// debeCambiar: el usuario aún usa una clave temporal; mientras sea true solo puede cambiarla.
type SesionUsuario = { id: number; debeCambiar: boolean };
const sesiones = new Map<number, SesionUsuario>();

// Rutas accesibles sin sesión (la pantalla de login muestra los datos de la tienda)
const RUTAS_PUBLICAS = new Set(["/api/auth/store"]);

// Rutas permitidas a cualquier usuario autenticado (vendedor o admin). Las reglas más finas
// (p. ej. cancelar ventas ajenas, historial de cortes) las aplica cada handler con el usuario de la sesión.
const RUTAS_AUTENTICADOS: Array<[string, string]> = [
  ["GET", "/api/config/configuracion"],
  ["GET", "/api/productregister/categorias-listar"],
  ["GET", "/api/sales/productos"],
  ["POST", "/api/auth/cambiar-password"],
  ["POST", "/api/sales"],
  ["GET", "/api/sales/historial"],
  ["POST", "/api/sales/cancelar"],
  ["GET", "/api/caja/turno"],
  ["POST", "/api/caja/abrir"],
  ["POST", "/api/caja/retiro"],
  ["POST", "/api/caja/cerrar"],
  ["GET", "/api/caja/historial"],
];

// Devuelve un mensaje de error si el usuario no puede usar la ruta; null si puede.
// Todo lo que no esté en las listas anteriores es solo para administradores (denegar por defecto).
function autorizarRuta(rol: string, method: string, pathSinQuery: string): string | null {
  if (rol === "admin") return null;
  const permitida = RUTAS_AUTENTICADOS.some(([m, p]) => m === method && p === pathSinQuery);
  return permitida ? null : "No tienes permisos para realizar esta acción";
}

// Forward main-process console output to renderer windows for easier debugging
// The renderer can subscribe via: window.ipc.on('main-log', (payload) => console.log('main-log', payload))
(() => {
  try {
    const origConsole = {
      log: console.log.bind(console),
      error: console.error.bind(console),
      warn: console.warn.bind(console),
      debug: (console as any).debug ? (console as any).debug.bind(console) : console.log.bind(console),
      info: (console as any).info ? (console as any).info.bind(console) : console.log.bind(console),
    };

    const safeSerialize = (v: any) => {
      try {
        if (typeof v === 'bigint') return v.toString();
        if (v instanceof Error) return { message: v.message, stack: v.stack };
        // Prisma Decimal and other objects often break structured clone; try toJSON / toString
        if (v && typeof v === 'object') {
          if (typeof (v as any).toJSON === 'function') return (v as any).toJSON();
          if (typeof (v as any).toString === 'function' && !(v instanceof Array)) {
            // Avoid calling toString on arrays of objects
            const s = (v as any).toString();
            // If toString returns [object Object], fallback to JSON stringify
            if (s && !/^\[object/.test(s)) return s;
          }
        }
        return JSON.parse(JSON.stringify(v, (_k, val) => {
          if (typeof val === 'bigint') return val.toString();
          if (val && typeof (val as any).toJSON === 'function') return (val as any).toJSON();
          return val;
        }));
      } catch (e) {
        try { return String(v); } catch (e2) { return '[unserializable]'; }
      }
    };

    ['log','error','warn','debug','info'].forEach((level) => {
      (console as any)[level] = (...args: any[]) => {
        try { (origConsole as any)[level](...args); } catch (e) { /* ignore */ }
        try {
          const payload = args.map(a => safeSerialize(a));
          const windows = BrowserWindow.getAllWindows();
          for (const w of windows) {
            if (w && w.webContents && !w.isDestroyed()) {
              try { w.webContents.send('main-log', { level, args: payload }); } catch (e) { /* ignore send errors */ }
            }
          }
        } catch (e) {
          /* ignore forwarding errors */
        }
      };
    });
  } catch (e) {
    // If anything fails here, don't block startup
    console.warn('Could not install main->renderer console forwarder', e);
  }
})();

// En producción, sirve la carpeta "app"
if (isProd) {
  serve({ directory: "app" });

// Router IPC para reemplazar Next API en producción
ipcMain.handle(
  "api:call",
  async (
    event,
    req: { path: string; method: string; body?: any; headers?: Record<string, string> }
  ) => {
    try {
      // Solo la propia app (app://) puede invocar el router de API
      const origen = (event as any).senderFrame?.url || "";
      if (!origen.startsWith("app://")) {
        return { ok: false, error: "Origen no autorizado" };
      }
      // Wait for DB bootstrap (migrations + seeder) to complete in startup
      try {
        if (typeof (global as any).__dbReadyPromise === 'object' && (global as any).__dbReadyPromise) {
          await (global as any).__dbReadyPromise;
        }
      } catch (e) {
        // ignore waiting errors and continue to try to use Prisma; we'll return helpful errors below if DB missing
      }
      let prisma: any = null;
      try {
        prisma = getPrisma();
      } catch (e) {
        console.error('getPrisma() failed inside api:call handler:', e);
        return { ok: false, error: 'DB not initialized: ' + ((e && (e as any).message) || String(e)) };
      }
      let rawPath = (req.path || "").toString();
      const reqPath = rawPath.toLowerCase();
      const method = (req.method || "GET").toUpperCase();
      let body = req.body || {};

      // --- Autenticación y autorización ---
      const pathSinQuery = reqPath.split("?")[0].replace(/\/+$/, "");
      let sesion: SesionUsuario | undefined;
      if (!RUTAS_PUBLICAS.has(pathSinQuery)) {
        sesion = sesiones.get(event.sender.id);
        if (!sesion) return { ok: false, code: "NO_AUTH", error: "Sesión no iniciada o expirada. Inicia sesión de nuevo." };
        // Revalida contra la DB: si el usuario fue desactivado o cambió de rol, aplica de inmediato
        const actual = await prisma.usuarios.findUnique({ where: { id: sesion.id }, select: { id: true, rol: true, activo: true } });
        if (!actual || !actual.activo) {
          sesiones.delete(event.sender.id);
          return { ok: false, code: "NO_AUTH", error: "Tu usuario ya no está activo. Inicia sesión de nuevo." };
        }
        // Con clave temporal solo se puede cambiar la contraseña
        if (sesion.debeCambiar && pathSinQuery !== "/api/auth/cambiar-password") {
          return { ok: false, code: "MUST_CHANGE_PASSWORD", error: "Debes cambiar tu contraseña antes de continuar." };
        }
        const denegado = autorizarRuta(actual.rol, method, pathSinQuery);
        if (denegado) return { ok: false, code: "FORBIDDEN", error: denegado };
        // La identidad sale de la sesión, nunca de lo que mande el renderer
        if (body && typeof body === "object" && !Array.isArray(body)) {
          body = { ...body, usuario_id: actual.id };
        }
        // Rutas que leen usuario_id desde la query (historial de cortes)
        if (rawPath.includes("?")) {
          const u = new URL(`http://x${rawPath}`);
          if (u.searchParams.has("usuario_id")) {
            u.searchParams.set("usuario_id", String(actual.id));
            rawPath = u.pathname + u.search;
          }
        }
      }

      // Helper: serialize Prisma results to plain JSON so they can be sent via IPC
      const serialize = (v: any) => {
        try {
          return JSON.parse(JSON.stringify(v, (k, val) => {
            // Handle Prisma Decimal instances (if PrismaLib is available)
            try {
              if (val && typeof val === 'object') {
                if (typeof val.toJSON === 'function') return val.toJSON();
                // Fallback: Decimal-like objects have toFixed or toString
                if (typeof (val as any).toFixed === 'function') return (val as any).toString();
              }
            } catch (e) {
              // ignore
            }
            if (typeof val === 'bigint') return val.toString();
            return val;
          }));
        } catch (e) {
          try {
            return JSON.parse(JSON.stringify(v));
          } catch (e2) {
            return v;
          }
        }
      };

      const ok = (data: any) => ({ ok: true, data: data !== null && typeof data === 'object' ? serialize(data) : data });

      // Lightweight diagnostic logging for missing routes in production.
      // Will print path and method for incoming API calls (useful while testing packaged app).
      try {
        console.debug(`api:call incoming -> ${method} ${rawPath}`);
      } catch (e) {
        /* ignore logging errors */
      }

      // AUTH - cambio de contraseña del propio usuario (la identidad sale de la sesión) ---
      if (reqPath === "/api/auth/cambiar-password" && method === "POST" && sesion) {
        const r = await cambiarPassword(prisma, (pw, h) => bcrypt.compare(pw, h), (pw) => bcrypt.hash(pw, 10), { ...body, id: sesion.id });
        if (r.ok) sesion.debeCambiar = false;
        return r.ok ? ok(r.data) : { ok: false, error: r.error };
      }

      // USUARIOS -------------------------------------------------------------
      if (reqPath === "/api/usuarios/listar" && method === "GET") {
        const usuarios = await prisma.usuarios.findMany({
          select: { id: true, nombre: true, usuario: true, rol: true, activo: true },
        });
  return ok(usuarios);
      }

      // AUTH - store (company info) --------------------------------------
      if (reqPath === "/api/auth/store" && method === "GET") {
        try {
          const config = await prisma.configuracion.findFirst();
          if (!config) return { ok: false, error: 'No se encontró la configuración de la tienda' };
          const payload = {
            nombre_empresa: config.nombre_empresa,
            logo: config.logo,
            direccion: config.direccion,
            telefono: config.telefono,
            rfc: config.rfc,
            moneda: config.moneda,
          };
          return ok(payload);
        } catch (err) {
          console.error('Error fetching auth store:', err);
          return { ok: false, error: 'Error interno' };
        }
      }

      if (reqPath === "/api/usuarios/crear" && method === "POST") {
        const r = await crearUsuario(prisma, (pw) => bcrypt.hash(pw, 10), body);
        return r.ok ? ok(r.data) : { ok: false, error: r.error };
      }

      if (reqPath === "/api/usuarios/actualizar" && method === "PUT") {
        const r = await actualizarUsuario(prisma, body);
        return r.ok ? ok(r.data) : { ok: false, error: r.error };
      }

      if (reqPath === "/api/usuarios/eliminar" && method === "DELETE") {
        const r = await eliminarUsuario(prisma, body);
        return r.ok ? ok(r.data) : { ok: false, error: r.error };
      }

      // PRODUCT REGISTER ----------------------------------------------------
      if (reqPath === "/api/productregister/categorias-listar" && method === "GET") {
        const categorias = await prisma.categorias.findMany({ orderBy: { nombre: "asc" } });
  return ok(categorias);
      }

      if (reqPath === "/api/productregister/productos-listar" && method === "GET") {
        const productos = await prisma.productos.findMany({
          orderBy: { id: "desc" },
        });
  return ok(productos);
      }

      if (reqPath === "/api/productregister/productos-alta" && method === "POST") {
        const {
          nombre,
          descripcion,
          categoria_id,
          unidad_base,
          stock_actual,
          stock_minimo,
          codigo_barras,
        } = body || {};
        if (!nombre || !descripcion || !categoria_id || !unidad_base) {
          return { ok: false, error: "Campos requeridos faltantes" };
        }
        // Allow precio_compra to be passed from the renderer
        const precio_compra_raw = (body && (body.precio_compra ?? body.precioCompra)) ?? 0;
        const precio_compra_value = Number(precio_compra_raw) || 0;
        const prod = await prisma.productos.create({
          data: {
            nombre,
            descripcion,
            categoria_id: Number(categoria_id),
            unidad_base,
            stock_actual: PrismaLib && PrismaLib.Decimal ? new PrismaLib.Decimal(stock_actual || 0) : Number(stock_actual || 0),
            stock_minimo: PrismaLib && PrismaLib.Decimal ? new PrismaLib.Decimal(stock_minimo || 0) : Number(stock_minimo || 0),
            // precio_compra stored as Decimal in DB
            precio_compra: PrismaLib && PrismaLib.Decimal ? new PrismaLib.Decimal(precio_compra_value) : precio_compra_value,
            codigo_barras: codigo_barras || null,
          },
        });
  return ok({ id: prod.id });
      }

      if (reqPath === "/api/productregister/productos-editar" && method === "PUT") {
        const {
          id,
          nombre,
          descripcion,
          categoria_id,
          unidad_base,
          stock_actual,
          stock_minimo,
          codigo_barras,
        } = body || {};
        if (!id) return { ok: false, error: 'ID requerido' };
        try {
          const data: any = {};
          if (nombre !== undefined) data.nombre = nombre;
          if (descripcion !== undefined) data.descripcion = descripcion;
          if (categoria_id !== undefined) data.categoria_id = Number(categoria_id);
          if (unidad_base !== undefined) data.unidad_base = unidad_base;
          if (stock_actual !== undefined) data.stock_actual = PrismaLib && PrismaLib.Decimal ? new PrismaLib.Decimal(stock_actual || 0) : Number(stock_actual || 0);
          if (stock_minimo !== undefined) data.stock_minimo = PrismaLib && PrismaLib.Decimal ? new PrismaLib.Decimal(stock_minimo || 0) : Number(stock_minimo || 0);
          if (codigo_barras !== undefined) data.codigo_barras = codigo_barras || null;
          if ((body && (body.precio_compra ?? body.precioCompra)) !== undefined) {
            const precioVal = Number((body.precio_compra ?? body.precioCompra) || 0);
            data.precio_compra = PrismaLib && PrismaLib.Decimal ? new PrismaLib.Decimal(precioVal) : precioVal;
          }
          const updated = await prisma.productos.update({ where: { id: Number(id) }, data });
          return ok({ id: updated.id });
        } catch (e: any) {
          console.error('Error updating product (api:call):', e);
          return { ok: false, error: e?.message || 'Error actualizando producto' };
        }
      }

      if (reqPath === "/api/productregister/productos-eliminar" && method === "DELETE") {
        const { id } = body || {};
        if (!id) return { ok: false, error: "ID requerido" };
        try {
          await prisma.productos.delete({ where: { id: Number(id) } });
        } catch (e: any) {
          if (e && e.code === "P2003") {
            return { ok: false, error: "El producto tiene ventas, movimientos o presentaciones asociados y no puede eliminarse." };
          }
          throw e;
        }
  return ok({ id });
      }

      // INVENTARIO - productos list (para inventario) ---------------------
      if (reqPath === "/api/inventario/productos-listar" && method === "GET") {
        try {
          const productos = await prisma.productos.findMany({
            include: { categoria: true, presentaciones: true },
            orderBy: { nombre: 'asc' }
          });

          const mapped = (productos || []).map((p: any) => ({
            ...p,
            stock_actual: p.stock_actual ? String(p.stock_actual) : '0',
            stock_minimo: p.stock_minimo ? String(p.stock_minimo) : '0',
            presentaciones: (p.presentaciones || []).map((pr: any) => ({
              ...pr,
              factor_a_base: pr.factor_a_base ? String(pr.factor_a_base) : '0',
              precio_unitario: pr.precio_unitario ? String(pr.precio_unitario) : '0'
            }))
          }));

          return ok(mapped);
        } catch (err) {
          console.error('Error listar productos inventario IPC:', err);
          return { ok: false, error: 'Error al listar productos' };
        }
      }

      // INVENTARIO - KPIs del inventario ----------------------------------
      if (reqPath === "/api/inventario/kpis" && method === "GET") {
        try {
          const productos = await prisma.productos.findMany({
            select: {
              id: true,
              nombre: true,
              stock_actual: true,
              stock_minimo: true,
              precio_compra: true
            }
          });

          let valorTotalInventario = 0;
          let productosCriticos = 0;
          let productosSinStock = 0;
          let productosConStock = 0;

          productos.forEach(producto => {
            const stock = Number(producto.stock_actual || 0);
            const stockMinimo = Number(producto.stock_minimo || 0);
            const precioCompra = Number(producto.precio_compra || 0);
            
            // Valor total del inventario
            valorTotalInventario += stock * precioCompra;
            
            // Productos críticos (stock <= stock mínimo)
            if (stock <= stockMinimo && stockMinimo > 0) {
              productosCriticos++;
            }
            
            // Productos sin stock
            if (stock <= 0) {
              productosSinStock++;
            } else {
              productosConStock++;
            }
          });

          const totalProductos = productos.length;
          const valorPromedioPorProducto = totalProductos > 0 ? (valorTotalInventario / totalProductos) : 0;
          const porcentajeCriticos = totalProductos > 0 ? ((productosCriticos / totalProductos) * 100) : 0;
          const porcentajeSinStock = totalProductos > 0 ? ((productosSinStock / totalProductos) * 100) : 0;

          const kpis = {
            valorTotalInventario: Number(valorTotalInventario.toFixed(2)),
            totalProductos,
            productosCriticos,
            productosSinStock,
            productosConStock,
            valorPromedioPorProducto: Number(valorPromedioPorProducto.toFixed(2)),
            porcentajeCriticos: Number(porcentajeCriticos.toFixed(1)),
            porcentajeSinStock: Number(porcentajeSinStock.toFixed(1)),
            productosTopValor: productos
              .map(p => ({
                nombre: p.nombre,
                valorInventario: Number(p.stock_actual || 0) * Number(p.precio_compra || 0)
              }))
              .sort((a, b) => b.valorInventario - a.valorInventario)
              .slice(0, 5)
          };

          return ok(kpis);
        } catch (err) {
          console.error('Error obtener KPIs inventario:', err);
          return { ok: false, error: 'Error al obtener KPIs del inventario' };
        }
      }

      // INVENTARIO - movimientos listar ----------------------------------
      if (reqPath.startsWith("/api/inventario/movimientos-listar") && method === "GET") {
        try {
          const url = new URL(`http://x${rawPath}`);
          const productoId = url.searchParams.get('producto_id');
          const where: any = {};
          if (productoId) where.producto_id = Number(productoId);

          const movimientos = await prisma.inventario_movimientos.findMany({
            where,
            orderBy: { fecha: 'desc' },
            include: { presentacion: true, producto: true }
          });

          return ok(movimientos);
        } catch (err) {
          console.error('Error listar movimientos IPC:', err);
          return { ok: false, error: 'Error al listar movimientos' };
        }
      }

      // INVENTARIO - ajustar stock (lógica compartida: shared/inventario.ts) -------
      if (reqPath === "/api/inventario/ajustar-stock" && method === "POST") {
        try {
          const r = await ajustarStock(prisma, body);
          return r.ok ? ok(r.data) : { ok: false, error: r.error };
        } catch (err) {
          console.error('Error ajustar stock IPC:', err);
          return { ok: false, error: 'Error al ajustar stock' };
        }
      }

      // SALES - productos (lista para ventas) -------------------------------
      if (reqPath === "/api/sales/productos" && method === "GET") {
        try {
          return ok(await listarProductosVenta(prisma));
        } catch (err) {
          // Enhanced diagnostics: log DB path, basic connectivity probe and full stack
          try { console.error('Error fetching sales productos:', err); } catch (e) { /* ignore */ }
          try { console.error('DB path (main):', dbPath); } catch (e) { /* ignore */ }

          // Try a lightweight probe to see if the DB is reachable
          try {
            const probe = await prisma.$queryRaw`SELECT 1 as ok`;
            console.debug('DB probe result:', probe);
          } catch (probeErr) {
            console.error('DB probe failed:', probeErr);
          }

          const message = (err && (err as any).message) ? (err as any).message : 'Error al obtener productos para ventas';
          const stack = (err && (err as any).stack) ? (err as any).stack : undefined;
          if (stack) console.error('Stack:', stack);
          return { ok: false, error: message };
        }
      }

      // SALES - crear venta (lógica compartida: shared/ventas-crear.ts) ---------
      if (reqPath === "/api/sales" && method === "POST") {
        try {
          // Sin licencia y con la prueba vencida no se registran ventas; lo demás sigue disponible
          const sinLicencia = motivoSinVentas();
          if (sinLicencia) return { ok: false, error: sinLicencia };
          const r = await crearVenta(prisma, body);
          return r.ok ? ok(r.data) : { ok: false, error: r.error, ...(r.details ? { details: r.details } : {}) };
        } catch (err) {
          console.error('Error creating sale IPC:', err);
          return { ok: false, error: 'Error al crear la venta' };
        }
      }

      // SALES - historial de ventas -------------------------------------
      if (reqPath.startsWith("/api/sales/historial") && method === "GET") {
        try {
          const url = new URL(`http://x${rawPath}`);
          const hoy = new Date();
          const hoyStr = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}-${String(hoy.getDate()).padStart(2, '0')}`;
          const start = url.searchParams.get('start') || hoyStr;
          const end = url.searchParams.get('end') || start;
          const parseLocal = (x: string) => { const [y, m, d] = x.split('-').map(Number); return new Date(y, m - 1, d, 0, 0, 0, 0); };
          const sDate = parseLocal(start);
          const eDate = parseLocal(end);
          if (isNaN(sDate.getTime()) || isNaN(eDate.getTime())) return { ok: false, error: 'Fechas inválidas (YYYY-MM-DD)' };
          if (eDate < sDate) return { ok: false, error: 'La fecha fin no puede ser anterior a la de inicio' };
          const endExclusive = new Date(eDate.getFullYear(), eDate.getMonth(), eDate.getDate() + 1, 0, 0, 0, 0);

          const where: any = { fecha: { gte: sDate, lt: endExclusive } };
          const estado = url.searchParams.get('estado') || 'todas';
          if (estado === 'completada' || estado === 'cancelada') where.estado = estado;

          const ventas = await prisma.ventas.findMany({
            where,
            orderBy: { fecha: 'desc' },
            take: 500,
            include: {
              usuario: { select: { id: true, nombre: true, usuario: true } },
              detalle: { include: { producto: true, presentacion: true } },
            },
          });
          const ids = Array.from(new Set(ventas.map((v: any) => v.cancelada_por).filter((x: any) => !!x)));
          const us = ids.length ? await prisma.usuarios.findMany({ where: { id: { in: ids } }, select: { id: true, nombre: true } }) : [];
          const nombres: Record<number, string> = {};
          us.forEach((u: any) => (nombres[u.id] = u.nombre));
          return ok(ventas.map((v: any) => ({ ...v, cancelada_por_nombre: v.cancelada_por ? nombres[v.cancelada_por] || null : null })));
        } catch (err) {
          console.error('Error historial ventas IPC:', err);
          return { ok: false, error: 'Error al obtener el historial de ventas' };
        }
      }

      // SALES - cancelar venta (total) ----------------------------------
      if (reqPath === "/api/sales/cancelar" && method === "POST") {
        try {
          const r = await cancelarVenta(prisma, body);
          return r.ok ? ok(r.data) : { ok: false, error: r.error };
        } catch (err) {
          console.error('Error cancelando venta IPC:', err);
          return { ok: false, error: 'No se pudo cancelar la venta' };
        }
      }

      // CAJA - turnos, retiros y corte ----------------------------------
      if (reqPath === "/api/caja/turno" && method === "GET") {
        try { const r = await cajaTurnoActual(prisma); return r.ok ? ok(r.data) : { ok: false, error: r.error }; }
        catch (err) { console.error('caja turno:', err); return { ok: false, error: 'Error en la caja' }; }
      }
      if (reqPath === "/api/caja/abrir" && method === "POST") {
        try { const r = await cajaAbrirTurno(prisma, body); return r.ok ? ok(r.data) : { ok: false, error: r.error }; }
        catch (err) { console.error('caja abrir:', err); return { ok: false, error: 'No se pudo abrir el turno' }; }
      }
      if (reqPath === "/api/caja/retiro" && method === "POST") {
        try { const r = await cajaRegistrarRetiro(prisma, body); return r.ok ? ok(r.data) : { ok: false, error: r.error }; }
        catch (err) { console.error('caja retiro:', err); return { ok: false, error: 'No se pudo registrar el retiro' }; }
      }
      if (reqPath === "/api/caja/cerrar" && method === "POST") {
        try { const r = await cajaCerrarTurno(prisma, body); return r.ok ? ok(r.data) : { ok: false, error: r.error }; }
        catch (err) { console.error('caja cerrar:', err); return { ok: false, error: 'No se pudo cerrar el turno' }; }
      }
      if (reqPath.startsWith("/api/caja/historial") && method === "GET") {
        try {
          const url = new URL(`http://x${rawPath}`);
          const r = await cajaHistorial(prisma, { usuario_id: url.searchParams.get('usuario_id'), start: url.searchParams.get('start'), end: url.searchParams.get('end') });
          return r.ok ? ok(r.data) : { ok: false, error: r.error };
        } catch (err) { console.error('caja historial:', err); return { ok: false, error: 'Error al obtener el historial de cortes' }; }
      }

      // ALTA PRODUCTOS (helpers) -------------------------------------------
      // Producto + presentaciones (+ inventario inicial) en una sola transacción (asistente de alta)
      if (reqPath === "/api/productregister/producto-completo" && method === "POST") {
        const UNIDADES = ["kg", "bulto", "pieza"];
        const producto = (body && body.producto) || {};
        const presentaciones = (body && body.presentaciones) || [];
        const nombre = String(producto.nombre ?? "").trim();
        const descripcion = String(producto.descripcion ?? "").trim();
        const categoria_id = Number(producto.categoria_id);
        const unidad_base = String(producto.unidad_base ?? "");
        const stock_actual = Number(producto.stock_actual ?? 0);
        const stock_minimo = Number(producto.stock_minimo ?? 0);
        const precio_compra = Number(producto.precio_compra ?? 0);
        const codigo_barras = producto.codigo_barras ? String(producto.codigo_barras).trim() : null;

        if (!nombre) return { ok: false, error: "El nombre del producto es obligatorio" };
        if (!categoria_id) return { ok: false, error: "Selecciona una categoría" };
        if (!UNIDADES.includes(unidad_base)) return { ok: false, error: "Unidad base inválida" };
        if (!Number.isFinite(stock_actual) || stock_actual < 0) return { ok: false, error: "El stock inicial no puede ser negativo" };
        if (!Number.isFinite(stock_minimo) || stock_minimo < 0) return { ok: false, error: "El stock mínimo no puede ser negativo" };
        if (!Number.isFinite(precio_compra) || precio_compra < 0) return { ok: false, error: "El costo de compra no puede ser negativo" };
        if (!Array.isArray(presentaciones) || presentaciones.length === 0) return { ok: false, error: "Agrega al menos una presentación de venta" };

        const pres: any[] = [];
        for (let i = 0; i < presentaciones.length; i++) {
          const p = presentaciones[i] || {};
          const n = `Presentación ${i + 1}`;
          const pn = String(p.nombre ?? "").trim();
          const unidad = String(p.unidad ?? "");
          const factor = Number(p.factor_a_base);
          const precio = Number(p.precio_unitario);
          if (!pn) return { ok: false, error: `${n}: escribe un nombre` };
          if (!UNIDADES.includes(unidad)) return { ok: false, error: `${n}: unidad inválida` };
          if (!(factor > 0)) return { ok: false, error: `${n}: "equivale a" debe ser mayor que 0` };
          if (!(precio >= 0)) return { ok: false, error: `${n}: el precio no puede ser negativo` };
          pres.push({ nombre: pn, unidad, factor_a_base: factor, precio_unitario: precio, codigo_barras: p.codigo_barras ? String(p.codigo_barras).trim() : null, es_default: Boolean(p.es_default), activo: true });
        }
        const idxDefault = Math.max(0, pres.findIndex((p) => p.es_default));
        pres.forEach((p, i) => (p.es_default = i === idxDefault));

        const codigos = [codigo_barras, ...pres.map((p) => p.codigo_barras)].filter(Boolean) as string[];
        if (new Set(codigos).size !== codigos.length) return { ok: false, error: "Hay códigos de barras repetidos en el formulario" };

        try {
          const creado = await prisma.$transaction(async (tx: any) => {
            const prod = await tx.productos.create({
              data: { nombre, descripcion, categoria_id, unidad_base, stock_actual, stock_minimo, precio_compra, codigo_barras },
            });
            await tx.presentaciones_producto.createMany({ data: pres.map((p) => ({ ...p, producto_id: prod.id })) });
            if (stock_actual > 0) {
              await tx.inventario_movimientos.create({
                data: { producto_id: prod.id, tipo_movimiento: "entrada", cantidad_base: stock_actual, fecha: new Date(), comentario: "Inventario inicial" },
              });
            }
            return prod;
          });
          return ok({ id: creado.id, presentaciones: pres.length });
        } catch (e: any) {
          console.error("producto-completo error:", e);
          if (e && e.code === "P2002") return { ok: false, error: "Un código de barras ya existe en otro producto o presentación" };
          return { ok: false, error: "No se pudo guardar el producto" };
        }
      }

      if (reqPath === "/api/alta-productos/categorias-alta" && method === "POST") {
        const { nombre, descripcion } = body || {};
        if (!nombre || !String(nombre).trim()) return { ok: false, error: "Nombre requerido" };
        const existente = await prisma.categorias.findFirst({ where: { nombre: String(nombre).trim() } });
        if (existente) return { ok: false, error: "Ya existe una categoría con ese nombre" };
        const cat = await prisma.categorias.create({ data: { nombre: String(nombre).trim(), descripcion: descripcion || "" } });
  return ok({ id: cat.id, nombre: cat.nombre });
      }

      if (reqPath.startsWith("/api/alta-productos/productos-detalle") && method === "GET") {
        // Espera query ?id=...
        const url = new URL(`http://x${reqPath}`); // prefijo dummy para parsear
        const idStr = url.searchParams.get("id");
        const id = Number(idStr || 0);
        if (!id) return { ok: false, error: "ID inválido" };
        const prod = await prisma.productos.findUnique({
          where: { id },
          include: { presentaciones: true, categoria: true },
        });
  return ok(prod);
      }

      if (reqPath === "/api/alta-productos/presentaciones" && method === "POST") {
        const payload = Array.isArray(body) ? body : body && typeof body === "object" && Object.keys(body).length ? [body] : [];
        if (!payload.length) return { ok: false, error: "Datos inválidos" };

        const normalizados: any[] = [];
        for (let i = 0; i < payload.length; i++) {
          const p: any = payload[i] || {};
          const producto_id = Number(p.producto_id);
          const nombre = String(p.nombre ?? "").trim();
          const unidad = String(p.unidad ?? "").trim();
          const factor = Number(p.factor_a_base);
          const precio = Number(p.precio_unitario);
          if (!producto_id) return { ok: false, error: `[#${i + 1}] producto_id es obligatorio` };
          if (!nombre) return { ok: false, error: `[#${i + 1}] nombre es obligatorio` };
          if (!["kg", "bulto", "pieza"].includes(unidad)) return { ok: false, error: `[#${i + 1}] unidad inválida` };
          if (!(factor > 0)) return { ok: false, error: `[#${i + 1}] factor_a_base debe ser > 0` };
          if (!(precio >= 0)) return { ok: false, error: `[#${i + 1}] precio_unitario debe ser >= 0` };
          normalizados.push({
            producto_id,
            nombre,
            unidad,
            factor_a_base: factor,
            precio_unitario: precio,
            codigo_barras: p.codigo_barras ? String(p.codigo_barras).trim() : null,
            es_default: Boolean(p.es_default),
            activo: p.activo === undefined ? true : Boolean(p.activo),
          });
        }

        try {
          const created = await prisma.$transaction(async (tx: any) => {
            // Un solo default por producto: si la tanda trae uno, limpia los previos
            const conDefault = Array.from(new Set(normalizados.filter((n) => n.es_default).map((n) => n.producto_id)));
            for (const pid of conDefault) {
              await tx.presentaciones_producto.updateMany({ where: { producto_id: pid, es_default: true }, data: { es_default: false } });
            }
            return tx.presentaciones_producto.createMany({ data: normalizados });
          });
          return ok(created);
        } catch (e: any) {
          if (e && e.code === "P2002") return { ok: false, error: "Código de barras duplicado" };
          throw e;
        }
      }

      // CONFIGURACIÓN ------------------------------------------------------
      if (reqPath.startsWith("/api/config/configuracion") && method === "GET") {
        try {
          const config = await prisma.configuracion.findFirst();
          return ok(config);
        } catch (err) {
          console.error('Error fetching configuracion:', err);
          return { ok: false, error: 'Error al obtener configuración' };
        }
      }

      if (reqPath.startsWith("/api/config/configuracion") && method === "PUT") {
        try {
          const { nombre_empresa, logo, direccion, telefono, rfc, moneda } = body || {};
          const existing = await prisma.configuracion.findFirst();
          if (!existing) {
            // If no existing config, create one
            const created = await prisma.configuracion.create({ data: { nombre_empresa: nombre_empresa || '', logo: logo || '', direccion: direccion || '', telefono: telefono || '', rfc: rfc || '', moneda: moneda || 'MXN' } });
            return ok(created);
          }
          const updated = await prisma.configuracion.update({ where: { id: existing.id }, data: { nombre_empresa, logo, direccion, telefono, rfc, moneda } });
          return ok(updated);
        } catch (err) {
          console.error('Error updating configuracion:', err);
          return { ok: false, error: 'Error al actualizar configuración' };
        }
      }

      // REPORTES ----------------------------------------------------------
      if (reqPath === "/api/reportes/ventas-dia" && method === "GET") {
        try {
          const todayStart = new Date();
          todayStart.setHours(0, 0, 0, 0);
          const todayEnd = new Date();
          todayEnd.setHours(23, 59, 59, 999);

          const ventas = await prisma.ventas.findMany({
            where: { fecha: { gte: todayStart, lte: todayEnd }, estado: 'completada' },
            include: { detalle: { include: { producto: true, presentacion: true } } },
          });
          const r = agruparVentas(ventas);
          const canc = await prisma.ventas.aggregate({ where: { fecha: { gte: todayStart, lte: todayEnd }, estado: 'cancelada' }, _count: true, _sum: { total: true } });
          const cancelaciones = { n: canc._count, total: Number(canc._sum.total || 0) };
          return ok({ fecha: new Date(), filas: r.byProduct, resumenDescuentos: r.resumenDescuentos, numVentas: r.numVentas, porMetodoPago: r.porMetodoPago, cancelaciones });
        } catch (err) {
          console.error('Error en ventas-dia:', err);
          return { ok: false, error: 'Error al obtener reporte de ventas del día' };
        }
      }

      // REPORTES - ventas historico -------------------------------------
      if (reqPath.startsWith("/api/reportes/ventas-historico") && method === "GET") {
        try {
          const url = new URL(`http://x${rawPath}`);
          const start = url.searchParams.get('start');
          const end = url.searchParams.get('end');
          if (!start || !end) return { ok: false, error: 'start y end son requeridos (YYYY-MM-DD)' };

          const parseLocalDate = (dStr: string) => {
            const [y, m, d] = dStr.split('-').map(Number);
            return new Date(y, (m - 1), d, 0, 0, 0, 0);
          };
          const startDate = parseLocalDate(start);
          const endDate = parseLocalDate(end);
          if (isNaN(startDate.getTime()) || isNaN(endDate.getTime())) return { ok: false, error: 'Fechas inválidas (YYYY-MM-DD)' };
          if (endDate < startDate) return { ok: false, error: 'La fecha fin no puede ser anterior a la de inicio' };
          const endExclusive = new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate() + 1, 0, 0, 0, 0);

          const ventas = await prisma.ventas.findMany({
            where: { fecha: { gte: startDate, lt: endExclusive }, estado: 'completada' },
            include: { detalle: { include: { producto: true, presentacion: true } } },
          });
          const r = agruparVentas(ventas);
          r.byProduct.sort((x, y) => (y.precioFinal * y.cantidad) - (x.precioFinal * x.cantidad));
          const canc = await prisma.ventas.aggregate({ where: { fecha: { gte: startDate, lt: endExclusive }, estado: 'cancelada' }, _count: true, _sum: { total: true } });
          const cancelaciones = { n: canc._count, total: Number(canc._sum.total || 0) };

          return ok({
            start: startDate.toISOString(),
            end: new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate(), 23, 59, 59, 999).toISOString(),
            byDay: r.byDay,
            byProduct: r.byProduct,
            resumenDescuentos: r.resumenDescuentos,
            numVentas: r.numVentas,
            porMetodoPago: r.porMetodoPago,
            cancelaciones,
          });
        } catch (err) {
          console.error('Error ventas-historico IPC:', err);
          return { ok: false, error: 'Error al obtener reporte histórico' };
        }
      }

      // GESTION PRODUCTOS - PRESENTACIONES --------------------------------
      if (reqPath === "/api/gestion-productos/presentaciones-listar" && method === "GET") {
        try {
          // parse query product_id if present
          const url = new URL(`http://x${reqPath}`);
          const productoId = url.searchParams.get('producto_id');
          const whereClause: any = {};
          if (productoId) whereClause.producto_id = Number(productoId);

          const presentaciones = await prisma.presentaciones_producto.findMany({
            where: whereClause,
            include: {
              producto: {
                select: {
                  id: true,
                  nombre: true,
                  categoria: { select: { id: true, nombre: true } },
                },
              },
            },
            orderBy: [{ es_default: 'desc' }, { nombre: 'asc' }],
          });
          return ok(presentaciones);
        } catch (err) {
          console.error('Error listando presentaciones:', err);
          return { ok: false, error: 'Error al listar presentaciones' };
        }
      }

      if (reqPath.startsWith("/api/gestion-productos/presentaciones-detalle") && method === "GET") {
        try {
          const url = new URL(`http://x${reqPath}`);
          const idStr = url.searchParams.get('id');
          const id = Number(idStr || 0);
          if (!id) return { ok: false, error: 'ID inválido' };
          const presentacion = await prisma.presentaciones_producto.findUnique({
            where: { id },
            include: { producto: { include: { categoria: { select: { id: true, nombre: true } } } } },
          });
          if (!presentacion) return { ok: false, error: 'Presentación no encontrada' };
          return ok(presentacion);
        } catch (err) {
          console.error('Error obteniendo detalle presentacion:', err);
          return { ok: false, error: 'Error al obtener la presentación' };
        }
      }

      if (reqPath === "/api/gestion-productos/presentaciones-toggle" && method === "PUT") {
        try {
          const { id } = body || {};
          if (!id) return { ok: false, error: 'ID requerido' };
          const actual = await prisma.presentaciones_producto.findUnique({ where: { id: Number(id) } });
          if (!actual) return { ok: false, error: 'Presentación no encontrada' };
          const nuevoEstado = !actual.activo;
          const updated = await prisma.presentaciones_producto.update({
            where: { id: Number(id) },
            data: { activo: nuevoEstado },
            include: { producto: { select: { id: true, nombre: true } } },
          });
          return ok({ message: `Presentación ${nuevoEstado ? 'activada' : 'desactivada'} correctamente`, presentacion: updated });
        } catch (err) {
          console.error('Error toggling presentacion:', err);
          return { ok: false, error: 'Error al cambiar estado de la presentacion' };
        }
      }

      if (reqPath === "/api/gestion-productos/presentaciones-editar" && method === "PUT") {
        try {
          const { id, nombre, unidad, factor_a_base, precio_unitario, codigo_barras, es_default } = body || {};
          if (!id || !nombre || !unidad || factor_a_base == null || precio_unitario == null) {
            return { ok: false, error: 'Faltan campos requeridos' };
          }
          if (Number(factor_a_base) <= 0) return { ok: false, error: 'Factor a base debe ser mayor que 0' };
          if (Number(precio_unitario) < 0) return { ok: false, error: 'Precio unitario no puede ser negativo' };

          if (es_default) {
            const presentacionActual = await prisma.presentaciones_producto.findUnique({ where: { id: Number(id) } });
            if (presentacionActual) {
              await prisma.presentaciones_producto.updateMany({
                where: { producto_id: presentacionActual.producto_id, id: { not: Number(id) } },
                data: { es_default: false },
              });
            }
          }

          const updated = await prisma.presentaciones_producto.update({
            where: { id: Number(id) },
            data: {
              nombre: String(nombre).trim(),
              unidad,
              factor_a_base: Number(factor_a_base),
              precio_unitario: Number(precio_unitario),
              codigo_barras: codigo_barras ? String(codigo_barras).trim() : null,
              es_default: Boolean(es_default),
            },
            include: { producto: { select: { id: true, nombre: true } } },
          });
          return ok({ message: 'Presentación actualizada correctamente', presentacion: updated });
        } catch (err: any) {
          console.error('Error editing presentacion:', err);
          if (err && err.code === 'P2002') return { ok: false, error: 'Código de barras ya existe' };
          return { ok: false, error: 'Error al actualizar la presentación' };
        }
      }

      if (reqPath === "/api/gestion-productos/presentaciones-eliminar" && method === "DELETE") {
        try {
          const { id } = body || {};
          if (!id) return { ok: false, error: 'ID requerido' };
          const presentacion = await prisma.presentaciones_producto.findUnique({ where: { id: Number(id) }, include: { producto: { select: { id: true, nombre: true } } } });
          if (!presentacion) return { ok: false, error: 'Presentación no encontrada' };

          const ventasAsociadas = await prisma.detalle_venta.count({ where: { presentacion_id: Number(id) } });
          if (ventasAsociadas > 0) return { ok: false, error: 'No se puede eliminar la presentación porque tiene ventas asociadas. Puede desactivarla en su lugar.' };

          const movimientosAsociados = await prisma.inventario_movimientos.count({ where: { presentacion_id: Number(id) } });
          if (movimientosAsociados > 0) return { ok: false, error: 'No se puede eliminar la presentación porque tiene movimientos de inventario asociados. Puede desactivarla en su lugar.' };

          await prisma.presentaciones_producto.delete({ where: { id: Number(id) } });
          return ok({ message: 'Presentación eliminada correctamente', presentacion });
        } catch (err) {
          console.error('Error eliminando presentacion:', err);
          return { ok: false, error: 'Error al eliminar la presentación' };
        }
      }

      // No match
      return { ok: false, error: `Ruta no soportada: ${reqPath} ${method}` };
    } catch (err) {
      console.error("api:call error", err);
      return { ok: false, error: (err as any)?.message || "Error interno" };
    }
  }
);
} else {
  app.setPath("userData", `${app.getPath("userData")} (development)`);
}

// Ruta global de la base de datos (se resuelve en runtime)
let dbPath = "";
let prisma: PrismaClientType | null = null;
let PrismaLib: any = null;

// Carga el runtime de @prisma/client en tiempo de ejecución (sin que webpack lo empaquete).
// Si la app está dentro de un asar, cae a la copia desempaquetada (app.asar.unpacked).
function loadPrismaRuntime(): typeof import("@prisma/client") {
  // Important: require at runtime to avoid webpack bundling
  // Try normal require first; if the app is packaged inside an asar the
  // @prisma/client runtime may be unpacked to app.asar.unpacked and Node's
  // resolver can't load some files from inside the asar. Fall back to the
  // unpacked path when available.
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  const runtimeRequire = (eval("require") as NodeRequire);
  let runtime: typeof import("@prisma/client");
  try {
    runtime = runtimeRequire("@prisma/client");
  } catch (err) {
    // Attempt to require from the unpacked asar path: resourcesPath/app.asar.unpacked/node_modules/@prisma/client
    try {
      const unpackedPath = path.join(process.resourcesPath, "app.asar.unpacked", "node_modules", "@prisma", "client");
      if (fs.existsSync(unpackedPath)) {
        runtime = runtimeRequire(unpackedPath) as typeof import("@prisma/client");
      } else {
        // Some builders place unpacked modules directly under resourcesPath/node_modules
        const altPath = path.join(process.resourcesPath, "node_modules", "@prisma", "client");
        if (fs.existsSync(altPath)) {
          runtime = runtimeRequire(altPath) as typeof import("@prisma/client");
        } else {
          throw err;
        }
      }
    } catch (err2) {
      console.error("Failed to require @prisma/client at runtime:", err2);
      throw err2;
    }
  }
  return runtime;
}

function getPrisma(): PrismaClientType {
  if (!prisma) {
    if (!dbPath) {
      throw new Error("DATABASE_URL no inicializada: dbPath vacío");
    }
    // Asegura que Prisma apunte a la DB del usuario
    process.env.DATABASE_URL = `file:${dbPath.replace(/\\/g, "/")}`;
    const runtime = loadPrismaRuntime();
    PrismaLib = runtime.Prisma;
    prisma = new runtime.PrismaClient();
  }
  return prisma;
}

(async () => {
  await app.whenReady();

  // Install a global promise that resolves when DB bootstrap (copy seed, migrations, seeder, inline seed) completes.
  // This allows early IPC handlers to await DB readiness and avoid querying missing tables during startup.
  let _resolveDbReady: () => void;
  let _rejectDbReady: (err: any) => void;
  (global as any).__dbReadyPromise = new Promise<void>((resolve, reject) => { _resolveDbReady = resolve; _rejectDbReady = reject; });

  // Carpeta persistente del usuario
  const userDataPath = app.getPath("userData");
  const dbFolder = path.join(userDataPath, "db");
  dbPath = path.join(dbFolder, "jabem.db");

  // Asegurar carpeta
  if (!fs.existsSync(dbFolder)) {
    fs.mkdirSync(dbFolder, { recursive: true });
  }

  // Recursos empaquetados vs. desarrollo:
  //  - Empaquetado: electron-builder copia main/db/... a process.resourcesPath (extraResources):
  //      resources/db-seed/jabem.dev.db  y  resources/db/migrations
  //  - Desarrollo: app.getAppPath() es la raíz del proyecto (el código compilado vive en <raíz>/app),
  //      así que los recursos están en <raíz>/main/db/...
  const primeroQueExista = (candidatos: string[], esCarpeta: boolean): string | null => {
    for (const c of candidatos) {
      try {
        const st = fs.statSync(c);
        if (esCarpeta ? st.isDirectory() : st.isFile()) return c;
      } catch (e) { /* no existe: siguiente */ }
    }
    return null;
  };
  const recursos = process.resourcesPath ? [process.resourcesPath] : [];
  const seedCandidatos = [
    ...recursos.map((r) => path.join(r, "db-seed", "jabem.dev.db")),
    path.join(app.getAppPath(), "main", "db", "jabem.dev.db"),
    path.join(__dirname, "..", "main", "db", "jabem.dev.db"),
    path.join(__dirname, "..", "db", "jabem.dev.db"), // ruta anterior (compatibilidad)
  ];
  const migracionesCandidatas = [
    ...recursos.map((r) => path.join(r, "db", "migrations")),
    path.join(app.getAppPath(), "main", "db", "migrations"),
    path.join(__dirname, "..", "main", "db", "migrations"),
    path.join(__dirname, "..", "db", "migrations"), // ruta anterior (compatibilidad)
  ];
  const seedDbPath = primeroQueExista(seedCandidatos, false) || seedCandidatos[0];
  const migrationsDir = primeroQueExista(migracionesCandidatas, true);

  // Aplica las migraciones SQL que falten (ver main/helpers/migrations.ts). Nunca detiene el arranque:
  // si algo falla quedan los parches de esquema de más abajo.
  async function migrar(esPrimeraVez: boolean) {
    try {
      if (!migrationsDir) {
        console.warn("⚠️ Carpeta de migraciones no encontrada en:", migracionesCandidatas.join(" | "));
        return;
      }
      const r = await aplicarMigracionesPendientes({
        PrismaClient: loadPrismaRuntime().PrismaClient,
        dbPath,
        migrationsDir,
        esPrimeraVez,
        log: console,
      });
      if (r.aplicadas.length) {
        console.log("✅ Migraciones aplicadas:", r.aplicadas.join(", "), r.respaldo ? "(respaldo: " + r.respaldo + ")" : "");
      }
    } catch (e) {
      console.error("Error aplicando migraciones (se usan los parches de esquema):", e);
    }
  }

  // Helper: run the JS/TS seeder script (idempotent) if present. This will attempt to require the project's seed file
  async function runSeederIfPresent(targetDbPath: string) {
    try {
      // Ensure Prisma client will connect to the target DB when seeder runs
      process.env.DATABASE_URL = `file:${targetDbPath.replace(/\\/g, '/')}`;
      const seederPathProd = path.join(process.resourcesPath, 'db-seed', 'seed.js');
      const seederPathDev = path.join(__dirname, '..', 'db', 'seed.js');
      let seederToRun: string | null = null;
      if (fs.existsSync(seederPathProd)) seederToRun = seederPathProd;
      else if (fs.existsSync(seederPathDev)) seederToRun = seederPathDev;

      if (!seederToRun) return;

      console.log('🧪 Running seeder:', seederToRun);
      try {
        // Use a child process to run the seeder to avoid TypeScript/ESM loader issues
        // Use eval('require') to avoid bundlers statically resolving child_process
        const runtimeRequireLocal = (eval('require') as NodeRequire);
        const spawn = runtimeRequireLocal('child_process').spawnSync;
        const nodeExe = process.execPath;
        const res = spawn(nodeExe, [seederToRun], { stdio: 'inherit' });
        if (res.error) console.error('Seeder execution error:', res.error);
        else if (res.status !== 0) console.warn('Seeder exited with non-zero status:', res.status);
      } catch (e) {
        console.error('Error executing seeder:', e);
      }
    } catch (e) {
      console.error('runSeederIfPresent error:', e);
    }
  }

  // Helper: ensure minimal seed data exists (idempotent) so ventas can run
  async function ensureSeedDataIfEmpty(targetDbPath: string) {
    try {
      process.env.DATABASE_URL = `file:${targetDbPath.replace(/\\/g, '/')}`;
      const runtimeRequireLocal = (eval('require') as NodeRequire);
      let runtime: typeof import('@prisma/client');
      try {
        runtime = runtimeRequireLocal('@prisma/client');
      } catch (e) {
        // If no prisma client available, skip - the runtime ALTER fallbacks remain
        console.warn('Prisma client not available for inline seeding at startup. Skipping inline seeder.');
        return;
      }
      const tmpPrisma = new runtime.PrismaClient();

      try {
        const confCount = await tmpPrisma.configuracion.count();
        if (confCount === 0) {
          console.log('🌱 Seed: creando configuración por defecto');
          await tmpPrisma.configuracion.create({ data: { nombre_empresa: 'Mi Tienda', logo: '', direccion: '', telefono: '', rfc: '', moneda: 'MXN' } });
        }

        const categoriasCount = await tmpPrisma.categorias.count();
        if (categoriasCount === 0) {
          const cat = await tmpPrisma.categorias.create({ data: { nombre: 'General', descripcion: 'Categoría por defecto' } });
          console.log('🌱 Seed: categoria creada', cat.id);
        }

        const usuariosCount = await tmpPrisma.usuarios.count();
        if (usuariosCount === 0) {
          console.log('🌱 Seed: creando usuario admin por defecto');
          const pwHash = await bcrypt.hash('admin123', 10);
          // Clave inicial temporal: el sistema obliga a cambiarla en el primer inicio de sesión
          await tmpPrisma.usuarios.create({ data: { nombre: 'Administrador', usuario: 'admin', password_hash: pwHash, rol: 'admin', activo: true, debe_cambiar_password: true } });
        }
      } catch (e) {
        console.error('Error running inline seed operations:', e);
      } finally {
        await tmpPrisma.$disconnect();
      }
    } catch (e) {
      console.error('ensureSeedDataIfEmpty error:', e);
    }
  }

  // Primera ejecución: copiar semilla si no existe la DB del usuario
  if (!fs.existsSync(dbPath)) {
    try {
      if (fs.existsSync(seedDbPath)) {
        // Copy seed DB first
        fs.copyFileSync(seedDbPath, dbPath);
        console.log('✅ Base de datos inicial copiada a:', dbPath);

        // After copying the seed DB, attempt to apply any bundled migration SQL files
        await migrar(true);

  // After migrations, attempt to run JS seeder (if present) to ensure data consistency
  await runSeederIfPresent(dbPath);
  // Also ensure minimal inline seed data exists so ventas can function on fresh installs
  await ensureSeedDataIfEmpty(dbPath);
      } else {
        console.warn('⚠️ Seed DB no encontrada en:', seedDbPath);
      }
    } catch (err) {
      console.error('❌ Error al copiar base de datos inicial:', err);
    }
  } else {
    // Base existente (instalación anterior): aplica las migraciones nuevas, con respaldo previo
    await migrar(false);
  }

  console.log("📦 Ruta activa de base de datos:", dbPath);

  // Asegurar compatibilidad de esquema en runtime: si la DB existe pero falta
  // la columna `precio_compra` añadimos la columna vía SQL para evitar fallos
  // en versiones antiguas del DB que no tengan la nueva columna.
  try {
    const prismaRuntime = getPrisma();
    try {
      // PRAGMA devuelve filas con { cid, name, type, notnull, dflt_value, pk }
      const cols: any[] = await prismaRuntime.$queryRaw`PRAGMA table_info('Productos')` as any[];
      const hasPrecio = Array.isArray(cols) && cols.some((c: any) => String(c.name).toLowerCase() === 'precio_compra');
      if (!hasPrecio) {
        console.log('🔧 Columna precio_compra no encontrada en Productos. Agregando columna...');
        // ALTER TABLE para añadir columna con valor por defecto 0.
        await prismaRuntime.$executeRawUnsafe("ALTER TABLE Productos ADD COLUMN precio_compra NUMERIC DEFAULT 0");
        console.log('✅ Columna precio_compra añadida correctamente.');
      }
      // Also ensure Detalle_venta has precio_compra column (for historical sales cost preservation)
      try {
        const detalleCols: any[] = await prismaRuntime.$queryRaw`PRAGMA table_info('Detalle_venta')` as any[];
        const hasDetallePrecio = Array.isArray(detalleCols) && detalleCols.some((c: any) => String(c.name).toLowerCase() === 'precio_compra');
        if (!hasDetallePrecio) {
          console.log('🔧 Columna precio_compra no encontrada en Detalle_venta. Agregando columna...');
          await prismaRuntime.$executeRawUnsafe("ALTER TABLE Detalle_venta ADD COLUMN precio_compra NUMERIC DEFAULT 0");
          console.log('✅ Columna precio_compra añadida en Detalle_venta correctamente.');
        }
      } catch (e2) {
        console.error('Error comprobando/actualizando Detalle_venta.precio_compra:', e2);
      }
      // Cancelación de ventas: columnas nuevas en Ventas
      try {
        const ventasCols: any[] = await prismaRuntime.$queryRaw`PRAGMA table_info('Ventas')` as any[];
        const tiene = (n: string) => Array.isArray(ventasCols) && ventasCols.some((c: any) => String(c.name).toLowerCase() === n);
        const altas: Array<[string, string]> = [
          ['estado', "ALTER TABLE Ventas ADD COLUMN estado TEXT NOT NULL DEFAULT 'completada'"],
          ['cancelada_en', 'ALTER TABLE Ventas ADD COLUMN cancelada_en DATETIME'],
          ['cancelada_por', 'ALTER TABLE Ventas ADD COLUMN cancelada_por INTEGER'],
          ['motivo_cancelacion', 'ALTER TABLE Ventas ADD COLUMN motivo_cancelacion TEXT'],
        ];
        for (const [col, sql] of altas) {
          if (!tiene(col)) {
            console.log('🔧 Agregando columna Ventas.' + col + '...');
            await prismaRuntime.$executeRawUnsafe(sql);
          }
        }
      } catch (e3) {
        console.error('Error comprobando/actualizando columnas de cancelación en Ventas:', e3);
      }
      // Contraseña temporal: columna nueva en Usuarios
      try {
        const usrCols: any[] = await prismaRuntime.$queryRaw`PRAGMA table_info('Usuarios')` as any[];
        if (!usrCols.some((c: any) => String(c.name).toLowerCase() === 'debe_cambiar_password')) {
          console.log('🔧 Agregando columna Usuarios.debe_cambiar_password...');
          await prismaRuntime.$executeRawUnsafe('ALTER TABLE Usuarios ADD COLUMN debe_cambiar_password BOOLEAN NOT NULL DEFAULT false');
        }
      } catch (e5) {
        console.error('Error comprobando/actualizando Usuarios.debe_cambiar_password:', e5);
      }
      // Caja: tablas de turnos y retiros
      try {
        const tablas: any[] = await prismaRuntime.$queryRaw`SELECT name FROM sqlite_master WHERE type='table' AND name IN ('Turnos','Retiros_caja')` as any[];
        const existentes = new Set((tablas || []).map((t: any) => String(t.name)));
        if (!existentes.has('Turnos')) {
          console.log('🔧 Creando tabla Turnos...');
          await prismaRuntime.$executeRawUnsafe('CREATE TABLE IF NOT EXISTS "Turnos" ("id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT, "abierto_en" DATETIME NOT NULL, "abierto_por" INTEGER NOT NULL, "fondo_inicial" DECIMAL NOT NULL DEFAULT 0, "estado" TEXT NOT NULL DEFAULT \'abierto\', "cerrado_en" DATETIME, "cerrado_por" INTEGER, "efectivo_esperado" DECIMAL, "efectivo_contado" DECIMAL, "diferencia" DECIMAL, "notas" TEXT, "resumen_cierre" TEXT)');
          await prismaRuntime.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "Turnos_estado_idx" ON "Turnos"("estado")');
          await prismaRuntime.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "Turnos_abierto_en_idx" ON "Turnos"("abierto_en")');
        }
        if (!existentes.has('Retiros_caja')) {
          console.log('🔧 Creando tabla Retiros_caja...');
          await prismaRuntime.$executeRawUnsafe('CREATE TABLE IF NOT EXISTS "Retiros_caja" ("id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT, "turno_id" INTEGER NOT NULL, "fecha" DATETIME NOT NULL, "monto" DECIMAL NOT NULL, "concepto" TEXT NOT NULL, "usuario_id" INTEGER NOT NULL, CONSTRAINT "Retiros_caja_turno_id_fkey" FOREIGN KEY ("turno_id") REFERENCES "Turnos" ("id") ON DELETE RESTRICT ON UPDATE CASCADE)');
          await prismaRuntime.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "Retiros_caja_turno_id_idx" ON "Retiros_caja"("turno_id")');
        }
      } catch (e4) {
        console.error('Error comprobando/creando tablas de caja:', e4);
      }
    } catch (schemaErr) {
      console.error('Error comprobando/actualizando esquema en runtime:', schemaErr);
    }
  } catch (e) {
    // Si getPrisma falla, lo registramos pero no bloqueamos el inicio
    console.error('No se pudo inicializar Prisma para comprobación de esquema:', e);
  }

  // DB bootstrap finished (successful or not) -> resolve the global promise so handlers proceed
  try {
    if (typeof _resolveDbReady === 'function') _resolveDbReady();
  } catch (e) { /* ignore */ }

  iniciarLicencias();

  // Respaldos: uno al arrancar, cada pocas horas y al cerrar
  iniciarRespaldos({
    dbPath: () => dbPath,
    getPrisma,
    PrismaClient: () => loadPrismaRuntime().PrismaClient,
    esAdmin: async (event) => {
      if (isProd && !(event.senderFrame?.url || "").startsWith("app://")) return false;
      const sesion = sesiones.get(event.sender.id);
      if (!sesion || sesion.debeCambiar) return false;
      const u = await getPrisma().usuarios.findUnique({ where: { id: sesion.id }, select: { rol: true, activo: true } });
      return !!u && u.activo && u.rol === "admin";
    },
  });

  // Ventana principal
  const mainWindow: BrowserWindow = createWindow("main", {
    width: 1000,
    height: 600,
    icon: path.join(__dirname, "images", "logo.png"),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
    },
  });

  if (isProd) {
    await mainWindow.loadURL("app://./home");
  } else {
    const port = process.argv[2];
    await mainWindow.loadURL(`http://localhost:${port}/home`);
    mainWindow.webContents.openDevTools();
  }
})();

app.on("window-all-closed", () => {
  // Respaldo al cerrar, sin dejar la app colgada si tarda demasiado
  Promise.race([respaldoAutomatico(), new Promise((listo) => setTimeout(listo, 8000))]).finally(() => app.quit());
});

// Exponer la ruta de DB si la necesitas en renderer
ipcMain.handle("get-db-path", async () => dbPath);

// Autenticación vía IPC para producción (sin Next API)
ipcMain.handle("auth:logout", async (event) => {
  sesiones.delete(event.sender.id);
  return { ok: true };
});

// Frenado básico de fuerza bruta: 5 fallos seguidos por usuario bloquean 60 s
const intentosFallidos = new Map<string, { n: number; ultimo: number; hasta: number }>();

ipcMain.handle("auth:login", async (event, payload: { usuario: string; password: string }) => {
  try {
    const claveIntentos = String((payload && payload.usuario) || "").trim().toLowerCase();
    const bloqueo = intentosFallidos.get(claveIntentos);
    if (bloqueo && bloqueo.hasta > Date.now()) {
      return { ok: false, error: "Demasiados intentos. Espera un minuto e inténtalo de nuevo." };
    }
    const prisma = getPrisma();
    const r = await autenticar(prisma, (pw, h) => bcrypt.compare(pw, h), payload);
    if (!r.ok) {
      if (r.credenciales) {
        const prev = intentosFallidos.get(claveIntentos);
        const n = (prev && Date.now() - prev.ultimo < 600000 ? prev.n : 0) + 1;
        intentosFallidos.set(claveIntentos, { n, ultimo: Date.now(), hasta: n >= 5 ? Date.now() + 60000 : 0 });
      }
      return { ok: false, error: r.error };
    }
    intentosFallidos.delete(claveIntentos);
    // Abre la sesión en main, ligada a esta ventana
    const wcId = event.sender.id;
    sesiones.set(wcId, { id: r.data.id, debeCambiar: Boolean(r.data.debe_cambiar_password) });
    event.sender.once("destroyed", () => sesiones.delete(wcId));
    return { ok: true, data: r.data };
  } catch (err) {
    console.error("IPC auth:login error", err);
    return { ok: false, error: (err as any)?.message || "Error interno" };
  }
});
