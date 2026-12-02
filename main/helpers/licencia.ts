import crypto from "crypto";

// Licencias: texto "JABEM1.<datos>.<firma>" firmado con Ed25519. La app solo tiene la llave pública;
// la privada vive con el vendedor (ver herramientas/licencias.js). No depende de Electron.

export const DIAS_PRUEBA = 15;
const DIA = 24 * 60 * 60 * 1000;
const ALFABETO = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"; // sin I, L, O, U: se dicta sin confusiones

export type Licencia = { v: 1; numero: string; cliente: string; equipo: string; fecha: string };
export type Prueba = { inicio: number; visto: number }; // visto = hora más reciente conocida

// Código corto y estable de la computadora, p. ej. 7K3F-9QX2-M4TP
export function codigoDeEquipo(identificador: string): string {
  const hash = crypto.createHash("sha256").update(`jabem:${identificador.trim().toLowerCase()}`).digest();
  let codigo = "";
  for (let i = 0; i < 12; i++) codigo += ALFABETO[hash[i] % 32];
  return codigo.match(/.{4}/g)!.join("-");
}

// Lanza un Error con un mensaje para el usuario si la licencia no sirve en este equipo
export function leerLicencia(texto: string, llavePublica: string, equipo: string): Licencia {
  const partes = String(texto || "").replace(/\s+/g, "").split(".");
  if (partes.length !== 3 || partes[0] !== "JABEM1") throw new Error("El texto no es una licencia de JABEM. Cópialo completo.");
  if (!llavePublica) throw new Error("Esta versión de JABEM se creó sin llave de licencias.");
  const [, datos, firma] = partes;
  let valida = false;
  try {
    const llave = crypto.createPublicKey({ key: Buffer.from(llavePublica, "base64"), format: "der", type: "spki" });
    valida = crypto.verify(null, Buffer.from(`JABEM1.${datos}`), llave, Buffer.from(firma, "base64url"));
  } catch (e) { /* firma o llave ilegible */ }
  if (!valida) throw new Error("La licencia no es auténtica o está incompleta.");
  const licencia = JSON.parse(Buffer.from(datos, "base64url").toString("utf8")) as Licencia;
  if (licencia.equipo !== equipo) throw new Error(`Esta licencia es para otro equipo (${licencia.equipo}). El de aquí es ${equipo}.`);
  return licencia;
}

// Junta los registros guardados de la prueba: manda el inicio más antiguo y la hora más reciente.
// Así no se reinicia borrando un registro ni atrasando el reloj.
export function estadoPrueba(guardados: Array<Prueba | null>, ahora = Date.now()) {
  const validos = guardados.filter((g): g is Prueba => !!g && Number.isFinite(g.inicio) && Number.isFinite(g.visto));
  const inicio = Math.min(ahora, ...validos.map((g) => g.inicio));
  const visto = Math.max(ahora, ...validos.map((g) => g.visto));
  const diasRestantes = Math.max(0, Math.ceil((inicio + DIAS_PRUEBA * DIA - visto) / DIA));
  return { prueba: { inicio, visto }, diasRestantes };
}
