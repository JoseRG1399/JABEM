// Gestión de usuarios. Fuente ÚNICA: la usan main/background.ts y la Next API de desarrollo.
// Importante: bcrypt se recibe por parámetro (hash) para que este archivo no importe nada externo.
import { validarPasswordNueva } from './auth';

export type ResultadoUsuarios = { ok: boolean; error?: string; status?: number; data?: any };

const fallo = (error: string, status = 400): ResultadoUsuarios => ({ ok: false, error, status });
const ROLES = ['admin', 'vendedor'];

export async function crearUsuario(prisma: any, hash: (pw: string) => Promise<string>, input: any): Promise<ResultadoUsuarios> {
  const { nombre, usuario, password, rol } = input || {};
  if (!nombre || !usuario || !password || !rol) return fallo('Faltan campos requeridos');
  if (!ROLES.includes(rol)) return fallo('Rol inválido');
  const problema = validarPasswordNueva(password, { usuario });
  if (problema) return fallo(problema);
  try {
    const password_hash = await hash(String(password));
    const nuevo = await prisma.usuarios.create({
      data: { nombre: String(nombre).trim(), usuario: String(usuario).trim(), password_hash, rol, activo: true, debe_cambiar_password: true }, // la clave que fija el admin es temporal
    });
    return { ok: true, data: { id: nuevo.id } };
  } catch (e: any) {
    if (e && e.code === 'P2002') return fallo('El nombre de usuario ya existe', 409);
    throw e;
  }
}

export async function actualizarUsuario(prisma: any, input: any): Promise<ResultadoUsuarios> {
  const { id, nombre, usuario, rol, activo } = input || {};
  if (!id || !nombre || !usuario || !rol) return fallo('Faltan campos requeridos');
  if (!ROLES.includes(rol)) return fallo('Rol inválido');

  const objetivo = await prisma.usuarios.findUnique({ where: { id: Number(id) } });
  if (!objetivo) return fallo('Usuario no encontrado', 404);
  // No permitir quedarse sin ningún administrador activo (degradar o desactivar al último)
  const dejaDeSerAdminActivo = objetivo.rol === 'admin' && objetivo.activo && (rol !== 'admin' || activo === false);
  if (dejaDeSerAdminActivo) {
    const otros = await prisma.usuarios.count({ where: { rol: 'admin', activo: true, id: { not: Number(id) } } });
    if (otros === 0) return fallo('Debe quedar al menos un administrador activo');
  }
  try {
    await prisma.usuarios.update({
      where: { id: Number(id) },
      data: { nombre: String(nombre).trim(), usuario: String(usuario).trim(), rol, ...(activo !== undefined ? { activo: Boolean(activo) } : {}) },
    });
    return { ok: true, data: { id } };
  } catch (e: any) {
    if (e && e.code === 'P2002') return fallo('El nombre de usuario ya existe', 409);
    throw e;
  }
}

export async function eliminarUsuario(prisma: any, input: any): Promise<ResultadoUsuarios> {
  const { id } = input || {};
  if (!id) return fallo('ID requerido');
  const objetivo = await prisma.usuarios.findUnique({ where: { id: Number(id) } });
  if (!objetivo) return fallo('Usuario no encontrado', 404);
  if (objetivo.rol === 'admin') {
    const admins = await prisma.usuarios.count({ where: { rol: 'admin', activo: true, id: { not: Number(id) } } });
    if (admins === 0) return fallo('No se puede eliminar al único administrador');
  }
  const ventasUsuario = await prisma.ventas.count({ where: { usuario_id: Number(id) } });
  if (ventasUsuario > 0) return fallo('El usuario tiene ventas registradas y no puede eliminarse. Desactívelo en su lugar.');
  await prisma.usuarios.delete({ where: { id: Number(id) } });
  return { ok: true, data: { id } };
}
