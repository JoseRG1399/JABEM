"use client";
import { useEffect, useRef, useState } from "react";
import Swal from "sweetalert2";
import { abreviaturaUnidad, esVentaSuelta } from "../../shared/unidades";

interface TicketProps {
  sale?: any; // puede venir undefined
  onClose: () => void;
  autoPrint?: boolean; // imprime al abrir (venta recién cobrada); en reimpresión es false
  empresa?: { nombre_empresa: string; direccion: string; telefono: string; rfc?: string; moneda?: string };
}

export default function Ticket({ sale, onClose, empresa, autoPrint = true }: TicketProps) {
  const ticketRef = useRef<HTMLDivElement>(null);
  const [hasAutoPrinted, setHasAutoPrinted] = useState(false);

  useEffect(() => {
    if (autoPrint && sale && !hasAutoPrinted) {
      const t = setTimeout(() => {
        handlePrint();
        setHasAutoPrinted(true);
      }, 500);
      return () => clearTimeout(t);
    }
  }, [hasAutoPrinted, sale, autoPrint]);

  // Si no hay sale, no renderiza nada (después de los hooks para respetar su orden)
  if (!sale) return null;

  const handlePrint = () => {
    if (!ticketRef.current) return;
    const printWindow = window.open("", "_blank");
    if (!printWindow) return;

    printWindow.document.write(`
      <html><head><title>Ticket #${sale?.id ?? ""}</title>
      <style>
        body { font-family: 'Courier New', monospace; font-size:12px; margin:0; padding:20px; width:80mm; }
        .ticket-header { text-align:center; border-bottom:2px dashed #000; padding-bottom:10px; margin-bottom:10px; }
        .ticket-header h2 { margin:5px 0; font-size:16px; }
        .ticket-info { margin:10px 0; font-size:11px; }
        .ticket-items { border-top:1px dashed #000; border-bottom:1px dashed #000; padding:10px 0; margin:10px 0; }
        .item { margin:5px 0; }
        .item-name { font-weight:bold; }
        .item-details { display:flex; justify-content:space-between; margin-top:2px; }
        .ticket-total { margin-top:10px; padding-top:10px; border-top:2px dashed #000; }
        .total-row { display:flex; justify-content:space-between; font-size:14px; font-weight:bold; margin:5px 0; }
        .ticket-footer { text-align:center; margin-top:15px; padding-top:10px; border-top:1px dashed #000; font-size:11px; }
        .font-bold { font-weight:bold; }
        @media print { body { padding:0; } }
      </style></head>
      <body>${ticketRef.current.innerHTML}</body></html>
    `);
    printWindow.document.close();
    printWindow.focus();
    setTimeout(() => { printWindow.print(); printWindow.close(); }, 250);
  };

  const handlePrintCopy = async () => {
    const res = await Swal.fire({
      title: "Imprimir Copia",
      text: "¿Deseas imprimir una copia del ticket?",
      icon: "question",
      showCancelButton: true,
      confirmButtonText: "Sí, imprimir",
      cancelButtonText: "No",
      confirmButtonColor: "#038C65",
    });
    if (res.isConfirmed) handlePrint();
  };

  const formatDate = (date: string | Date) =>
    new Date(date).toLocaleString("es-MX", { year:"numeric", month:"2-digit", day:"2-digit", hour:"2-digit", minute:"2-digit" });

  const formatCurrency = (n: number) => {
    try {
      return new Intl.NumberFormat("es-MX", { style: "currency", currency: empresa?.moneda || "MXN" }).format(n || 0);
    } catch {
      return `$${Number(n || 0).toFixed(2)}`; // código de moneda inválido en la configuración
    }
  };

  // Enteros sin decimales; fraccionarios (peso, metros, litros) hasta 3 decimales
  const formatQty = (n: number) =>
    Number.isInteger(n) ? String(n) : n.toFixed(3).replace(/0+$/, "").replace(/\.$/, "");

  const metodoPagoLabel: Record<string,string> = {
    efectivo: "Efectivo", tarjeta: "Tarjeta", transferencia: "Transferencia"
  };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-surface rounded-lg shadow-xl max-w-md w-full max-h-[90vh] overflow-y-auto">
        <div className="p-6">
          <div className="flex justify-between items-center mb-4">
            <h2 className="text-2xl font-bold text-ink">Ticket de Venta</h2>
            <button onClick={onClose} className="text-muted hover:text-ink text-2xl">×</button>
          </div>

          <div ref={ticketRef} className="ticket-content">
            <div className="ticket-header">
              <h2>{empresa?.nombre_empresa || "JABEM"}</h2>
              {empresa?.direccion ? <p>{empresa.direccion}</p> : null}
              {empresa?.telefono ? <p>Tel: {empresa.telefono}</p> : null}
              {empresa?.rfc ? <p>RFC: {empresa.rfc}</p> : null}
            </div>

            {sale?.estado === "cancelada" && (
              <p style={{ textAlign: "center", fontWeight: "bold", fontSize: "14px", border: "2px solid #000", padding: "4px", margin: "6px 0" }}>*** VENTA CANCELADA ***</p>
            )}

            <div className="ticket-info">
              <p><strong>Folio:</strong> #{sale?.id ?? ""}</p>
              <p><strong>Fecha:</strong> {sale?.fecha ? formatDate(sale.fecha) : "-"}</p>
              <p><strong>Vendedor:</strong> {sale?.usuario?.nombre ?? "N/A"}</p>
              <p><strong>Método de Pago:</strong> {metodoPagoLabel[sale?.metodo_pago] || sale?.metodo_pago || "-"}</p>
            </div>

            <div className="ticket-items">
              <h3 className="font-bold mb-2">Productos:</h3>
              {Array.isArray(sale?.detalle) && sale.detalle.length > 0 ? (
                sale.detalle.map((item: any, i: number) => (
                  <div key={i} className="item">
                    <div className="item-name">{item?.producto?.nombre ?? "-"}</div>
                    <div className="item-details">
                      <span>
                        {formatQty(Number(item?.cantidad_presentacion ?? 0))}
                        {item?.presentacion && esVentaSuelta(item.presentacion, item?.producto?.unidad_base) ? ` ${abreviaturaUnidad(item.producto.unidad_base)}` : ""} x {item?.presentacion?.nombre || "unidad"}
                      </span>
                      <span>{formatCurrency(Number(item?.precio_unitario ?? 0))}</span>
                    </div>
                    <div className="item-details">
                      <span>Subtotal:</span>
                      <span className="font-bold">{formatCurrency(Number(item?.subtotal ?? 0))}</span>
                    </div>
                  </div>
                ))
              ) : (<div className="text-sm text-muted">Sin productos</div>)}
            </div>

            <div className="ticket-total">
              {Number(sale?.descuento_porcentaje) > 0 && (
                <>
                  <div className="total-row" style={{ fontSize: '12px', fontWeight: 'normal' }}>
                    <span>Subtotal:</span>
                    <span>{formatCurrency(Number(sale?.subtotal ?? sale?.total ?? 0))}</span>
                  </div>
                  <div className="total-row" style={{ fontSize: '12px', fontWeight: 'normal', color: '#d97706' }}>
                    <span>Descuento ({sale?.descuento_porcentaje}%):</span>
                    <span>-{formatCurrency(Number(sale?.descuento_monto ?? 0))}</span>
                  </div>
                </>
              )}
              <div className="total-row">
                <span>TOTAL:</span>
                <span>{formatCurrency(Number(sale?.total ?? 0))}</span>
              </div>
              {sale?.pago_recibido != null && Number(sale.pago_recibido) > 0 && (
                <>
                  <div className="total-row" style={{ fontSize: '12px', fontWeight: 'normal' }}>
                    <span>Pagó con:</span>
                    <span>{formatCurrency(Number(sale.pago_recibido))}</span>
                  </div>
                  <div className="total-row" style={{ fontSize: '12px' }}>
                    <span>Cambio:</span>
                    <span>{formatCurrency(Number(sale.cambio ?? 0))}</span>
                  </div>
                </>
              )}
            </div>

            <div className="ticket-footer">
              <p>¡Gracias por su compra!</p>
              <p>Vuelva pronto</p>
            </div>
          </div>

          <div className="mt-6 flex gap-3">
            <button onClick={handlePrintCopy} className="flex-1 px-4 py-2 bg-brand text-white rounded-lg hover:brightness-110 transition-all">
              Imprimir Copia
            </button>
            <button onClick={onClose} className="flex-1 px-4 py-2 bg-line text-ink rounded-lg hover:bg-muted/30 transition-all">
              Cerrar
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
