// Tipos y reglas de la pantalla de ventas. Los cálculos coinciden con shared/ventas-crear.ts.
import { redondearCentavos } from "../../shared/ventas-crear";

export { redondearCentavos };

export interface Presentacion {
  id: number;
  nombre: string;
  precio_unitario: number;
  unidad: string;
  factor_a_base: number;
  codigo_barras?: string | null;
}

export interface Producto {
  id: number;
  nombre: string;
  categoria?: { nombre: string } | null;
  presentaciones: Presentacion[];
  unidad_base: string;
  stock_actual: number;
  codigo_barras?: string | null;
  vendidos?: number;
}

export interface LineaCarrito {
  key: number;
  producto: Producto;
  presentacion: Presentacion;
  cantidad: number; // kg si es a granel; unidades en los demás casos
  subtotal: number;
  esGranel: boolean;
}

// Presentación a granel: producto en kg + presentación en kg con equivalencia 1 (p. ej. "Kg suelto").
// Un costal en kg con otro factor NO sirve: su precio es por empaque, no por kg.
export const presentacionGranel = (p: Producto) =>
  p.unidad_base === "kg"
    ? p.presentaciones.find((pr) => pr.unidad === "kg" && Number(pr.factor_a_base) === 1)
    : undefined;

// Presentaciones que se venden por unidades completas
export const empaques = (p: Producto) => {
  const granel = presentacionGranel(p);
  return p.presentaciones.filter((pr) => pr.id !== granel?.id);
};

export const precioValido = (pr: Presentacion) => {
  const n = Number(pr.precio_unitario);
  return Number.isFinite(n) && n >= 0;
};

// El servidor acepta hasta 3 decimales (gramos)
export const redondearKg = (n: number) => Math.round(n * 1000) / 1000;

export const formatCantidad = (n: number) =>
  Number.isInteger(n) ? String(n) : n.toFixed(3).replace(/0+$/, "").replace(/\.$/, "");

// Lo que escribe un lector de códigos: solo dígitos y largo. Evita tomarlo como kilos o dinero.
export const pareceCodigo = (texto: string) => /^\d{6,}$/.test(texto.trim());

export const sinAcentos = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export function crearFormatoMoneda(moneda?: string) {
  return (monto: number) => {
    try {
      return new Intl.NumberFormat("es-MX", { style: "currency", currency: moneda || "MXN" }).format(monto);
    } catch {
      return `$${Number(monto || 0).toFixed(2)}`; // código de moneda inválido en la configuración
    }
  };
}
