// Tipos y reglas de la pantalla de ventas. Los cálculos coinciden con shared/ventas-crear.ts.
import { redondearCentavos } from "../../shared/ventas-crear";
import { abreviaturaUnidad, esVentaSuelta } from "../../shared/unidades";

export { redondearCentavos, abreviaturaUnidad };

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
  cantidad: number; // kg, m o L si es a granel; unidades en los demás casos
  subtotal: number;
  esGranel: boolean;
}

// Presentación que se vende suelta (ver shared/unidades.ts)
export const presentacionGranel = (p: Producto) =>
  p.presentaciones.find((pr) => esVentaSuelta(pr, p.unidad_base));

// Presentaciones que se venden por unidades completas
export const empaques = (p: Producto) => {
  const granel = presentacionGranel(p);
  return p.presentaciones.filter((pr) => pr.id !== granel?.id);
};

export const precioValido = (pr: Presentacion) => {
  const n = Number(pr.precio_unitario);
  return Number.isFinite(n) && n >= 0;
};

// El servidor acepta hasta 3 decimales (gramos, mililitros)
export const redondearCantidad = (n: number, decimales = 3) => {
  const f = 10 ** decimales;
  return Math.round(n * f) / f;
};

export const formatCantidad = (n: number) =>
  Number.isInteger(n) ? String(n) : n.toFixed(3).replace(/0+$/, "").replace(/\.$/, "");

// Lo que escribe un lector de códigos: solo dígitos y largo. Evita tomarlo como cantidad o dinero.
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
