import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { cambiarPassword } from '../../../../shared/auth';

const prisma = new PrismaClient();

// Solo desarrollo (en la app empaquetada el cambio pasa por IPC y la identidad sale de la sesión).
// Aquí no hay sesión: el usuario se identifica por nombre y debe acreditar su contraseña actual.
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método no permitido' });
  }
  try {
    const { usuario, actual, nueva } = req.body || {};
    const user = await prisma.usuarios.findUnique({ where: { usuario: String(usuario || '') } });
    if (!user) return res.status(401).json({ error: 'La contraseña actual no es correcta' });
    const r = await cambiarPassword(prisma, (pw, h) => bcrypt.compare(pw, h), (pw) => bcrypt.hash(pw, 10), { id: user.id, actual, nueva });
    if (!r.ok) return res.status(r.status || 400).json({ error: r.error });
    return res.status(200).json({ ok: true, data: r.data });
  } catch (error) {
    return res.status(500).json({ error: 'Error interno' });
  }
}
