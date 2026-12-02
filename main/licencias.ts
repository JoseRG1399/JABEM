// Licencia dentro de la app: dónde se guarda, cuánto queda de prueba y si se puede vender.
// Se guarda fuera de la base de datos para que un respaldo restaurado en otro equipo no la lleve.
import fs from "fs";
import os from "os";
import path from "path";
import crypto from "crypto";
import { execFileSync } from "child_process";
import { app, ipcMain } from "electron";
import { codigoDeEquipo, estadoPrueba, leerLicencia, Prueba } from "./helpers/licencia";
import { LLAVE_PUBLICA } from "./helpers/llave-publica";

export type EstadoLicencia = {
  tipo: "activada" | "prueba" | "vencida";
  equipo: string;
  diasRestantes: number;
  cliente?: string;
  numero?: string;
};

const archivoLicencia = () => path.join(app.getPath("userData"), "licencia.lic");
const archivoPrueba = () => path.join(app.getPath("userData"), "prueba.json");

const reg = (args: string[]) => execFileSync("reg", args, { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });

let equipoCache = "";
function equipo(): string {
  if (!equipoCache) {
    let id = os.hostname(); // solo fuera de Windows (desarrollo)
    if (process.platform === "win32") {
      const salida = reg(["query", "HKLM\\SOFTWARE\\Microsoft\\Cryptography", "/v", "MachineGuid", "/reg:64"]);
      const guid = salida.match(/MachineGuid\s+REG_SZ\s+(\S+)/);
      if (!guid) throw new Error("No se pudo identificar este equipo.");
      id = guid[1];
    }
    equipoCache = codigoDeEquipo(id);
  }
  return equipoCache;
}

// Segundo registro de la prueba (además del archivo), uno por carpeta de datos
const CLAVE_REG = "HKCU\\Software\\JABEM";
const valorReg = () => crypto.createHash("sha256").update(app.getPath("userData").toLowerCase()).digest("hex").slice(0, 16);

const parsear = (texto: string): Prueba | null => {
  const [inicio, visto] = texto.trim().split(",").map(Number);
  return inicio > 0 && visto > 0 ? { inicio, visto } : null;
};

function diasDePrueba(): number {
  const guardados: Array<Prueba | null> = [];
  try { guardados.push(parsear(fs.readFileSync(archivoPrueba(), "utf8"))); } catch (e) { /* primera vez */ }
  if (process.platform === "win32") {
    try {
      const m = reg(["query", CLAVE_REG, "/v", valorReg()]).match(/REG_SZ\s+(\S+)/);
      if (m) guardados.push(parsear(m[1]));
    } catch (e) { /* primera vez */ }
  }
  const { prueba, diasRestantes } = estadoPrueba(guardados);
  const texto = `${prueba.inicio},${prueba.visto}`;
  try { fs.writeFileSync(archivoPrueba(), texto); } catch (e) { console.error("No se pudo guardar la prueba:", e); }
  if (process.platform === "win32") {
    try { reg(["add", CLAVE_REG, "/v", valorReg(), "/d", texto, "/f"]); } catch (e) { console.error("No se pudo registrar la prueba:", e); }
  }
  return diasRestantes;
}

export function estadoLicencia(): EstadoLicencia {
  const codigo = equipo();
  try {
    const l = leerLicencia(fs.readFileSync(archivoLicencia(), "utf8"), LLAVE_PUBLICA, codigo);
    return { tipo: "activada", equipo: codigo, diasRestantes: 0, cliente: l.cliente, numero: l.numero };
  } catch (e) { /* sin licencia válida: cuenta la prueba */ }
  const diasRestantes = diasDePrueba();
  return { tipo: diasRestantes > 0 ? "prueba" : "vencida", equipo: codigo, diasRestantes };
}

// null = se puede vender; si no, el motivo para mostrar
export function motivoSinVentas(): string | null {
  return estadoLicencia().tipo === "vencida"
    ? "La prueba terminó. Activa tu licencia en Configuración → Licencia para seguir vendiendo."
    : null;
}

// No piden sesión: una licencia firmada es su propia autorización y se puede activar desde el inicio
export function iniciarLicencias() {
  const responder = (accion: () => any) => {
    try { return { ok: true, data: accion() }; }
    catch (e: any) { return { ok: false, error: e?.message || "Error de licencia" }; }
  };
  ipcMain.handle("licencia:estado", () => responder(estadoLicencia));
  ipcMain.handle("licencia:activar", (_event, texto: unknown) =>
    responder(() => {
      const limpio = String(texto || "").slice(0, 5000).replace(/\s+/g, "");
      leerLicencia(limpio, LLAVE_PUBLICA, equipo()); // no se guarda si no sirve
      fs.writeFileSync(archivoLicencia(), limpio);
      return estadoLicencia();
    })
  );
}
