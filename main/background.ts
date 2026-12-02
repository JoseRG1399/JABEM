import path from "path";
import fs from "fs";
import { app, BrowserWindow, ipcMain } from "electron";
import serve from "electron-serve";
import { createWindow } from "./helpers";
// Use type-only imports to avoid bundling at build time
import type { PrismaClient as PrismaClientType } from "@prisma/client";
import bcrypt from "bcryptjs";
import { aplicarMigracionesPendientes } from "./helpers/migrations";

const isProd = process.env.NODE_ENV === "production";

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
    _event,
    req: { path: string; method: string; body?: any; headers?: Record<string, string> }
  ) => {
    try {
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
      const rawPath = (req.path || "").toString();
      const reqPath = rawPath.toLowerCase();
      const method = (req.method || "GET").toUpperCase();
      const body = req.body || {};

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
        const { nombre, usuario, password, rol } = body;
        if (!nombre || !usuario || !password || !rol) {
          return { ok: false, error: "Faltan campos requeridos" };
        }
        if (rol !== "admin" && rol !== "vendedor") return { ok: false, error: "Rol inválido" };
        try {
          const password_hash = await bcrypt.hash(String(password), 10);
          const nuevo = await prisma.usuarios.create({
            data: { nombre: String(nombre).trim(), usuario: String(usuario).trim(), password_hash, rol, activo: true },
          });
          return { ok: true, data: { id: nuevo.id } };
        } catch (e: any) {
          if (e && e.code === "P2002") return { ok: false, error: "El nombre de usuario ya existe" };
          throw e;
        }
      }

      if (reqPath === "/api/usuarios/actualizar" && method === "PUT") {
        const { id, nombre, usuario, rol, activo } = body;
        if (!id || !nombre || !usuario || !rol) return { ok: false, error: "Faltan campos requeridos" };
        try {
          await prisma.usuarios.update({
            where: { id: Number(id) },
            data: { nombre, usuario, rol, ...(activo !== undefined ? { activo: Boolean(activo) } : {}) },
          });
          return { ok: true, data: { id } };
        } catch (e: any) {
          if (e && e.code === "P2002") return { ok: false, error: "El nombre de usuario ya existe" };
          throw e;
        }
      }

      if (reqPath === "/api/usuarios/eliminar" && method === "DELETE") {
        const { id } = body;
        if (!id) return { ok: false, error: "ID requerido" };
        const objetivo = await prisma.usuarios.findUnique({ where: { id: Number(id) } });
        if (!objetivo) return { ok: false, error: "Usuario no encontrado" };
        if (objetivo.rol === "admin") {
          const admins = await prisma.usuarios.count({ where: { rol: "admin", id: { not: Number(id) } } });
          if (admins === 0) return { ok: false, error: "No se puede eliminar al único administrador" };
        }
        const ventasUsuario = await prisma.ventas.count({ where: { usuario_id: Number(id) } });
        if (ventasUsuario > 0) {
          return { ok: false, error: "El usuario tiene ventas registradas y no puede eliminarse. Desactívelo en su lugar." };
        }
        await prisma.usuarios.delete({ where: { id: Number(id) } });
        return { ok: true, data: { id } };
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

      // INVENTARIO - ajustar stock ---------------------------------------
      if (reqPath === "/api/inventario/ajustar-stock" && method === "POST") {
        try {
          const { producto_id, presentacion_id, cantidad, tipo, razon } = body || {};
          if (!producto_id || !cantidad || !tipo) return { ok: false, error: 'Faltan campos requeridos' };

          if (!['entrada', 'salida', 'ajuste'].includes(tipo)) return { ok: false, error: 'Tipo de movimiento inválido' };

          const qty = Number(cantidad);
          if (!Number.isFinite(qty) || qty <= 0) return { ok: false, error: 'Cantidad inválida' };

          const producto = await prisma.productos.findUnique({ where: { id: Number(producto_id) } });
          if (!producto) return { ok: false, error: 'Producto no encontrado' };

          let nuevoStock = Number(producto.stock_actual || 0);
          if (tipo === 'entrada') nuevoStock += qty;
          else if (tipo === 'salida') nuevoStock -= qty;
          else if (tipo === 'ajuste') nuevoStock = qty;
          if (nuevoStock < 0) return { ok: false, error: 'El stock no puede quedar negativo' };

          const stockValue = PrismaLib && PrismaLib.Decimal ? new PrismaLib.Decimal(nuevoStock) : Number(nuevoStock);
          await prisma.productos.update({ where: { id: Number(producto_id) }, data: { stock_actual: stockValue } });

          const movimiento = await prisma.inventario_movimientos.create({
            data: {
              producto_id: Number(producto_id),
              presentacion_id: presentacion_id ? Number(presentacion_id) : null,
              tipo_movimiento: tipo,
              cantidad_base: qty,
              comentario: razon || '',
              fecha: new Date()
            }
          });

          return ok({ message: 'Stock actualizado', movimiento });
        } catch (err) {
          console.error('Error ajustar stock IPC:', err);
          return { ok: false, error: 'Error al ajustar stock' };
        }
      }

      // SALES - productos (lista para ventas) -------------------------------
      if (reqPath === "/api/sales/productos" && method === "GET") {
        try {
          const productos = await prisma.productos.findMany({
            where: {
              stock_actual: { gt: 0 },
            },
            include: {
              categoria: true,
              presentaciones: {
                where: { activo: true },
                orderBy: { es_default: 'desc' },
              },
            },
            orderBy: { nombre: 'asc' },
          });
          return ok(productos);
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

      // SALES - crear venta ----------------------------------------------
      if (reqPath === "/api/sales" && method === "POST") {
        try {
          const { usuario_id, metodo_pago, items, descuento_porcentaje } = body || {};
          if (!usuario_id || !metodo_pago || !items || !Array.isArray(items) || items.length === 0) {
            return { ok: false, error: 'Datos incompletos' };
          }

          for (const it of items) {
            const c = Number(it && it.cantidad);
            if (!it || !Number.isFinite(c) || c <= 0 || !Number(it.presentacion_id)) {
              return { ok: false, error: 'Cantidad o presentación inválida en el carrito' };
            }
          }
          const descPct = Number(descuento_porcentaje || 0);
          if (!Number.isFinite(descPct) || descPct < 0 || descPct > 100) {
            return { ok: false, error: 'El descuento debe estar entre 0 y 100' };
          }

          // 1) Cargar todas las presentaciones involucradas en una sola consulta
          const presentacionIds = Array.from(new Set(items.map((it: any) => Number(it.presentacion_id))));
          const presentaciones = await prisma.presentaciones_producto.findMany({ where: { id: { in: presentacionIds } }, include: { producto: true } });
          const presMap: Record<number, any> = {};
          presentaciones.forEach((p: any) => (presMap[p.id] = p));

          // Verificar que todas las presentaciones existan
          for (const pid of presentacionIds) {
            if (!presMap[pid]) return { ok: false, error: `Presentación ${pid} no encontrada` };
            if (presMap[pid].activo === false) return { ok: false, error: `La presentación "${presMap[pid].nombre}" está desactivada` };
          }

          // Cantidades: solo la presentación por peso (kg con equivalencia 1, p. ej. "Kg suelto") admite
          // fracciones (hasta 3 decimales = gramos). Todas las demás se venden por unidades completas.
          for (const it of items) {
            const pr = presMap[Number(it.presentacion_id)];
            const c = Number(it.cantidad);
            const esPeso = pr.unidad === 'kg' && Number(pr.factor_a_base) === 1;
            if (esPeso) {
              if (c < 0.001) return { ok: false, error: `"${pr.nombre}": el peso mínimo es 0.001 kg (1 gramo)` };
              if (Math.abs(c * 1000 - Math.round(c * 1000)) > 1e-6) return { ok: false, error: `"${pr.nombre}": el peso admite hasta 3 decimales (gramos)` };
            } else if (!Number.isInteger(c)) {
              return { ok: false, error: `"${pr.nombre}" se vende por unidades completas: la cantidad debe ser un número entero` };
            }
          }

          // 2) Calcular demanda agregada por producto en unidades base
          const demandaPorProducto: Record<number, number> = {};
          let subtotal = 0;
          const detalleData: any[] = [];

          for (const item of items) {
            const pid = Number(item.presentacion_id);
            const pres = presMap[pid];
            const cantidadPresentacion = Number(item.cantidad) || 0;
            const factorBase = Number(pres.factor_a_base) || 1;
            const cantidadBase = factorBase * cantidadPresentacion;

            // acumular demanda por producto
            demandaPorProducto[pres.producto_id] = (demandaPorProducto[pres.producto_id] || 0) + cantidadBase;

            const itemSubtotal = redondearCentavos(Number(pres.precio_unitario) * cantidadPresentacion);
            subtotal += itemSubtotal;

            detalleData.push({
              producto_id: pres.producto_id,
              presentacion_id: pid,
              cantidad_presentacion: cantidadPresentacion,
              precio_unitario: Number(pres.precio_unitario),
              // store precio_compra at time of sale so historical reports remain accurate
              precio_compra: Number((pres.producto && (pres.producto.precio_compra ?? pres.producto.precioCompra)) || 0),
              subtotal: itemSubtotal,
            });
          }

          // 3) Consultar stocks actuales de los productos afectados
          const productIds = Object.keys(demandaPorProducto).map((s) => Number(s));
          const productos = await prisma.productos.findMany({ where: { id: { in: productIds } } });
          const prodMap: Record<number, any> = {};
          productos.forEach((p: any) => (prodMap[p.id] = p));

          // 4) Detectar insuficiencias
          const insuficientes: Array<{ producto_id: number; nombre: string; disponible: number; requerido: number }> = [];
          for (const prodId of productIds) {
            const disponible = Number(prodMap[prodId]?.stock_actual || 0);
            const requerido = Number(demandaPorProducto[prodId] || 0);
            if (requerido > disponible) {
              insuficientes.push({ producto_id: prodId, nombre: prodMap[prodId]?.nombre || 'Producto', disponible, requerido });
            }
          }

          if (insuficientes.length > 0) {
            return { ok: false, error: 'Stock insuficiente', details: insuficientes };
          }

          // 5) Todo ok: crear venta + detalle y actualizar stock + movimientos dentro de una transacción
          const descuentoPorcentajeVal = descPct;
          // Todo a centavos: línea, subtotal, descuento y total (así lo cobrado coincide con lo mostrado)
          subtotal = redondearCentavos(subtotal);
          const descuentoMonto = redondearCentavos((subtotal * descuentoPorcentajeVal) / 100);
          const total = redondearCentavos(subtotal - descuentoMonto);

          // Método de pago y cambio (solo efectivo; no se guarda, se devuelve para el ticket)
          if (!['efectivo', 'tarjeta', 'transferencia'].includes(metodo_pago)) {
            return { ok: false, error: 'Método de pago inválido' };
          }
          const totalRedondeado = Math.round(total * 100) / 100;
          let pagoRecibido: number | null = null;
          let cambio = 0;
          if (metodo_pago === 'efectivo' && body.pago_recibido !== undefined && body.pago_recibido !== null && body.pago_recibido !== '') {
            pagoRecibido = Number(body.pago_recibido);
            if (!Number.isFinite(pagoRecibido) || pagoRecibido + 0.005 < totalRedondeado) {
              return { ok: false, error: 'El pago recibido es menor al total de la venta' };
            }
            cambio = Math.round((pagoRecibido - totalRedondeado) * 100) / 100;
          }

          const result = await prisma.$transaction(async (tx) => {
            const createdVenta = await tx.ventas.create({
              data: {
                usuario_id: Number(usuario_id),
                fecha: new Date(),
                subtotal,
                descuento_porcentaje: descuentoPorcentajeVal,
                descuento_monto: descuentoMonto,
                total,
                metodo_pago,
                detalle: { create: detalleData }
              },
              include: {
                detalle: { include: { producto: true, presentacion: true } },
                usuario: { select: { id: true, nombre: true, usuario: true } }
              }
            });

            // actualizar stock por producto (decrementando la cantidad en base)
            for (const prodId of productIds) {
              const requerido = Number(demandaPorProducto[prodId] || 0);
              if (requerido === 0) continue;
              await tx.productos.update({ where: { id: prodId }, data: { stock_actual: { decrement: requerido } } });
            }

            // crear movimientos por cada detalle (por presentacion)
            for (const d of detalleData) {
              const pres = presMap[d.presentacion_id];
              const cantidadBase = (Number(pres.factor_a_base) || 1) * Number(d.cantidad_presentacion || 0);
              await tx.inventario_movimientos.create({ data: {
                producto_id: d.producto_id,
                presentacion_id: d.presentacion_id,
                tipo_movimiento: 'salida',
                cantidad_base: cantidadBase,
                fecha: new Date(),
                comentario: `Venta #${createdVenta.id}`
              }});
            }

            return createdVenta;
          });

          const ventaConDescuento = { ...result, subtotal, descuento_porcentaje: descuentoPorcentajeVal, descuento_monto: descuentoMonto, pago_recibido: pagoRecibido, cambio };
          return ok(ventaConDescuento);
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

// Agrupación de ventas para reportes. Cantidades en UNIDAD BASE del producto (kg/pieza/bulto);
// precios por unidad base. Misma lógica que renderer/lib/reportes.ts (Next API en desarrollo).
function agruparVentas(ventas: any[]) {
  const byProduct: Record<string, any> = {};
  const byDay: Record<string, any> = {};
  const porMetodoPago: Record<string, { ventas: number; total: number }> = {
    efectivo: { ventas: 0, total: 0 }, tarjeta: { ventas: 0, total: 0 }, transferencia: { ventas: 0, total: 0 },
  };
  let totalSinDescuento = 0;
  let totalConDescuento = 0;
  const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  for (const venta of ventas) {
    const descPct = Number(venta.descuento_porcentaje || 0);
    const ventaTotal = Number(venta.total || 0);
    totalSinDescuento += Number(venta.subtotal || 0);
    totalConDescuento += ventaTotal;

    const metodo = String(venta.metodo_pago || 'efectivo');
    if (!porMetodoPago[metodo]) porMetodoPago[metodo] = { ventas: 0, total: 0 };
    porMetodoPago[metodo].ventas += 1;
    porMetodoPago[metodo].total += ventaTotal;

    const dk = dayKey(new Date(venta.fecha));
    if (!byDay[dk]) byDay[dk] = { fecha: dk, ventas: 0, totalSinDescuento: 0, totalConDescuento: 0 };
    byDay[dk].ventas += 1;

    for (const d of venta.detalle || []) {
      const cantPres = Number(d.cantidad_presentacion || 0);
      const subtotal = Number(d.subtotal || 0);
      const subtotalFinal = subtotal * (1 - descPct / 100);
      const cantBase = cantPres * Number(d.presentacion?.factor_a_base ?? 1);

      byDay[dk].totalSinDescuento += subtotal;
      byDay[dk].totalConDescuento += subtotalFinal;

      const key = String(d.producto_id);
      if (!byProduct[key]) {
        byProduct[key] = {
          productoId: d.producto_id, nombre: d.producto?.nombre || 'Producto', unidad: d.producto?.unidad_base || '',
          cantidad: 0, precioVenta: 0, descuentoPorcentaje: 0, precioFinal: 0, costo: 0, ganancia: 0, margenPorcentaje: 0,
        };
      }
      const item = byProduct[key];
      item.costo += cantBase * Number(d.precio_compra ?? d.producto?.precio_compra ?? 0);

      const nuevaCantidad = item.cantidad + cantBase;
      if (nuevaCantidad > 0) {
        const pv = cantBase > 0 ? subtotal / cantBase : 0;
        const pf = cantBase > 0 ? subtotalFinal / cantBase : 0;
        item.precioVenta = (item.precioVenta * item.cantidad + pv * cantBase) / nuevaCantidad;
        item.precioFinal = (item.precioFinal * item.cantidad + pf * cantBase) / nuevaCantidad;
      }
      item.cantidad = nuevaCantidad;
      if (item.precioVenta > 0) item.descuentoPorcentaje = ((item.precioVenta - item.precioFinal) / item.precioVenta) * 100;
      const ingreso = item.precioFinal * item.cantidad;
      item.ganancia = ingreso - item.costo;
      item.margenPorcentaje = ingreso > 0 ? (item.ganancia / ingreso) * 100 : 0;
    }
  }

  const diferenciaDinero = totalSinDescuento - totalConDescuento;
  return {
    byProduct: Object.values(byProduct) as any[],
    byDay: (Object.values(byDay) as any[]).sort((a, b) => a.fecha.localeCompare(b.fecha)),
    numVentas: ventas.length,
    porMetodoPago,
    resumenDescuentos: {
      totalSinDescuento, totalConDescuento, diferenciaDinero,
      perdidaMargenPorcentaje: totalSinDescuento > 0 ? (diferenciaDinero / totalSinDescuento) * 100 : 0,
    },
  };
}

// Cancelación total de una venta: marca la venta (no se borra), repone stock y registra movimientos.
// Misma lógica que renderer/lib/ventas-cancelar.ts (Next API en desarrollo).
async function cancelarVenta(prisma: any, input: any): Promise<{ ok: boolean; error?: string; data?: any }> {
  const ventaId = Number(input?.venta_id);
  const motivo = String(input?.motivo ?? '').trim();
  const usuarioId = Number(input?.usuario_id);
  if (!ventaId) return { ok: false, error: 'Venta inválida' };
  if (motivo.length < 3) return { ok: false, error: 'Escribe el motivo de la cancelación' };
  if (!usuarioId) return { ok: false, error: 'Usuario no identificado' };

  const usuario = await prisma.usuarios.findUnique({ where: { id: usuarioId } });
  if (!usuario || !usuario.activo) return { ok: false, error: 'Usuario no autorizado' };

  const venta = await prisma.ventas.findUnique({ where: { id: ventaId }, include: { detalle: { include: { presentacion: true } } } });
  if (!venta) return { ok: false, error: 'Venta no encontrada' };
  if (venta.estado === 'cancelada') return { ok: false, error: 'La venta ya estaba cancelada' };

  if (usuario.rol !== 'admin') {
    const mismoDia = new Date(venta.fecha).toDateString() === new Date().toDateString();
    if (venta.usuario_id !== usuario.id || !mismoDia) {
      return { ok: false, error: 'Solo un administrador puede cancelar ventas de otros usuarios o de días anteriores' };
    }
  }

  try {
    await prisma.$transaction(async (tx: any) => {
      const upd = await tx.ventas.updateMany({
        where: { id: ventaId, estado: 'completada' },
        data: { estado: 'cancelada', cancelada_en: new Date(), cancelada_por: usuario.id, motivo_cancelacion: motivo },
      });
      if (upd.count === 0) throw new Error('YA_CANCELADA');
      const porProducto: Record<number, number> = {};
      for (const d of venta.detalle) {
        const base = Number(d.cantidad_presentacion || 0) * Number(d.presentacion?.factor_a_base ?? 1);
        porProducto[d.producto_id] = (porProducto[d.producto_id] || 0) + base;
        await tx.inventario_movimientos.create({
          data: { producto_id: d.producto_id, presentacion_id: d.presentacion_id, tipo_movimiento: 'entrada', cantidad_base: base, fecha: new Date(), comentario: `Cancelación de venta #${ventaId}` },
        });
      }
      for (const pid of Object.keys(porProducto).map(Number)) {
        await tx.productos.update({ where: { id: pid }, data: { stock_actual: { increment: porProducto[pid] } } });
      }
    });
  } catch (e: any) {
    if (e && e.message === 'YA_CANCELADA') return { ok: false, error: 'La venta ya estaba cancelada' };
    throw e;
  }
  return { ok: true, data: { id: ventaId, total: Number(venta.total) } };
}

// ===== CAJA (turnos opcionales, retiros y corte) =====
// Copia de renderer/lib/caja.ts (Next API en desarrollo). Si cambias una, cambia la otra.
// Caja compartida con turnos OPCIONALES: se puede vender sin turno abierto.
// Las ventas de un turno se determinan por fecha (entre apertura y cierre), no por una columna en Ventas.
//
//   efectivo esperado = fondo inicial + ventas en efectivo (total cobrado, sin cancelar)
//                       - reembolsos en efectivo (ventas ANTERIORES al turno canceladas durante él)
//                       - retiros
//
// IMPORTANTE: este archivo no debe tener imports ni tipos externos: su contenido se copia tal cual
// a main/background.ts para el build empaquetado. Si cambias uno, actualiza el otro.

type ResultadoCaja = { ok: boolean; error?: string; data?: any };

const cajaNum = (v: any) => Number(v || 0);
const cajaR2 = (n: number) => Math.round(n * 100) / 100;

async function cajaUsuarioActivo(prisma: any, id: any) {
  const uid = Number(id);
  if (!uid) return null;
  const u = await prisma.usuarios.findUnique({ where: { id: uid } });
  return u && u.activo ? u : null;
}

async function cajaNombres(prisma: any, ids: any[]) {
  const unicos = Array.from(new Set(ids.filter((x) => !!x).map(Number)));
  const mapa: Record<number, string> = {};
  if (unicos.length) {
    const us = await prisma.usuarios.findMany({ where: { id: { in: unicos } }, select: { id: true, nombre: true } });
    us.forEach((u: any) => (mapa[u.id] = u.nombre));
  }
  return mapa;
}

// Desglose del turno hasta la fecha `hasta` (ahora, si sigue abierto)
async function cajaCalcularResumen(prisma: any, turno: any, hasta: Date) {
  const desde = new Date(turno.abierto_en);
  const ventas = await prisma.ventas.findMany({
    where: { fecha: { gte: desde, lte: hasta } },
    select: { total: true, subtotal: true, descuento_monto: true, metodo_pago: true, estado: true },
  });

  const porMetodo: Record<string, { ventas: number; total: number }> = {
    efectivo: { ventas: 0, total: 0 },
    tarjeta: { ventas: 0, total: 0 },
    transferencia: { ventas: 0, total: 0 },
  };
  let nVentas = 0;
  let totalVentas = 0;
  let descuentos = 0;
  const canceladas = { n: 0, total: 0 };
  for (const v of ventas) {
    if (v.estado === 'cancelada') {
      canceladas.n += 1;
      canceladas.total += cajaNum(v.total);
      continue;
    }
    nVentas += 1;
    totalVentas += cajaNum(v.total);
    descuentos += cajaNum(v.descuento_monto);
    const m = String(v.metodo_pago);
    if (!porMetodo[m]) porMetodo[m] = { ventas: 0, total: 0 };
    porMetodo[m].ventas += 1;
    porMetodo[m].total += cajaNum(v.total);
  }

  // Ventas en efectivo de ANTES del turno que se cancelaron durante él: el dinero salió de la caja
  const reemb = await prisma.ventas.aggregate({
    where: { metodo_pago: 'efectivo', estado: 'cancelada', fecha: { lt: desde }, cancelada_en: { gte: desde, lte: hasta } },
    _sum: { total: true },
  });
  const reembolsos = cajaNum(reemb._sum.total);

  const retirosDb = await prisma.retiros_caja.findMany({ where: { turno_id: turno.id }, orderBy: { fecha: 'asc' } });
  const nombres = await cajaNombres(prisma, retirosDb.map((r: any) => r.usuario_id));
  const retiros = retirosDb.map((r: any) => ({
    id: r.id,
    fecha: r.fecha,
    monto: cajaNum(r.monto),
    concepto: r.concepto,
    usuario_id: r.usuario_id,
    usuario: nombres[r.usuario_id] || null,
  }));
  const totalRetiros = retiros.reduce((s: number, r: any) => s + r.monto, 0);

  const fondo = cajaNum(turno.fondo_inicial);
  return {
    desde,
    hasta,
    fondo_inicial: cajaR2(fondo),
    ventas: { n: nVentas, total: cajaR2(totalVentas), descuentos: cajaR2(descuentos) },
    por_metodo: porMetodo,
    canceladas_en_turno: { n: canceladas.n, total: cajaR2(canceladas.total) },
    reembolsos_efectivo: cajaR2(reembolsos),
    retiros,
    total_retiros: cajaR2(totalRetiros),
    efectivo_esperado: cajaR2(fondo + porMetodo.efectivo.total - reembolsos - totalRetiros),
  };
}

function cajaFormatTurno(t: any, nombres: Record<number, string>) {
  let resumen: any = null;
  if (t.resumen_cierre) {
    try { resumen = JSON.parse(t.resumen_cierre); } catch (e) { resumen = null; }
  }
  return {
    id: t.id,
    estado: t.estado,
    abierto_en: t.abierto_en,
    abierto_por: t.abierto_por,
    abierto_por_nombre: nombres[t.abierto_por] || null,
    fondo_inicial: cajaNum(t.fondo_inicial),
    cerrado_en: t.cerrado_en,
    cerrado_por: t.cerrado_por,
    cerrado_por_nombre: t.cerrado_por ? nombres[t.cerrado_por] || null : null,
    efectivo_esperado: t.efectivo_esperado == null ? null : cajaNum(t.efectivo_esperado),
    efectivo_contado: t.efectivo_contado == null ? null : cajaNum(t.efectivo_contado),
    diferencia: t.diferencia == null ? null : cajaNum(t.diferencia),
    notas: t.notas,
    resumen,
  };
}

// Turno abierto (si lo hay) con su desglose en vivo. data: null si no hay turno abierto.
async function cajaTurnoActual(prisma: any): Promise<ResultadoCaja> {
  const t = await prisma.turnos.findFirst({ where: { estado: 'abierto' }, orderBy: { abierto_en: 'desc' } });
  if (!t) return { ok: true, data: null };
  const nombres = await cajaNombres(prisma, [t.abierto_por]);
  const resumen = await cajaCalcularResumen(prisma, t, new Date());
  return { ok: true, data: { ...cajaFormatTurno(t, nombres), resumen } };
}

async function cajaAbrirTurno(prisma: any, input: any): Promise<ResultadoCaja> {
  const usuario = await cajaUsuarioActivo(prisma, input?.usuario_id);
  if (!usuario) return { ok: false, error: 'Usuario no autorizado' };
  const fondo = input?.fondo_inicial === '' || input?.fondo_inicial == null ? 0 : Number(input.fondo_inicial);
  if (!Number.isFinite(fondo) || fondo < 0) return { ok: false, error: 'El fondo inicial debe ser 0 o más' };

  const abierto = await prisma.turnos.findFirst({ where: { estado: 'abierto' } });
  if (abierto) {
    const n = await cajaNombres(prisma, [abierto.abierto_por]);
    return { ok: false, error: `Ya hay un turno abierto${n[abierto.abierto_por] ? ' por ' + n[abierto.abierto_por] : ''}. Ciérralo antes de abrir otro.` };
  }
  const t = await prisma.turnos.create({
    data: { abierto_en: new Date(), abierto_por: usuario.id, fondo_inicial: cajaR2(fondo), estado: 'abierto' },
  });
  return { ok: true, data: { id: t.id } };
}

async function cajaRegistrarRetiro(prisma: any, input: any): Promise<ResultadoCaja> {
  const usuario = await cajaUsuarioActivo(prisma, input?.usuario_id);
  if (!usuario) return { ok: false, error: 'Usuario no autorizado' };
  const monto = Number(input?.monto);
  const concepto = String(input?.concepto ?? '').trim();
  if (!Number.isFinite(monto) || monto <= 0) return { ok: false, error: 'El monto del retiro debe ser mayor que 0' };
  if (concepto.length < 3) return { ok: false, error: 'Escribe el concepto del retiro (por ejemplo "Pago a proveedor")' };

  const t = await prisma.turnos.findFirst({ where: { estado: 'abierto' } });
  if (!t) return { ok: false, error: 'No hay un turno abierto. Abre un turno para registrar retiros.' };

  const resumen = await cajaCalcularResumen(prisma, t, new Date());
  if (cajaR2(monto) > resumen.efectivo_esperado + 0.004) {
    return { ok: false, error: `No puedes retirar más de lo que hay en caja (${resumen.efectivo_esperado.toFixed(2)}).` };
  }
  const r = await prisma.retiros_caja.create({
    data: { turno_id: t.id, fecha: new Date(), monto: cajaR2(monto), concepto, usuario_id: usuario.id },
  });
  return { ok: true, data: { id: r.id } };
}

async function cajaCerrarTurno(prisma: any, input: any): Promise<ResultadoCaja> {
  const usuario = await cajaUsuarioActivo(prisma, input?.usuario_id);
  if (!usuario) return { ok: false, error: 'Usuario no autorizado' };
  const contado = Number(input?.efectivo_contado);
  if (input?.efectivo_contado === '' || input?.efectivo_contado == null || !Number.isFinite(contado) || contado < 0) {
    return { ok: false, error: 'Escribe el efectivo que contaste en caja (0 o más)' };
  }
  const notas = String(input?.notas ?? '').trim() || null;

  const t = await prisma.turnos.findFirst({ where: { estado: 'abierto' } });
  if (!t) return { ok: false, error: 'No hay un turno abierto' };

  const ahora = new Date();
  const resumen = await cajaCalcularResumen(prisma, t, ahora);
  const diferencia = cajaR2(contado - resumen.efectivo_esperado);

  // updateMany con estado=abierto evita cerrar dos veces si llegan dos peticiones a la vez
  const upd = await prisma.turnos.updateMany({
    where: { id: t.id, estado: 'abierto' },
    data: {
      estado: 'cerrado',
      cerrado_en: ahora,
      cerrado_por: usuario.id,
      efectivo_esperado: resumen.efectivo_esperado,
      efectivo_contado: cajaR2(contado),
      diferencia,
      notas,
      resumen_cierre: JSON.stringify(resumen),
    },
  });
  if (upd.count === 0) return { ok: false, error: 'El turno ya estaba cerrado' };

  const nombres = await cajaNombres(prisma, [t.abierto_por, usuario.id]);
  const cerrado = await prisma.turnos.findUnique({ where: { id: t.id } });
  return { ok: true, data: cajaFormatTurno(cerrado, nombres) };
}

// Historial de cortes: solo administradores
async function cajaHistorial(prisma: any, input: any): Promise<ResultadoCaja> {
  const usuario = await cajaUsuarioActivo(prisma, input?.usuario_id);
  if (!usuario) return { ok: false, error: 'Usuario no autorizado' };
  if (usuario.rol !== 'admin') return { ok: false, error: 'Solo un administrador puede ver el historial de cortes' };

  const parse = (s: string) => {
    const [y, m, d] = String(s).split('-').map(Number);
    return new Date(y, m - 1, d, 0, 0, 0, 0);
  };
  const hoy = new Date();
  const fin = input?.end ? parse(input.end) : new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate(), 0, 0, 0, 0);
  const ini = input?.start ? parse(input.start) : new Date(fin.getFullYear(), fin.getMonth(), fin.getDate() - 30, 0, 0, 0, 0);
  if (isNaN(ini.getTime()) || isNaN(fin.getTime())) return { ok: false, error: 'Fechas inválidas (YYYY-MM-DD)' };
  if (fin < ini) return { ok: false, error: 'La fecha fin no puede ser anterior a la de inicio' };
  const finExcl = new Date(fin.getFullYear(), fin.getMonth(), fin.getDate() + 1, 0, 0, 0, 0);

  const turnos = await prisma.turnos.findMany({
    where: { estado: 'cerrado', abierto_en: { gte: ini, lt: finExcl } },
    orderBy: { abierto_en: 'desc' },
    take: 200,
  });
  const nombres = await cajaNombres(prisma, turnos.flatMap((t: any) => [t.abierto_por, t.cerrado_por]));
  return { ok: true, data: turnos.map((t: any) => cajaFormatTurno(t, nombres)) };
}

// Redondeo a centavos (mitad hacia arriba) sin el error de coma flotante: 29.995 -> 30.00
function redondearCentavos(n: number): number {
  const x = Number(n);
  if (!Number.isFinite(x)) return 0;
  return Number(Math.round(Number(x.toFixed(8) + 'e2')) + 'e-2');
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
        let categoriaId = undefined as number | undefined;
        if (categoriasCount === 0) {
          const cat = await tmpPrisma.categorias.create({ data: { nombre: 'General', descripcion: 'Categoría por defecto' } });
          categoriaId = cat.id;
          console.log('🌱 Seed: categoria creada', cat.id);
        } else {
          const existCat = await tmpPrisma.categorias.findFirst();
          categoriaId = existCat ? existCat.id : undefined;
        }

        const productosCount = await tmpPrisma.productos.count();
        if (productosCount === 0) {
          console.log('🌱 Seed: creando producto de ejemplo con presentacion');
          const prod = await tmpPrisma.productos.create({ data: {
            nombre: 'Producto de ejemplo', descripcion: 'Producto generado automáticamente', categoria_id: Number(categoriaId || 1), unidad_base: 'pieza', stock_actual: 100, stock_minimo: 0, precio_compra: 0, codigo_barras: null
          }});
          await tmpPrisma.presentaciones_producto.create({ data: {
            producto_id: prod.id, nombre: 'Unidad', unidad: 'pieza', factor_a_base: 1, precio_unitario: 1, codigo_barras: null, activo: true, es_default: true
          }});
        }

        const usuariosCount = await tmpPrisma.usuarios.count();
        if (usuariosCount === 0) {
          console.log('🌱 Seed: creando usuario admin por defecto');
          const pwHash = await bcrypt.hash('admin', 10);
          await tmpPrisma.usuarios.create({ data: { nombre: 'Administrador', usuario: 'admin', password_hash: pwHash, rol: 'admin', activo: true } });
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
  app.quit();
});

// Exponer la ruta de DB si la necesitas en renderer
ipcMain.handle("get-db-path", async () => dbPath);

// Autenticación vía IPC para producción (sin Next API)
ipcMain.handle("auth:login", async (_event, payload: { usuario: string; password: string }) => {
  try {
    const prisma = getPrisma();
    const { usuario, password } = payload || ({} as any);
    if (!usuario || !password) {
      return { ok: false, error: "Parámetros inválidos" };
    }
    const user = await prisma.usuarios.findUnique({ where: { usuario } });
    if (!user) {
      return { ok: false, error: "Usuario o contraseña inválidos" };
    }
    const ok = await bcrypt.compare(password, user.password_hash);
    if (!ok) {
      return { ok: false, error: "Usuario o contraseña inválidos" };
    }
    if (!user.activo) {
      return { ok: false, error: "Usuario desactivado" };
    }
    // Retorna info mínima del usuario
    return {
      ok: true,
      data: {
        id: user.id,
        nombre: user.nombre,
        usuario: user.usuario,
        rol: user.rol,
        activo: user.activo,
      },
    };
  } catch (err) {
    console.error("IPC auth:login error", err);
    return { ok: false, error: (err as any)?.message || "Error interno" };
  }
});
