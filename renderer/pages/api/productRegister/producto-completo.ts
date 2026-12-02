import type { NextApiRequest, NextApiResponse } from 'next';
import { PrismaClient } from '@prisma/client';
import { UNIDADES } from '../../../../shared/unidades';

const g = global as unknown as { prisma?: PrismaClient };
const prisma = g.prisma ?? new PrismaClient();
if (process.env.NODE_ENV !== 'production') g.prisma = prisma;


// Crea producto + presentaciones (+ movimiento de inventario inicial) en una sola transacción.
// Si algo falla no queda nada a medias. (La misma lógica existe en main/background.ts para el build empaquetado.)
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });

  const { producto = {}, presentaciones = [] } = (req.body ?? {}) as any;

  const nombre = String(producto.nombre ?? '').trim();
  const descripcion = String(producto.descripcion ?? '').trim();
  const categoria_id = Number(producto.categoria_id);
  const unidad_base = String(producto.unidad_base ?? '');
  const stock_actual = Number(producto.stock_actual ?? 0);
  const stock_minimo = Number(producto.stock_minimo ?? 0);
  const precio_compra = Number(producto.precio_compra ?? 0);
  const codigo_barras = producto.codigo_barras ? String(producto.codigo_barras).trim() : null;

  if (!nombre) return res.status(400).json({ error: 'El nombre del producto es obligatorio' });
  if (!categoria_id) return res.status(400).json({ error: 'Selecciona una categoría' });
  if (!UNIDADES.includes(unidad_base)) return res.status(400).json({ error: 'Unidad base inválida' });
  if (!Number.isFinite(stock_actual) || stock_actual < 0) return res.status(400).json({ error: 'El stock inicial no puede ser negativo' });
  if (!Number.isFinite(stock_minimo) || stock_minimo < 0) return res.status(400).json({ error: 'El stock mínimo no puede ser negativo' });
  if (!Number.isFinite(precio_compra) || precio_compra < 0) return res.status(400).json({ error: 'El costo de compra no puede ser negativo' });
  if (!Array.isArray(presentaciones) || presentaciones.length === 0) {
    return res.status(400).json({ error: 'Agrega al menos una presentación de venta' });
  }

  const pres: any[] = [];
  for (let i = 0; i < presentaciones.length; i++) {
    const p = presentaciones[i] || {};
    const n = `Presentación ${i + 1}`;
    const pn = String(p.nombre ?? '').trim();
    const unidad = String(p.unidad ?? '');
    const factor = Number(p.factor_a_base);
    const precio = Number(p.precio_unitario);
    if (!pn) return res.status(400).json({ error: `${n}: escribe un nombre` });
    if (!UNIDADES.includes(unidad)) return res.status(400).json({ error: `${n}: unidad inválida` });
    if (!(factor > 0)) return res.status(400).json({ error: `${n}: "equivale a" debe ser mayor que 0` });
    if (!(precio >= 0)) return res.status(400).json({ error: `${n}: el precio no puede ser negativo` });
    pres.push({
      nombre: pn,
      unidad,
      factor_a_base: factor,
      precio_unitario: precio,
      codigo_barras: p.codigo_barras ? String(p.codigo_barras).trim() : null,
      es_default: Boolean(p.es_default),
      activo: true,
    });
  }

  // Un solo default (la primera marcada; si ninguna, la primera)
  const idxDefault = Math.max(0, pres.findIndex((p) => p.es_default));
  pres.forEach((p, i) => (p.es_default = i === idxDefault));

  // Códigos repetidos dentro del mismo envío
  const codigos = [codigo_barras, ...pres.map((p) => p.codigo_barras)].filter(Boolean) as string[];
  if (new Set(codigos).size !== codigos.length) {
    return res.status(400).json({ error: 'Hay códigos de barras repetidos en el formulario' });
  }

  try {
    const creado = await prisma.$transaction(async (tx) => {
      const prod = await tx.productos.create({
        data: { nombre, descripcion, categoria_id, unidad_base: unidad_base as any, stock_actual, stock_minimo, precio_compra, codigo_barras },
      });
      await tx.presentaciones_producto.createMany({
        data: pres.map((p) => ({ ...p, unidad: p.unidad as any, producto_id: prod.id })),
      });
      if (stock_actual > 0) {
        await tx.inventario_movimientos.create({
          data: {
            producto_id: prod.id,
            tipo_movimiento: 'entrada',
            cantidad_base: stock_actual,
            fecha: new Date(),
            comentario: 'Inventario inicial',
          },
        });
      }
      return prod;
    });
    return res.status(201).json({ ok: true, data: { id: creado.id, presentaciones: pres.length } });
  } catch (e: any) {
    console.error('producto-completo error:', e);
    if (e?.code === 'P2002') return res.status(409).json({ error: 'Un código de barras ya existe en otro producto o presentación' });
    return res.status(500).json({ error: 'No se pudo guardar el producto' });
  }
}
