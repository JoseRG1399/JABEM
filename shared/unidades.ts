// Unidades de medida. Fuente ÚNICA: la usan main, la Next API de desarrollo y la interfaz.
// No debe importar nada externo. Los valores coinciden con el enum `Unidad` de schema.prisma.

export const UNIDADES = ["kg", "metro", "litro", "bulto", "pieza"];

// Se pueden vender sueltas, en fracciones (hasta 3 decimales)
const FRACCIONABLES = ["kg", "metro", "litro"];

const ABREVIATURAS: Record<string, string> = { kg: "kg", metro: "m", litro: "L", pieza: "pza", bulto: "bulto" };

export const abreviaturaUnidad = (unidad?: string | null) => ABREVIATURAS[unidad || ""] || unidad || "";

export const esFraccionable = (unidad?: string | null) => FRACCIONABLES.includes(unidad || "");

// Venta suelta (a granel): producto fraccionable + presentación en la misma unidad con equivalencia 1
// (p. ej. "Kg suelto", "Metro suelto"). Un costal o rollo con otro factor se vende por unidades completas.
export const esVentaSuelta = (
  presentacion: { unidad: string; factor_a_base: any },
  unidadBase?: string | null
) => esFraccionable(unidadBase) && presentacion.unidad === unidadBase && Number(presentacion.factor_a_base) === 1;
