// Respaldos dentro de la app: automáticos y los que pide el administrador desde Configuración.
import fs from "fs";
import path from "path";
import { app, dialog, ipcMain, BrowserWindow, IpcMainInvokeEvent } from "electron";
import { copiarBase, respaldoDiario, revisarRespaldo, reemplazarBase, selloHora } from "./helpers/backups";

const CADA_CUANTO = 4 * 60 * 60 * 1000; // la caja puede quedarse abierta varios días

type Contexto = {
  dbPath: () => string;
  getPrisma: () => any;
  PrismaClient: () => any;
  esAdmin: (event: IpcMainInvokeEvent) => Promise<boolean>;
};

type Estado = { carpetaExtra?: string; ultimo?: string; error?: string; errorExtra?: string };

let ctx: Contexto | null = null;
let enCurso: Promise<void> | null = null;
let restaurando = false;

const carpetaLocal = () => path.join(app.getPath("userData"), "respaldos");
const archivoEstado = () => path.join(app.getPath("userData"), "respaldos.json");

function leerEstado(): Estado {
  try { return JSON.parse(fs.readFileSync(archivoEstado(), "utf8")); } catch (e) { return {}; }
}
function guardarEstado(cambios: Estado) {
  try { fs.writeFileSync(archivoEstado(), JSON.stringify({ ...leerEstado(), ...cambios })); }
  catch (e) { console.error("No se pudo guardar el estado de respaldos:", e); }
}

// Nunca lanza: un respaldo fallido se anota y se muestra, pero no detiene la venta ni el cierre
export function respaldoAutomatico(): Promise<void> {
  if (!ctx || restaurando || !ctx.dbPath() || !fs.existsSync(ctx.dbPath())) return Promise.resolve();
  if (!enCurso) {
    enCurso = (async () => {
      const prisma = ctx!.getPrisma();
      try {
        await respaldoDiario(prisma, carpetaLocal());
        guardarEstado({ ultimo: new Date().toISOString(), error: "" });
      } catch (e: any) {
        console.error("Falló el respaldo automático:", e);
        guardarEstado({ error: String(e?.message || e) });
      }
      const extra = leerEstado().carpetaExtra;
      if (!extra) return;
      try {
        // Si la memoria USB no está, no se crea la carpeta en otro lado
        if (!fs.existsSync(extra)) throw new Error("No se encuentra la carpeta. ¿Está conectada la memoria?");
        await respaldoDiario(prisma, extra);
        guardarEstado({ errorExtra: "" });
      } catch (e: any) {
        console.error("Falló la copia en la carpeta extra:", e);
        guardarEstado({ errorExtra: String(e?.message || e) });
      }
    })().finally(() => { enCurso = null; });
  }
  return enCurso;
}

const estadoActual = () => ({ ...leerEstado(), carpetaLocal: carpetaLocal() });
const ventanaDe = (event: IpcMainInvokeEvent) => BrowserWindow.fromWebContents(event.sender)!;
const FILTRO = [{ name: "Respaldo de JABEM", extensions: ["db"] }];

// Solo administradores. La renderer nunca manda rutas: se eligen en los diálogos del sistema.
function manejar(canal: string, accion: (event: IpcMainInvokeEvent) => Promise<any>) {
  ipcMain.handle(canal, async (event) => {
    try {
      if (!ctx || !(await ctx.esAdmin(event))) return { ok: false, error: "Solo un administrador puede manejar respaldos. Vuelve a iniciar sesión." };
      return { ok: true, data: await accion(event) };
    } catch (e: any) {
      console.error(canal, e);
      return { ok: false, error: e?.message || "Error en el respaldo" };
    }
  });
}

export function iniciarRespaldos(contexto: Contexto) {
  ctx = contexto;

  manejar("respaldo:estado", async () => estadoActual());

  manejar("respaldo:guardar", async (event) => {
    const r = await dialog.showSaveDialog(ventanaDe(event), {
      title: "Guardar una copia",
      defaultPath: path.join(app.getPath("documents"), `jabem-respaldo-${selloHora()}.db`),
      filters: FILTRO,
    });
    if (r.canceled || !r.filePath) return { cancelado: true };
    if (path.resolve(r.filePath).toLowerCase() === path.resolve(ctx!.dbPath()).toLowerCase()) throw new Error("Elige otro nombre: ese es el archivo que usa la app.");
    await copiarBase(ctx!.getPrisma(), r.filePath);
    return { archivo: r.filePath };
  });

  manejar("respaldo:elegir-carpeta", async (event) => {
    const r = await dialog.showOpenDialog(ventanaDe(event), { title: "Carpeta para la segunda copia (memoria USB o nube)", properties: ["openDirectory", "createDirectory"] });
    if (!r.canceled && r.filePaths[0]) {
      guardarEstado({ carpetaExtra: r.filePaths[0], errorExtra: "" });
      await respaldoAutomatico();
    }
    return estadoActual();
  });

  manejar("respaldo:quitar-carpeta", async () => {
    guardarEstado({ carpetaExtra: "", errorExtra: "" });
    return estadoActual();
  });

  manejar("respaldo:restaurar", async (event) => {
    const ventana = ventanaDe(event);
    const r = await dialog.showOpenDialog(ventana, { title: "Elegir respaldo", defaultPath: carpetaLocal(), filters: FILTRO, properties: ["openFile"] });
    if (r.canceled || !r.filePaths[0]) return { cancelado: true };
    const origen = r.filePaths[0];
    if (path.resolve(origen).toLowerCase() === path.resolve(ctx!.dbPath()).toLowerCase()) throw new Error("Ese es el archivo que la app usa ahora, no un respaldo.");

    const resumen = await revisarRespaldo(ctx!.PrismaClient(), origen);
    const confirmar = await dialog.showMessageBox(ventana, {
      type: "warning",
      buttons: ["Cancelar", "Restaurar y reiniciar"],
      defaultId: 0,
      cancelId: 0,
      message: "¿Reemplazar toda la información actual con este respaldo?",
      detail: [
        path.basename(origen),
        `Productos: ${resumen.productos}`,
        `Ventas: ${resumen.ventas}`,
        `Última venta: ${resumen.ultimaVenta ? resumen.ultimaVenta.toLocaleString("es-MX") : "ninguna"}`,
        "",
        "Lo que se registró después de este respaldo dejará de verse. Antes se guarda una copia de la información actual.",
      ].join("\n"),
    });
    if (confirmar.response !== 1) return { cancelado: true };

    await (enCurso || Promise.resolve());
    const prisma = ctx!.getPrisma();
    await copiarBase(prisma, path.join(carpetaLocal(), `jabem-antes-de-restaurar-${selloHora()}.db`));
    restaurando = true;
    try {
      await prisma.$disconnect();
      reemplazarBase(ctx!.dbPath(), origen);
    } catch (e) {
      restaurando = false;
      throw new Error("No se pudo restaurar; tu información sigue como estaba. Cierra la app e inténtalo de nuevo.");
    }
    app.relaunch(); // al arrancar se aplican las migraciones que le falten al respaldo
    app.exit(0);
    return {};
  });

  respaldoAutomatico();
  setInterval(respaldoAutomatico, CADA_CUANTO);
}
