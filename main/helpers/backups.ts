import fs from "fs";
import path from "path";

// Respaldos de la base SQLite. No depende de Electron: recibe Prisma y las rutas por parámetro.
//  - Automático: un archivo por día (el del día se va actualizando); se conservan los últimos 30.
//  - La copia se hace con VACUUM INTO: queda completa y consistente aunque la app esté en uso.
//  - Restaurar valida el archivo y antes guarda la base actual, para poder deshacer.

export const DIAS_A_CONSERVAR = 30;
const PATRON_AUTO = /^jabem-auto-\d{8}\.db$/;
const TABLAS_NECESARIAS = ["Usuarios", "Configuracion", "Productos", "Ventas", "Detalle_venta"];

export type ResumenRespaldo = { productos: number; ventas: number; ultimaVenta: Date | null };

const p2 = (n: number) => String(n).padStart(2, "0");
export const selloDia = (t = new Date()) => `${t.getFullYear()}${p2(t.getMonth() + 1)}${p2(t.getDate())}`;
export const selloHora = (t = new Date()) => `${selloDia(t)}-${p2(t.getHours())}${p2(t.getMinutes())}${p2(t.getSeconds())}`;

// Escribe una copia en `destino` (lo reemplaza solo cuando la copia nueva ya está completa)
export async function copiarBase(prisma: any, destino: string): Promise<void> {
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  const temporal = `${destino}.tmp-${process.pid}-${Date.now()}`;
  try {
    await prisma.$executeRawUnsafe(`VACUUM INTO '${temporal.replace(/'/g, "''")}'`);
    fs.renameSync(temporal, destino);
  } finally {
    if (fs.existsSync(temporal)) fs.unlinkSync(temporal);
  }
}

export async function respaldoDiario(prisma: any, carpeta: string, ahora = new Date()): Promise<string> {
  const destino = path.join(carpeta, `jabem-auto-${selloDia(ahora)}.db`);
  await copiarBase(prisma, destino);
  const automaticos = fs.readdirSync(carpeta).filter((f) => PATRON_AUTO.test(f)).sort();
  for (const viejo of automaticos.slice(0, Math.max(0, automaticos.length - DIAS_A_CONSERVAR))) {
    try { fs.unlinkSync(path.join(carpeta, viejo)); } catch (e) { /* se intenta en el siguiente */ }
  }
  return destino;
}

// Comprueba que el archivo sea una base de JABEM sana. Lanza un Error con un mensaje para el usuario.
export async function revisarRespaldo(PrismaClient: any, archivo: string): Promise<ResumenRespaldo> {
  const noEs = new Error("Ese archivo no es un respaldo de JABEM o está dañado.");
  const cabecera = Buffer.alloc(16);
  const fd = fs.openSync(archivo, "r");
  try { fs.readSync(fd, cabecera, 0, 16, 0); } finally { fs.closeSync(fd); }
  if (cabecera.toString("latin1", 0, 15) !== "SQLite format 3") throw noEs;

  const prisma = new PrismaClient({ datasources: { db: { url: `file:${archivo.replace(/\\/g, "/")}` } } });
  try {
    const revision: any[] = await prisma.$queryRawUnsafe("PRAGMA quick_check");
    if (String(Object.values(revision[0] || {})[0]) !== "ok") throw noEs;
    const tablas: any[] = await prisma.$queryRawUnsafe("SELECT name FROM sqlite_master WHERE type='table'");
    const nombres = new Set(tablas.map((t) => String(t.name)));
    if (!TABLAS_NECESARIAS.every((t) => nombres.has(t))) throw noEs;
    // SQL directo: un respaldo de una versión anterior puede no tener las columnas más nuevas
    const contar = async (tabla: string) => Number((await prisma.$queryRawUnsafe(`SELECT COUNT(*) AS n FROM "${tabla}"`) as any[])[0].n);
    const ultima: any[] = await prisma.$queryRawUnsafe('SELECT MAX(fecha) AS f FROM "Ventas"');
    const f = ultima[0]?.f;
    return {
      productos: await contar("Productos"),
      ventas: await contar("Ventas"),
      ultimaVenta: f == null ? null : new Date(typeof f === "string" ? f : Number(f)),
    };
  } catch (e) {
    throw noEs;
  } finally {
    await prisma.$disconnect().catch(() => undefined);
  }
}

// Reemplaza la base. Quien llama debe haber cerrado antes todas las conexiones a `dbPath`.
export function reemplazarBase(dbPath: string, origen: string): void {
  const temporal = `${dbPath}.restaurando`;
  fs.copyFileSync(origen, temporal);
  for (const sufijo of ["-journal", "-wal", "-shm"]) fs.rmSync(`${dbPath}${sufijo}`, { force: true });
  fs.renameSync(temporal, dbPath);
}
