import {
  formatCurrency,
  PAYMENT_METHOD_LABELS,
  type PaymentMethod,
} from '@poscloud/shared';
import { Printer } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { Modal } from '../ui/Modal';

export interface ReceiptSale {
  id: string;
  receiptNumber: string;
  branchName: string;
  branchAddress?: string | null;
  branchPhone?: string | null;
  registerCode?: string;
  cashierName: string;
  authorizedByName?: string | null;
  status: string;
  grossSubtotal: number;
  discountAmount: number;
  taxBase: number;
  taxAmount: number;
  totalAmount: number;
  tenderedAmount: number;
  changeAmount: number;
  createdAt: string;
  customer?: { name: string; documentNumber?: string | null } | null;
  items: Array<{
    id: string;
    skuSnapshot: string;
    productNameSnapshot: string;
    quantity: number;
    returnedQty: number;
    unitPrice: number;
    discountAmount: number;
    taxRate: number;
    lineTotal: number;
  }>;
  payments: Array<{
    id: string;
    method: PaymentMethod;
    amount: number;
    reference?: string | null;
  }>;
}

export function ThermalReceiptModal({
  sale,
  open,
  onClose,
  dark = false,
  onNewSale,
}: {
  sale: ReceiptSale | null;
  open: boolean;
  onClose: () => void;
  dark?: boolean;
  onNewSale?: () => void;
}) {
  const { tenant } = useAuth();
  if (!sale) return null;

  const fmt = (n: number) =>
    formatCurrency(n, tenant?.currencyCode ?? 'COP', tenant?.currencySymbol ?? '$');

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Ticket ${sale.receiptNumber}`}
      subtitle="Vista previa de impresión térmica 80mm"
      size="sm"
      dark={dark}
    >
      <div className="space-y-4">
        {/* Printable 80mm receipt container */}
        <div
          id="thermal-receipt-print"
          className="mx-auto w-full max-w-[302px] bg-white text-black border border-dashed border-slate-300 rounded-lg p-4 font-mono text-[11px] leading-snug shadow-sm"
        >
          <div className="text-center space-y-0.5 pb-2 border-b border-dashed border-black/40">
            <p className="font-bold text-sm uppercase">{tenant?.name ?? 'POSCloud'}</p>
            {tenant?.taxId && <p>{tenant.taxId}</p>}
            {tenant?.receiptHeader && (
              <p className="whitespace-pre-line text-[10px]">{tenant.receiptHeader}</p>
            )}
            <p className="font-semibold pt-1">{sale.branchName}</p>
            {sale.branchAddress && <p className="text-[10px]">{sale.branchAddress}</p>}
            {sale.branchPhone && <p className="text-[10px]">Tel: {sale.branchPhone}</p>}
          </div>

          <div className="py-2 border-b border-dashed border-black/40 space-y-0.5 text-[10px]">
            <div className="flex justify-between">
              <span>TICKET:</span>
              <span className="font-bold">{sale.receiptNumber}</span>
            </div>
            <div className="flex justify-between">
              <span>FECHA:</span>
              <span>{new Date(sale.createdAt).toLocaleString('es-CO')}</span>
            </div>
            <div className="flex justify-between">
              <span>CAJA / CAJERO:</span>
              <span>
                {sale.registerCode ?? '-'} · {sale.cashierName}
              </span>
            </div>
            {sale.customer && (
              <div className="flex justify-between">
                <span>CLIENTE:</span>
                <span className="truncate max-w-[160px]">{sale.customer.name}</span>
              </div>
            )}
            {sale.authorizedByName && (
              <div className="flex justify-between">
                <span>AUTORIZÓ:</span>
                <span>{sale.authorizedByName}</span>
              </div>
            )}
            {sale.status !== 'COMPLETED' && (
              <div className="text-center font-bold border border-black mt-1 py-0.5">
                ESTADO: {sale.status}
              </div>
            )}
          </div>

          <div className="py-2 border-b border-dashed border-black/40 space-y-1.5">
            <div className="flex justify-between font-bold text-[10px]">
              <span>ARTÍCULO</span>
              <span>IMPORTE</span>
            </div>
            {sale.items.map((it) => (
              <div key={it.id}>
                <div className="font-medium leading-tight">
                  {it.productNameSnapshot}
                </div>
                <div className="flex justify-between text-[10px]">
                  <span>
                    {it.quantity} x {fmt(it.unitPrice)}
                    {it.taxRate === 0 ? ' (EX)' : ` (${it.taxRate}%)`}
                  </span>
                  <span className="font-semibold">{fmt(it.lineTotal)}</span>
                </div>
                {it.discountAmount > 0 && (
                  <div className="flex justify-between text-[10px] opacity-80">
                    <span>  Desc. línea/prorr.</span>
                    <span>-{fmt(it.discountAmount)}</span>
                  </div>
                )}
              </div>
            ))}
          </div>

          <div className="py-2 border-b border-dashed border-black/40 space-y-0.5">
            <div className="flex justify-between">
              <span>SUBTOTAL BRUTO</span>
              <span>{fmt(sale.grossSubtotal)}</span>
            </div>
            {sale.discountAmount > 0 && (
              <div className="flex justify-between">
                <span>DESCUENTOS</span>
                <span>-{fmt(sale.discountAmount)}</span>
              </div>
            )}
            <div className="flex justify-between font-bold text-sm pt-1">
              <span>TOTAL</span>
              <span>{fmt(sale.totalAmount)}</span>
            </div>
            <div className="flex justify-between text-[10px] pt-1 opacity-85">
              <span>Base gravable</span>
              <span>{fmt(sale.taxBase)}</span>
            </div>
            <div className="flex justify-between text-[10px] opacity-85">
              <span>IVA incluido</span>
              <span>{fmt(sale.taxAmount)}</span>
            </div>
          </div>

          <div className="py-2 border-b border-dashed border-black/40 space-y-0.5 text-[10px]">
            <p className="font-bold">PAGOS:</p>
            {sale.payments.map((p) => (
              <div key={p.id} className="flex justify-between">
                <span>
                  {PAYMENT_METHOD_LABELS[p.method]}
                  {p.reference ? ` (${p.reference})` : ''}
                </span>
                <span>{fmt(p.amount)}</span>
              </div>
            ))}
            <div className="flex justify-between pt-0.5">
              <span>RECIBIDO</span>
              <span>{fmt(sale.tenderedAmount)}</span>
            </div>
            <div className="flex justify-between font-bold">
              <span>CAMBIO</span>
              <span>{fmt(sale.changeAmount)}</span>
            </div>
          </div>

          <div className="pt-2 text-center text-[10px] whitespace-pre-line">
            {tenant?.receiptFooter ?? '¡Gracias por su compra!'}
          </div>
        </div>

        <div className="no-print flex gap-2">
          <button
            type="button"
            onClick={() => window.print()}
            className="flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white px-4 py-2.5 text-sm font-semibold transition-colors"
          >
            <Printer className="h-4 w-4" />
            Imprimir 80mm
          </button>
          {onNewSale ? (
            <button
              type="button"
              onClick={onNewSale}
              className="flex-1 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2.5 text-sm font-semibold transition-colors"
            >
              Nueva Venta
            </button>
          ) : (
            <button
              type="button"
              onClick={onClose}
              className={`flex-1 rounded-xl border px-4 py-2.5 text-sm font-semibold transition-colors ${
                dark
                  ? 'border-slate-700 hover:bg-slate-800 text-slate-200'
                  : 'border-slate-200 hover:bg-slate-50 text-slate-700'
              }`}
            >
              Cerrar
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
