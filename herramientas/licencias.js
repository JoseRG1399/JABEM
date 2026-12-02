// Generador de licencias de JABEM. Es solo para el vendedor: no va dentro del instalador.
//   npm run licencia:llave   (una sola vez) crea tu llave privada cifrada con tu frase
//   npm run licencia:nueva   crea la licencia de un cliente
// La llave privada se guarda FUERA del proyecto, en <tu usuario>\JABEM-llaves.
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const readline = require("readline");

const MINIMO_FRASE = 20;
const SCRYPT = { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };

const argumento = (nombre, porDefecto) => {
  const i = process.argv.indexOf(nombre);
  return i > -1 ? path.resolve(process.argv[i + 1]) : porDefecto;
};
const carpeta = argumento("--carpeta", path.join(os.homedir(), "JABEM-llaves"));
const archivoPublica = argumento("--publica", path.join(__dirname, "..", "main", "helpers", "llave-publica.ts"));
const archivoLlave = path.join(carpeta, "jabem-privada.llave");

// Preguntas en consola; las frases no se muestran al escribirlas
let entrada = null; // respuestas por tubería (pruebas)
async function preguntar(texto, oculto = false) {
  if (!process.stdin.isTTY) {
    if (!entrada) entrada = fs.readFileSync(0, "utf8").split(/\r?\n/);
    process.stdout.write(`${texto}\n`);
    return (entrada.shift() || "").trim();
  }
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  const respuesta = await new Promise((listo) => {
    rl.question(texto, listo);
    if (oculto) rl._writeToOutput = () => {};
  });
  rl.close();
  if (oculto) process.stdout.write("\n");
  return respuesta.trim();
}

const claveDeFrase = (frase, sal) => crypto.scryptSync(frase.normalize("NFC"), sal, 32, SCRYPT);

async function crearLlave() {
  if (fs.existsSync(archivoLlave)) {
    throw new Error(`Ya existe una llave en ${archivoLlave}. No se reemplaza: perderías la posibilidad de renovar licencias vendidas.`);
  }
  console.log(`Elige tu frase: mínimo ${MINIMO_FRASE} caracteres, idealmente 6 palabras al azar. Si la olvidas, no hay recuperación.`);
  const frase = await preguntar("Frase: ", true);
  if (frase.length < MINIMO_FRASE) throw new Error(`La frase es muy corta (mínimo ${MINIMO_FRASE} caracteres).`);
  if ((await preguntar("Repite la frase: ", true)) !== frase) throw new Error("Las frases no coinciden.");

  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const sal = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const cifrador = crypto.createCipheriv("aes-256-gcm", claveDeFrase(frase, sal), iv);
  const datos = Buffer.concat([cifrador.update(privateKey.export({ type: "pkcs8", format: "der" })), cifrador.final()]);
  const publica = publicKey.export({ type: "spki", format: "der" }).toString("base64");

  fs.mkdirSync(carpeta, { recursive: true });
  const b64 = (b) => b.toString("base64");
  fs.writeFileSync(archivoLlave, JSON.stringify({ v: 1, sal: b64(sal), iv: b64(iv), tag: b64(cifrador.getAuthTag()), datos: b64(datos), publica }, null, 2), { flag: "wx" });

  const actual = fs.readFileSync(archivoPublica, "utf8");
  const nuevo = actual.replace(/export const LLAVE_PUBLICA = "[^"]*";/, `export const LLAVE_PUBLICA = "${publica}";`);
  if (nuevo === actual) throw new Error(`No se pudo escribir la llave pública en ${archivoPublica}`);
  fs.writeFileSync(archivoPublica, nuevo);

  console.log(`\nLlave privada: ${archivoLlave}`);
  console.log("Cópiala en dos memorias USB. Sin ese archivo y tu frase no podrás crear licencias.");
  console.log(`Llave pública escrita en: ${archivoPublica}`);
}

async function abrirLlave() {
  if (!fs.existsSync(archivoLlave)) throw new Error("Todavía no hay llave. Ejecuta primero: npm run licencia:llave");
  const g = JSON.parse(fs.readFileSync(archivoLlave, "utf8"));
  const de = (s) => Buffer.from(s, "base64");
  const frase = await preguntar("Tu frase: ", true);
  try {
    const descifrador = crypto.createDecipheriv("aes-256-gcm", claveDeFrase(frase, de(g.sal)), de(g.iv));
    descifrador.setAuthTag(de(g.tag));
    const der = Buffer.concat([descifrador.update(de(g.datos)), descifrador.final()]);
    return crypto.createPrivateKey({ key: der, format: "der", type: "pkcs8" });
  } catch (e) {
    throw new Error("Frase incorrecta.");
  }
}

async function nuevaLicencia() {
  const privada = await abrirLlave();
  const cliente = await preguntar("Nombre del cliente o negocio: ");
  if (!cliente) throw new Error("Falta el nombre del cliente.");
  const equipo = (await preguntar("Código de equipo: ")).toUpperCase().replace(/[^0-9A-Z]/g, "").match(/.{1,4}/g)?.join("-") || "";
  if (!/^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/.test(equipo)) throw new Error("El código de equipo debe tener 12 caracteres.");

  const fecha = new Date().toISOString().slice(0, 10);
  const numero = `${fecha.replace(/-/g, "")}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
  const datos = Buffer.from(JSON.stringify({ v: 1, numero, cliente, equipo, fecha })).toString("base64url");
  const firma = crypto.sign(null, Buffer.from(`JABEM1.${datos}`), privada).toString("base64url");
  const licencia = `JABEM1.${datos}.${firma}`;

  const dirLicencias = path.join(carpeta, "licencias");
  fs.mkdirSync(dirLicencias, { recursive: true });
  const archivo = path.join(dirLicencias, `${numero}.lic`);
  fs.writeFileSync(archivo, licencia);
  const celda = (s) => `"${String(s).replace(/"/g, '""')}"`;
  fs.appendFileSync(path.join(carpeta, "registro.csv"), [numero, fecha, cliente, equipo].map(celda).join(",") + "\n");

  console.log(`\nLicencia ${numero} para ${cliente}\nArchivo: ${archivo}\n\n${licencia}\n`);
}

const comando = process.argv[2];
const accion = { "crear-llave": crearLlave, nueva: nuevaLicencia }[comando];
if (!accion) {
  console.log("Uso: node herramientas/licencias.js crear-llave | nueva");
  process.exit(1);
}
accion().catch((e) => {
  console.error(`\n${e.message}`);
  process.exit(1);
});
