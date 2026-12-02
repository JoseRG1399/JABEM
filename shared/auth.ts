// Autenticación y política de contraseñas. Fuente ÚNICA: la usan main/background.ts y la Next API de desarrollo.
// bcrypt llega por parámetro (compare/hash) para que este archivo no importe nada externo.

export type ResultadoAuth = { ok: boolean; error?: string; status?: number; credenciales?: boolean; data?: any };

// Claves que se usaron como valor inicial o que son triviales: nunca se aceptan como contraseña nueva,
// y quien entra con una de ellas debe cambiarla antes de usar el sistema.
const CLAVES_DEBILES = ['admin', 'admin123', 'password', '12345678', '123456789', 'contraseña', 'jabem', 'jabem123'];
export const MIN_PASSWORD = 8;

export function validarPasswordNueva(nueva: any, opts: { actual?: string; usuario?: string } = {}): string | null {
  const pw = String(nueva ?? '');
  if (pw.length < MIN_PASSWORD) return `La contraseña debe tener al menos ${MIN_PASSWORD} caracteres`;
  if (CLAVES_DEBILES.includes(pw.toLowerCase())) return 'Esa contraseña es demasiado común. Elige otra.';
  if (opts.usuario && pw.toLowerCase() === String(opts.usuario).toLowerCase()) return 'La contraseña no puede ser igual al usuario';
  if (opts.actual !== undefined && pw === opts.actual) return 'La contraseña nueva debe ser distinta de la actual';
  return null;
}

// Verifica usuario y contraseña. `credenciales: true` indica fallo de credenciales (para el límite de intentos).
export async function autenticar(
  prisma: any,
  compare: (pw: string, hash: string) => Promise<boolean>,
  input: any
): Promise<ResultadoAuth> {
  const usuario = String(input?.usuario ?? '').trim();
  const password = String(input?.password ?? '');
  if (!usuario || !password) return { ok: false, status: 400, error: 'Usuario y contraseña requeridos' };

  const user = await prisma.usuarios.findUnique({ where: { usuario } });
  if (!user) return { ok: false, status: 401, credenciales: true, error: 'Usuario o contraseña inválidos' };
  if (!(await compare(password, user.password_hash))) {
    return { ok: false, status: 401, credenciales: true, error: 'Usuario o contraseña inválidos' };
  }
  if (!user.activo) return { ok: false, status: 403, error: 'Usuario desactivado' };

  // Debe cambiarla si así está marcado, o si entró con una clave por defecto/trivial (instalaciones anteriores)
  const debeCambiar = Boolean(user.debe_cambiar_password) || CLAVES_DEBILES.includes(password.toLowerCase());
  return {
    ok: true,
    data: { id: user.id, nombre: user.nombre, usuario: user.usuario, rol: user.rol, activo: user.activo, debe_cambiar_password: debeCambiar },
  };
}

// Cambio de contraseña del propio usuario: exige la actual y aplica la política.
export async function cambiarPassword(
  prisma: any,
  compare: (pw: string, hash: string) => Promise<boolean>,
  hash: (pw: string) => Promise<string>,
  input: any
): Promise<ResultadoAuth> {
  const id = Number(input?.id);
  const actual = String(input?.actual ?? '');
  const nueva = String(input?.nueva ?? '');
  if (!id) return { ok: false, status: 400, error: 'Usuario no identificado' };
  if (!actual || !nueva) return { ok: false, status: 400, error: 'Escribe la contraseña actual y la nueva' };

  const user = await prisma.usuarios.findUnique({ where: { id } });
  if (!user || !user.activo) return { ok: false, status: 403, error: 'Usuario no autorizado' };
  if (!(await compare(actual, user.password_hash))) return { ok: false, status: 401, error: 'La contraseña actual no es correcta' };

  const problema = validarPasswordNueva(nueva, { actual, usuario: user.usuario });
  if (problema) return { ok: false, status: 400, error: problema };

  await prisma.usuarios.update({ where: { id }, data: { password_hash: await hash(nueva), debe_cambiar_password: false } });
  return { ok: true, data: { id } };
}
