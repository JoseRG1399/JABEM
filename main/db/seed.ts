// Datos iniciales de una instalación nueva: solo lo necesario para entrar y configurar la tienda.
// No agregar productos ni ventas de ejemplo: esta base viaja dentro del instalador.
import { PrismaClient, Rol } from "@prisma/client";
import bcrypt from "bcryptjs";

const prisma = new PrismaClient();

async function main() {
  // Usuario admin por defecto
  const password_hash = await bcrypt.hash("admin123", 10);
  await prisma.usuarios.upsert({
    where: { usuario: "admin" },
    update: {},
    create: {
      nombre: "Administrador",
      usuario: "admin",
      password_hash,
      rol: Rol.admin,
      activo: true,
      debe_cambiar_password: true, // clave inicial temporal: se obliga a cambiarla en el primer inicio de sesión
    },
  });

  // Datos de la tienda: se editan en Configuración
  await prisma.configuracion.upsert({
    where: { id: 1 },
    update: {},
    create: {
      nombre_empresa: "Mi Tienda",
      logo: "",
      direccion: "",
      telefono: "",
      rfc: null,
      moneda: "MXN",
    },
  });

  // Una categoría para poder dar de alta el primer producto
  if ((await prisma.categorias.count()) === 0) {
    await prisma.categorias.create({ data: { nombre: "General", descripcion: "Categoría por defecto" } });
  }
}

main()
  .then(async () => {
    console.log("Seed listo ✅");
    await prisma.$disconnect();
  })
  .catch(async (e) => {
    console.error(e);
    await prisma.$disconnect();
    process.exit(1);
  });
