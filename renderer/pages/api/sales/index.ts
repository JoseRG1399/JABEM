import { NextApiRequest, NextApiResponse } from "next";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse
) {
  if (req.method === "POST") {
    return handleCreateSale(req, res);
  } else if (req.method === "GET") {
    return handleGetSales(req, res);
  } else {
    return res.status(405).json({ message: "Method not allowed" });
  }
}

async function handleCreateSale(req: NextApiRequest, res: NextApiResponse) {
  try {
    const { usuario_id, metodo_pago, items, descuento_porcentaje } = req.body;

    if (!usuario_id || !metodo_pago || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ message: "Datos incompletos" });
    }

    for (const it of items) {
      const c = Number(it?.cantidad);
      if (!Number.isFinite(c) || c <= 0 || !Number(it?.presentacion_id)) {
        return res.status(400).json({ message: "Cantidad o presentación inválida en el carrito" });
      }
    }

    const descuentoPorcentajeVal = Number(descuento_porcentaje || 0);
    if (!Number.isFinite(descuentoPorcentajeVal) || descuentoPorcentajeVal < 0 || descuentoPorcentajeVal > 100) {
      return res.status(400).json({ message: "El descuento debe estar entre 0 y 100" });
    }

    const presentacionIds = Array.from(new Set(items.map((it: any) => Number(it.presentacion_id))));
    const presentaciones = await prisma.presentaciones_producto.findMany({
      where: { id: { in: presentacionIds } },
      include: { producto: true },
    });
    const presMap: Record<number, any> = {};
    presentaciones.forEach((p) => (presMap[p.id] = p));

    let subtotal = 0;
    const detalleData = [];
    const demandaPorProducto: Record<number, number> = {};

    for (const item of items) {
      const pid = Number(item.presentacion_id);
      const presentacion = presMap[pid];
      if (!presentacion) {
        return res.status(404).json({ message: `Presentación ${pid} no encontrada` });
      }
      if (!presentacion.activo) {
        return res.status(400).json({ message: `La presentación "${presentacion.nombre}" está desactivada` });
      }

      const cantidad = Number(item.cantidad);
      const itemSubtotal = Number(presentacion.precio_unitario) * cantidad;
      subtotal += itemSubtotal;
      demandaPorProducto[presentacion.producto_id] =
        (demandaPorProducto[presentacion.producto_id] || 0) + Number(presentacion.factor_a_base) * cantidad;

      detalleData.push({
        producto_id: presentacion.producto_id,
        presentacion_id: pid,
        cantidad_presentacion: cantidad,
        precio_unitario: presentacion.precio_unitario,
        precio_compra: presentacion.producto?.precio_compra ?? 0,
        subtotal: itemSubtotal,
      });
    }

    const productIds = Object.keys(demandaPorProducto).map(Number);
    const productos = await prisma.productos.findMany({ where: { id: { in: productIds } } });
    const insuficientes = productos
      .filter((p) => demandaPorProducto[p.id] > Number(p.stock_actual || 0))
      .map((p) => ({
        producto_id: p.id,
        nombre: p.nombre,
        disponible: Number(p.stock_actual || 0),
        requerido: demandaPorProducto[p.id],
      }));
    if (insuficientes.length > 0) {
      return res.status(409).json({ message: "Stock insuficiente", error: "Stock insuficiente", details: insuficientes });
    }

    const descuentoMonto = (subtotal * descuentoPorcentajeVal) / 100;
    const total = subtotal - descuentoMonto;

    // Venta, stock y movimientos en una sola transacción
    const venta = await prisma.$transaction(async (tx) => {
      const created = await tx.ventas.create({
        data: {
          usuario_id: Number(usuario_id),
          fecha: new Date(),
          subtotal,
          descuento_porcentaje: descuentoPorcentajeVal,
          descuento_monto: descuentoMonto,
          total,
          metodo_pago,
          detalle: { create: detalleData },
        },
        include: {
          detalle: { include: { producto: true, presentacion: true } },
          usuario: { select: { id: true, nombre: true, usuario: true } },
        },
      });

      for (const prodId of productIds) {
        await tx.productos.update({
          where: { id: prodId },
          data: { stock_actual: { decrement: demandaPorProducto[prodId] } },
        });
      }

      for (const d of detalleData) {
        await tx.inventario_movimientos.create({
          data: {
            producto_id: d.producto_id,
            presentacion_id: d.presentacion_id,
            tipo_movimiento: "salida",
            cantidad_base: Number(presMap[d.presentacion_id].factor_a_base) * d.cantidad_presentacion,
            fecha: new Date(),
            comentario: `Venta #${created.id}`,
          },
        });
      }

      return created;
    });

    return res.status(200).json({
      ...venta,
      subtotal,
      descuento_porcentaje: descuentoPorcentajeVal,
      descuento_monto: descuentoMonto,
    });
  } catch (error) {
    console.error("Error creating sale:", error);
    return res.status(500).json({ message: "Error al crear la venta", error: error.message });
  }
}

async function handleGetSales(req: NextApiRequest, res: NextApiResponse) {
  try {
    const { limit, offset, fecha_inicio, fecha_fin } = req.query;

    const where: any = {};
    
    if (fecha_inicio || fecha_fin) {
      where.fecha = {};
      if (fecha_inicio) {
        where.fecha.gte = new Date(fecha_inicio as string);
      }
      if (fecha_fin) {
        where.fecha.lte = new Date(fecha_fin as string);
      }
    }

    const ventas = await prisma.ventas.findMany({
      where,
      include: {
        detalle: {
          include: {
            producto: true,
            presentacion: true,
          },
        },
        usuario: {
          select: {
            id: true,
            nombre: true,
            usuario: true,
          },
        },
      },
      orderBy: {
        fecha: "desc",
      },
      take: limit ? parseInt(limit as string) : undefined,
      skip: offset ? parseInt(offset as string) : undefined,
    });

    return res.status(200).json(ventas);
  } catch (error) {
    console.error("Error fetching sales:", error);
    return res.status(500).json({ message: "Error al obtener las ventas" });
  }
}
