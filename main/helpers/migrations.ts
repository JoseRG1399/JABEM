import fs from "fs";
import path from "path";
import crypto from "crypto";

// Ejecutor de migraciones SQL para la base SQLite del usuario (equivalente a `prisma migrate deploy`).
//
// Reglas (existen para no perder datos de ventas):
//  - Solo aplica migraciones que NO estén registradas en _prisma_migrations, en orden por nombre.
//  - Cada migración corre en UNA transacción: o se aplica completa o no cambia nada.
//  - Si la base ya tiene tablas pero no tiene historial (_prisma_migrations), NO hace nada: no se
//    puede saber qué migraciones aplicó. Quedan los parches de esquema de background.ts.
//  - Antes de aplicar algo en una base existente guarda un respaldo (se conservan los 3 últimos).
//  - "duplicate column" / "already exists" se toleran (la base ya tenía ese cambio por un parche).
//  - Registra cada migración con el mismo formato que Prisma, así `prisma migrate deploy` sigue funcionando.

type Logger = { log: (...a: any[]) => void; warn: (...a: any[]) => void; error: (...a: any[]) => void };

export type ResultadoMigraciones = { aplicadas: string[]; omitida?: string; respaldo?: string };

const DDL_HISTORIAL = `CREATE TABLE IF NOT EXISTS "_prisma_migrations" (
    "id"                    TEXT PRIMARY KEY NOT NULL,
    "checksum"              TEXT NOT NULL,
    "finished_at"           DATETIME,
    "migration_name"        TEXT NOT NULL,
    "logs"                  TEXT,
    "rolled_back_at"        DATETIME,
    "started_at"            DATETIME NOT NULL DEFAULT current_timestamp,
    "applied_steps_count"   INTEGER UNSIGNED NOT NULL DEFAULT 0
)`;

const YA_EXISTENTE = /duplicate column name|already exists/i;

// Divide un script SQL en sentencias (sin comentarios de línea). Las migraciones de Prisma no llevan
// ";" dentro de cadenas de texto, por eso basta partir por ";".
export function dividirSentencias(sql: string): string[] {
  return sql
    .split(/\r?\n/)
    .filter((l) => !l.trim().startsWith("--"))
    .join("\n")
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function respaldarBase(dbPath: string, log: Logger = console): string | undefined {
  try {
    if (!fs.existsSync(dbPath) || fs.statSync(dbPath).size === 0) return undefined;
    const t = new Date();
    const p = (n: number) => String(n).padStart(2, "0");
    const sello = `${t.getFullYear()}${p(t.getMonth() + 1)}${p(t.getDate())}-${p(t.getHours())}${p(t.getMinutes())}${p(t.getSeconds())}`;
    const destino = `${dbPath}.bak-${sello}`;
    fs.copyFileSync(dbPath, destino);

    const dir = path.dirname(dbPath);
    const prefijo = `${path.basename(dbPath)}.bak-`;
    const viejos = fs.readdirSync(dir).filter((f) => f.startsWith(prefijo)).sort();
    for (const f of viejos.slice(0, Math.max(0, viejos.length - 3))) {
      try { fs.unlinkSync(path.join(dir, f)); } catch (e) { /* ignorar */ }
    }
    return destino;
  } catch (e) {
    log.warn("No se pudo crear el respaldo previo a las migraciones:", e);
    return undefined;
  }
}

export async function aplicarMigracionesPendientes(opts: {
  PrismaClient: any; // constructor de @prisma/client (lo carga quien llama, no se empaqueta aquí)
  dbPath: string;
  migrationsDir: string;
  esPrimeraVez?: boolean; // base recién copiada de la semilla: no hace falta respaldo
  log?: Logger;
}): Promise<ResultadoMigraciones> {
  const log = opts.log || console;
  const resultado: ResultadoMigraciones = { aplicadas: [] };
  const url = `file:${opts.dbPath.replace(/\\/g, "/")}`;
  const prisma = new opts.PrismaClient({ datasources: { db: { url } } });

  try {
    const tablas: any[] = await prisma.$queryRawUnsafe(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
    );
    const nombres = new Set(tablas.map((t) => String(t.name)));

    if (!nombres.has("_prisma_migrations")) {
      if (nombres.size > 0) {
        resultado.omitida = "la base tiene tablas pero no historial de migraciones (_prisma_migrations)";
        log.warn("Migraciones omitidas:", resultado.omitida, "- se usan los parches de esquema.");
        return resultado;
      }
      await prisma.$executeRawUnsafe(DDL_HISTORIAL); // base vacía: se crea el historial y se aplica todo
    }

    const filas: any[] = await prisma.$queryRawUnsafe(
      "SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL"
    );
    const aplicadas = new Set(filas.map((f) => String(f.migration_name)));

    const pendientes = fs
      .readdirSync(opts.migrationsDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort()
      .filter((n) => !aplicadas.has(n) && fs.existsSync(path.join(opts.migrationsDir, n, "migration.sql")));

    if (pendientes.length === 0) return resultado;

    if (!opts.esPrimeraVez) resultado.respaldo = respaldarBase(opts.dbPath, log);

    for (const nombre of pendientes) {
      const sql = fs.readFileSync(path.join(opts.migrationsDir, nombre, "migration.sql"), "utf8");
      // Prisma calcula el checksum sobre el texto con saltos LF (en Windows, git puede convertirlos a CRLF)
      const checksum = crypto.createHash("sha256").update(sql.split("\r\n").join("\n")).digest("hex");
      const sentencias = dividirSentencias(sql);
      log.log(`🔁 Aplicando migración ${nombre} (${sentencias.length} sentencias)`);

      await prisma.$transaction(
        async (tx: any) => {
          for (const st of sentencias) {
            try {
              await tx.$executeRawUnsafe(st);
            } catch (e: any) {
              if (YA_EXISTENTE.test(String(e && e.message))) {
                log.warn("  ya existía, se omite:", st.replace(/\s+/g, " ").slice(0, 80));
                continue;
              }
              throw e;
            }
          }
          const ahora = Date.now();
          await tx.$executeRawUnsafe(
            'INSERT INTO "_prisma_migrations" ("id","checksum","finished_at","migration_name","started_at","applied_steps_count") VALUES (?,?,?,?,?,?)',
            crypto.randomUUID(), checksum, ahora, nombre, ahora, sentencias.length
          );
        },
        { timeout: 60000, maxWait: 15000 }
      );
      resultado.aplicadas.push(nombre);
    }
    return resultado;
  } finally {
    await prisma.$disconnect().catch(() => undefined);
  }
}
