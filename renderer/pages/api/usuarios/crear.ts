import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { crearUsuario } from '../../../../shared/usuarios';

const prisma = new PrismaClient();

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método no permitido' });
  }
  try {
    const r = await crearUsuario(prisma, (pw) => bcrypt.hash(pw, 10), req.body);
    if (!r.ok) return res.status(r.status || 400).json({ error: r.error });
    return res.status(201).json(r.data);
  } catch (error) {
    return res.status(500).json({ error: 'Error interno' });
  }
}
