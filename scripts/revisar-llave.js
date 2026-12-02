// Impide crear un instalador sin llave de licencias: ningún cliente podría activarlo.
const fs = require("fs");
const path = require("path");

const archivo = path.join(__dirname, "..", "main", "helpers", "llave-publica.ts");
if (!/LLAVE_PUBLICA = "[A-Za-z0-9+/=]{40,}"/.test(fs.readFileSync(archivo, "utf8"))) {
  console.error("Falta la llave de licencias. Ejecuta primero (una sola vez): npm run licencia:llave");
  process.exit(1);
}
