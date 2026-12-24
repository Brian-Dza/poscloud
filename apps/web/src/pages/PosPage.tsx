import { formatCurrency, fromCents, type PaymentMethod } from '@poscloud/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeft,
  Barcode,
  CreditCard,
  Minus,
  Moon,
  Plus,
  Search,
  ShoppingBag,
  Sun,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckoutModal } from '../components/pos/CheckoutModal';
import { SupervisorPinModal } from '../components/pos/SupervisorPinModal';
import { ThermalReceiptModal, type ReceiptSale } from '../components/pos/ThermalReceipt';
import { Modal } from '../components/ui/Modal';
import { useAuth } from '../contexts/AuthContext';
import { usePosCart } from '../contexts/PosCartContext';
import { useToast } from '../contexts/ToastContext';
import { ApiError, apiRequest } from '../lib/api';

interface PosProductVariant {
  id: string;
  sku: string;
  barcode: string | null;
  variantName: string;
  effectivePrice: number;
  stockQty: number;
  minStock: number;
  isActiveInBranch: boolean;
}

interface PosProduct {
  id: string;
  name: string;
  categoryId: string | null;
  categoryName: string | null;
  hasVariants: boolean;
  effectiveTaxRate: number;
  variants: PosProductVariant[];
}

interface ActiveSession {
  id: string;
  registerName: string;
  registerCode: string;
  openingAmount: number;
}

interface CustomerRow {
  id: string;
  name: string;
  documentNumber: string | null;
  phone: string | null;
}

export function PosPage() {
  const { tenant, user, branches, activeBranch, activeBranchId, setActiveBranchId } =
    useAuth();
  const cart = usePosCart();
  const toast = useToast();
  const qc = useQueryClient();

  const [dark, setDark] = useState<boolean>(
    () => localStorage.getItem('poscloud_pos_theme') !== 'light',
  );
  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState('');
  const [selectedProduct, setSelectedProduct] = useState<PosProduct | null>(null);
  const [customerModalOpen, setCustomerModalOpen] = useState(false);
  const [customerSearch, setCustomerSearch] = useState('');
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [pinModalOpen, setPinModalOpen] = useState(false);
  const [pendingPayments, setPendingPayments] = useState<
    Array<{ method: PaymentMethod; amount: number; reference?: string }>
  >([]);
  const [idempotencyKey, setIdempotencyKey] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);
  const [receiptSale, setReceiptSale] = useState<ReceiptSale | null>(null);
  const [openShiftOpen, setOpenShiftOpen] = useState(false);
  const [openShiftRegId, setOpenShiftRegId] = useState('');
  const [openShiftAmount, setOpenShiftAmount] = useState('0');

  const searchRef = useRef<HTMLInputElement>(null);
  const discountRef = useRef<HTMLInputElement>(null);

  const toggleTheme = () => {
    setDark((prev) => {
      const next = !prev;
      localStorage.setItem('poscloud_pos_theme', next ? 'dark' : 'light');
      return next;
    });
  };

  const fmt = (n: number) =>
    formatCurrency(n, tenant?.currencyCode ?? 'COP', tenant?.currencySymbol ?? '$');

  // Queries
  const { data: catalogData } = useQuery({
    queryKey: ['pos-catalog', activeBranchId],
    enabled: Boolean(activeBranchId),
    queryFn: () =>
      apiRequest<{ products: PosProduct[] }>(
        `/api/catalog/products?branchId=${activeBranchId}&activeOnly=true`,
      ),
  });

  const { data: catsData } = useQuery({
    queryKey: ['categories'],
    queryFn: () => apiRequest<{ categories: Array<{ id: string; name: string }> }>('/api/catalog/categories'),
  });

  const { data: sessionData, refetch: refetchSessions } = useQuery({
    queryKey: ['active-cash-session', activeBranchId],
    enabled: Boolean(activeBranchId),
    queryFn: () =>
      apiRequest<{ sessions: ActiveSession[] }>(
        `/api/cash/sessions/active?branchId=${activeBranchId}`,
      ),
  });

  const { data: registersData } = useQuery({
    queryKey: ['cash-registers', activeBranchId],
    enabled: Boolean(activeBranchId),
    queryFn: () =>
      apiRequest<{
        registers: Array<{ id: string; code: string; name: string; openSession: unknown }>;
      }>(`/api/cash/registers?branchId=${activeBranchId}`),
  });

  const { data: customersData } = useQuery({
    queryKey: ['pos-customers'],
    enabled: customerModalOpen,
    queryFn: () => apiRequest<{ customers: CustomerRow[] }>('/api/customers'),
  });

  const activeSession = sessionData?.sessions?.[0] ?? null;

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (catalogData?.products ?? []).filter((p) => {
      if (catFilter && p.categoryId !== catFilter) return false;
      if (!q) return true;
      if (p.name.toLowerCase().includes(q)) return true;
      return p.variants.some(
        (v) =>
          v.sku.toLowerCase().includes(q) ||
          (v.barcode ?? '').toLowerCase().includes(q) ||
          v.variantName.toLowerCase().includes(q),
      );
    });
  }, [catalogData, search, catFilter]);

  const filteredCustomers = useMemo(() => {
    const q = customerSearch.trim().toLowerCase();
    return (customersData?.customers ?? []).filter(
      (c) =>
        !q ||
        c.name.toLowerCase().includes(q) ||
        (c.documentNumber ?? '').toLowerCase().includes(q) ||
        (c.phone ?? '').toLowerCase().includes(q),
    );
  }, [customersData, customerSearch]);

  // Barcode / Enter instant add
  const handleBarcodeLookup = async (rawCode: string) => {
    const code = rawCode.trim();
    if (!code || !activeBranchId) return;
    try {
      const res = await apiRequest<{
        item: {
          variantId: string;
          displayName: string;
          sku: string;
          barcode: string | null;
          effectivePrice: number;
          effectiveTaxRate: number;
          stockQty: number;
        };
      }>(`/api/catalog/barcode/${encodeURIComponent(code)}?branchId=${activeBranchId}`);
      const it = res.item;
      cart.addItem({
        variantId: it.variantId,
        productName: it.displayName,
        sku: it.sku,
        barcode: it.barcode,
        unitPrice: it.effectivePrice,
        taxRate: it.effectiveTaxRate,
        stockQty: it.stockQty,
      });
      setSearch('');
      toast.success(`Agregado: ${it.displayName}`);
    } catch {
      // Fallback: if filtered list has 1 exact variant, add it
      if (filteredProducts.length === 1 && filteredProducts[0]!.variants.length === 1) {
        const p = filteredProducts[0]!;
        const v = p.variants[0]!;
        cart.addItem({
          variantId: v.id,
          productName: p.name,
          sku: v.sku,
          barcode: v.barcode,
          unitPrice: v.effectivePrice,
          taxRate: p.effectiveTaxRate,
          stockQty: v.stockQty,
        });
        setSearch('');
      } else {
        toast.error(`Código no encontrado: ${code}`);
      }
    }
  };

  // Global keyboard shortcuts (F2, F4, F8, F9)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F2') {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (e.key === 'F4') {
        e.preventDefault();
        setCustomerModalOpen(true);
      } else if (e.key === 'F8') {
        e.preventDefault();
        discountRef.current?.focus();
      } else if (e.key === 'F9') {
        e.preventDefault();
        if (cart.items.length > 0 && activeSession) {
          setIdempotencyKey(crypto.randomUUID());
          setCheckoutOpen(true);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [cart.items.length, activeSession]);

  const handleProductClick = (p: PosProduct) => {
    if (p.variants.length === 1) {
      const v = p.variants[0]!;
      cart.addItem({
        variantId: v.id,
        productName: p.hasVariants ? `${p.name} (${v.variantName})` : p.name,
        sku: v.sku,
        barcode: v.barcode,
        unitPrice: v.effectivePrice,
        taxRate: p.effectiveTaxRate,
        stockQty: v.stockQty,
      });
    } else {
      setSelectedProduct(p);
    }
  };

  const executeSale = async (
    payments: Array<{ method: PaymentMethod; amount: number; reference?: string }>,
    supervisorPin?: string,
  ) => {
    if (!activeSession || !activeBranchId) {
      toast.error('Debes abrir un turno de caja antes de cobrar.');
      return;
    }
    const key = idempotencyKey || crypto.randomUUID();
    setIdempotencyKey(key);
    setSubmitting(true);
    try {
      const res = await apiRequest<{ sale: ReceiptSale }>('/api/sales', {
        method: 'POST',
        idempotencyKey: key,
        body: {
          branchId: activeBranchId,
          sessionId: activeSession.id,
          customerId: cart.customer?.id ?? null,
          orderDiscountAmount: cart.orderDiscountAmount,
          notes: cart.notes || undefined,
          supervisorPin,
          items: cart.items.map((i) => ({
            variantId: i.variantId,
            quantity: i.quantity,
            discountAmount: i.discountAmount,
          })),
          payments,
        },
      });
      setCheckoutOpen(false);
      setPinModalOpen(false);
      setPendingPayments([]);
      setIdempotencyKey('');
      cart.clearCart();
      setReceiptSale(res.sale);
      qc.invalidateQueries({ queryKey: ['pos-catalog', activeBranchId] });
      qc.invalidateQueries({ queryKey: ['reports-overview'] });
      toast.success(`Venta ${res.sale.receiptNumber} registrada.`);
    } catch (err) {
      if (
        err instanceof ApiError &&
        (err.code === 'SUPERVISOR_PIN_REQUIRED' || err.code === 'INVALID_SUPERVISOR_PIN')
      ) {
        toast.error(err.message);
        setPendingPayments(payments);
        setPinModalOpen(true);
      } else {
        toast.error(err instanceof ApiError ? err.message : 'Error al procesar la venta.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleCheckoutConfirm = (
    payments: Array<{ method: PaymentMethod; amount: number; reference?: string }>,
  ) => {
    const maxDisc = Number(tenant?.cashierMaxDiscountPct ?? 5);
    if (
      user?.role === 'CASHIER' &&
      cart.totals.effectiveDiscountPct > maxDisc
    ) {
      setPendingPayments(payments);
      setPinModalOpen(true);
      return;
    }
    void executeSale(payments);
  };

  const handleOpenShift = async () => {
    const regId = openShiftRegId || registersData?.registers.find((r) => !r.openSession)?.id;
    if (!regId || !activeBranchId) {
      toast.error('No hay cajas disponibles en esta sucursal.');
      return;
    }
    try {
      await apiRequest('/api/cash/sessions/open', {
        method: 'POST',
        body: {
          branchId: activeBranchId,
          registerId: regId,
          openingAmount: Number(openShiftAmount) || 0,
        },
      });
      setOpenShiftOpen(false);
      toast.success('Turno de caja abierto correctamente.');
      void refetchSessions();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Error abriendo turno.');
    }
  };

  const themeRoot = dark ? 'dark bg-slate-950 text-slate-100' : 'bg-slate-100 text-slate-900';
  const surface = dark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200';
  const subtle = dark ? 'bg-slate-800/80 border-slate-700' : 'bg-slate-50 border-slate-200';

  return (
    <div className={`min-h-screen flex flex-col ${themeRoot}`}>
      {/* Top POS bar */}
      <header className={`no-print h-14 px-4 border-b flex items-center justify-between gap-3 shrink-0 ${surface}`}>
        <div className="flex items-center gap-3 min-w-0">
          <Link
            to="/dashboard"
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors ${subtle} hover:opacity-80`}
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Panel
          </Link>
          <select
            value={activeBranchId}
            onChange={(e) => setActiveBranchId(e.target.value)}
            className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold focus:outline-none ${subtle}`}
          >
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
          {activeSession ? (
            <span className="hidden md:inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2.5 py-1 text-[11px] font-semibold text-emerald-500">
              <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
              {activeSession.registerCode} · Turno Abierto
            </span>
          ) : (
            <button
              onClick={() => setOpenShiftOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/20 border border-amber-500/40 px-3 py-1 text-[11px] font-semibold text-amber-500 hover:bg-amber-500/30"
            >
              <AlertTriangle className="h-3.5 w-3.5" />
              Abrir Turno
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          <span className="hidden xl:inline text-[11px] opacity-60 font-mono-num">
            F2 Buscar · F4 Cliente · F8 Descuento · F9 Cobrar
          </span>
          <button
            onClick={toggleTheme}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors ${subtle}`}
            title="Cambiar tema POS Claro/Oscuro"
          >
            {dark ? <Sun className="h-3.5 w-3.5 text-amber-400" /> : <Moon className="h-3.5 w-3.5 text-indigo-600" />}
            {dark ? 'Claro' : 'Oscuro'}
          </button>
        </div>
      </header>

      {/* Main split */}
      <div className="no-print flex-1 grid lg:grid-cols-12 min-h-0">
        {/* Left: Catalog & Barcode */}
        <section className="lg:col-span-7 xl:col-span-8 flex flex-col min-h-0 p-3.5 gap-3">
          {!activeSession && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 flex items-center justify-between gap-3 text-sm">
              <div className="flex items-center gap-2 text-amber-500 font-medium">
                <AlertTriangle className="h-4.5 w-4.5 shrink-0" />
                No hay un turno de caja abierto en {activeBranch?.name}. Abre uno para cobrar ventas.
              </div>
              <button
                onClick={() => setOpenShiftOpen(true)}
                className="rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-xs px-3 py-1.5 shrink-0"
              >
                Abrir Caja
              </button>
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="h-4 w-4 opacity-50 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                ref={searchRef}
                autoFocus
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && search.trim()) {
                    e.preventDefault();
                    void handleBarcodeLookup(search);
                  }
                }}
                placeholder="Buscar producto o escanear código de barras + Enter (F2)"
                className={`w-full rounded-xl border pl-9 pr-10 py-2.5 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500 ${surface}`}
              />
              <Barcode className="h-4 w-4 opacity-40 absolute right-3 top-1/2 -translate-y-1/2" />
            </div>
          </div>

          {/* Categories strip */}
          <div className="flex gap-1.5 overflow-x-auto pb-1">
            <button
              onClick={() => setCatFilter('')}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold border whitespace-nowrap transition-colors ${
                catFilter === ''
                  ? 'bg-indigo-600 border-indigo-600 text-white'
                  : `${surface} opacity-80 hover:opacity-100`
              }`}
            >
              Todos
            </button>
            {catsData?.categories.map((c) => (
              <button
                key={c.id}
                onClick={() => setCatFilter(c.id)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold border whitespace-nowrap transition-colors ${
                  catFilter === c.id
                    ? 'bg-indigo-600 border-indigo-600 text-white'
                    : `${surface} opacity-80 hover:opacity-100`
                }`}
              >
                {c.name}
              </button>
            ))}
          </div>

          {/* Product Grid */}
          <div className="flex-1 overflow-y-auto grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-2.5 content-start pr-1">
            {filteredProducts.map((p) => {
              const totalStock = p.variants.reduce((s, v) => s + v.stockQty, 0);
              const prices = p.variants.map((v) => v.effectivePrice);
              const minPrice = Math.min(...prices);
              const maxPrice = Math.max(...prices);
              const isOut = totalStock <= 0 && !activeBranch?.allowNegativeStock;
              return (
                <button
                  key={p.id}
                  onClick={() => handleProductClick(p)}
                  className={`text-left rounded-2xl border p-3.5 transition-all flex flex-col justify-between gap-2 active:scale-[0.98] ${surface} hover:border-indigo-500 ${
                    isOut ? 'opacity-55' : ''
                  }`}
                >
                  <div>
                    <div className="flex items-start justify-between gap-1.5">
                      <span className="text-[10px] font-mono-num opacity-55 uppercase">
                        {p.hasVariants ? `${p.variants.length} var.` : p.variants[0]?.sku}
                      </span>
                      <span
                        className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md ${
                          totalStock <= 0
                            ? 'bg-rose-500/15 text-rose-500'
                            : totalStock <= 5
                              ? 'bg-amber-500/15 text-amber-500'
                              : 'bg-emerald-500/15 text-emerald-500'
                        }`}
                      >
                        {totalStock}
                      </span>
                    </div>
                    <p className="text-sm font-semibold leading-snug mt-1.5 line-clamp-2">
                      {p.name}
                    </p>
                  </div>

                  <div className="flex items-end justify-between gap-1 pt-1">
                    <span className="font-mono-num text-base font-extrabold text-indigo-500">
                      {minPrice === maxPrice ? fmt(minPrice) : `${fmt(minPrice)}+`}
                    </span>
                    {p.effectiveTaxRate === 0 && (
                      <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-500">
                        Exento
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
            {filteredProducts.length === 0 && (
              <div className="col-span-full py-12 text-center opacity-55 text-sm">
                No se encontraron productos para esta búsqueda.
              </div>
            )}
          </div>
        </section>

        {/* Right: Cart & Totals */}
        <aside className={`lg:col-span-5 xl:col-span-4 border-t lg:border-t-0 lg:border-l flex flex-col min-h-0 ${surface}`}>
          {/* Customer header */}
          <div className={`px-4 py-3 border-b flex items-center justify-between gap-2 ${dark ? 'border-slate-800' : 'border-slate-100'}`}>
            <button
              onClick={() => setCustomerModalOpen(true)}
              className={`flex-1 flex items-center gap-2 rounded-xl border px-3 py-2 text-left text-xs font-semibold transition-colors ${subtle} hover:border-indigo-500`}
            >
              <UserPlus className="h-4 w-4 text-indigo-500 shrink-0" />
              <span className="truncate">
                {cart.customer ? cart.customer.name : 'Consumidor Final (F4)'}
              </span>
            </button>
            {cart.customer && (
              <button
                onClick={() => cart.setCustomer(null)}
                className="p-2 rounded-lg text-rose-500 hover:bg-rose-500/10"
                title="Quitar cliente"
              >
                <X className="h-4 w-4" />
              </button>
            )}
            {cart.items.length > 0 && (
              <button
                onClick={cart.clearCart}
                className="p-2 rounded-lg text-rose-500 hover:bg-rose-500/10"
                title="Vaciar carrito"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
          </div>

          {/* Cart items */}
          <div className="flex-1 overflow-y-auto px-3 py-2 space-y-2 min-h-[200px]">
            {cart.items.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center opacity-45 py-10 text-center">
                <ShoppingBag className="h-10 w-10 mb-2" />
                <p className="text-sm font-medium">Carrito vacío</p>
                <p className="text-xs mt-0.5">Selecciona productos o escanea un código</p>
              </div>
            ) : (
              cart.items.map((item) => {
                const lineNet = item.unitPrice * item.quantity - item.discountAmount;
                return (
                  <div
                    key={item.variantId}
                    className={`rounded-xl border p-2.5 space-y-2 ${subtle}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold leading-tight truncate">
                          {item.productName}
                        </p>
                        <p className="text-[10px] opacity-60 font-mono-num">
                          {item.sku} · {fmt(item.unitPrice)} c/u
                          {item.taxRate === 0 ? ' · EX' : ` · IVA ${item.taxRate}%`}
                        </p>
                      </div>
                      <span className="font-mono-num text-sm font-bold shrink-0">
                        {fmt(Math.max(0, lineNet))}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <div className="inline-flex items-center rounded-lg border overflow-hidden border-slate-500/30">
                        <button
                          onClick={() => cart.updateQty(item.variantId, item.quantity - 1)}
                          className="p-1.5 hover:bg-indigo-500/15"
                        >
                          <Minus className="h-3.5 w-3.5" />
                        </button>
                        <span className="px-2.5 text-xs font-mono-num font-bold">
                          {item.quantity}
                        </span>
                        <button
                          onClick={() => cart.updateQty(item.variantId, item.quantity + 1)}
                          className="p-1.5 hover:bg-indigo-500/15"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="text-[10px] opacity-60">Desc:</span>
                        <input
                          type="number"
                          min="0"
                          step="any"
                          value={item.discountAmount || ''}
                          onChange={(e) =>
                            cart.updateLineDiscount(item.variantId, Number(e.target.value))
                          }
                          placeholder="0"
                          className={`w-20 rounded-md border px-2 py-1 text-right text-xs font-mono-num focus:outline-none focus:ring-1 focus:ring-indigo-500 ${surface}`}
                        />
                        <button
                          onClick={() => cart.removeItem(item.variantId)}
                          className="p-1 text-rose-500 hover:bg-rose-500/10 rounded"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Summary & Checkout button */}
          <div className={`p-4 border-t space-y-3 ${dark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-slate-50'}`}>
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="opacity-70">Descuento global (F8):</span>
              <input
                ref={discountRef}
                type="number"
                min="0"
                step="any"
                value={cart.orderDiscountAmount || ''}
                onChange={(e) =>
                  cart.setOrderDiscountAmount(Math.max(0, Number(e.target.value) || 0))
                }
                placeholder="0"
                className={`w-28 rounded-lg border px-2.5 py-1.5 text-right font-mono-num font-semibold focus:outline-none focus:ring-2 focus:ring-indigo-500 ${surface}`}
              />
            </div>

            <div className="space-y-1 text-xs">
              <div className="flex justify-between opacity-75">
                <span>Subtotal ({cart.itemCount} art.)</span>
                <span className="font-mono-num">{fmt(fromCents(cart.totals.grossSubtotalCents))}</span>
              </div>
              {cart.totals.totalDiscountCents > 0 && (
                <div className="flex justify-between text-amber-500 font-medium">
                  <span>Descuentos ({cart.totals.effectiveDiscountPct.toFixed(1)}%)</span>
                  <span className="font-mono-num">-{fmt(fromCents(cart.totals.totalDiscountCents))}</span>
                </div>
              )}
              <div className="flex justify-between opacity-70">
                <span>Base gravable</span>
                <span className="font-mono-num">{fmt(fromCents(cart.totals.taxBaseCents))}</span>
              </div>
              <div className="flex justify-between opacity-70">
                <span>IVA incluido</span>
                <span className="font-mono-num">{fmt(fromCents(cart.totals.taxAmountCents))}</span>
              </div>
            </div>

            <div className={`pt-2 border-t flex items-center justify-between ${dark ? 'border-slate-800' : 'border-slate-200'}`}>
              <span className="text-sm font-bold uppercase tracking-wide opacity-80">Total</span>
              <span className="font-mono-num text-3xl font-extrabold text-emerald-500">
                {fmt(fromCents(cart.totals.totalCents))}
              </span>
            </div>

            <button
              disabled={cart.items.length === 0 || !activeSession}
              onClick={() => {
                setIdempotencyKey(crypto.randomUUID());
                setCheckoutOpen(true);
              }}
              className="w-full inline-flex items-center justify-center gap-2 rounded-2xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white py-3.5 text-base font-bold shadow-lg shadow-emerald-600/20 transition-colors"
            >
              <CreditCard className="h-5 w-5" />
              Cobrar (F9)
            </button>
          </div>
        </aside>
      </div>

      {/* Variant selector modal */}
      <Modal
        open={Boolean(selectedProduct)}
        onClose={() => setSelectedProduct(null)}
        title={selectedProduct?.name ?? ''}
        subtitle="Selecciona la variante a agregar"
        dark={dark}
      >
        <div className="grid sm:grid-cols-2 gap-2.5">
          {selectedProduct?.variants.map((v) => (
            <button
              key={v.id}
              onClick={() => {
                cart.addItem({
                  variantId: v.id,
                  productName: `${selectedProduct.name} (${v.variantName})`,
                  sku: v.sku,
                  barcode: v.barcode,
                  unitPrice: v.effectivePrice,
                  taxRate: selectedProduct.effectiveTaxRate,
                  stockQty: v.stockQty,
                });
                setSelectedProduct(null);
              }}
              className={`rounded-xl border p-3.5 text-left transition-colors hover:border-indigo-500 ${subtle}`}
            >
              <p className="font-semibold text-sm">{v.variantName}</p>
              <p className="text-xs font-mono-num opacity-60 mt-0.5">{v.sku}</p>
              <div className="flex items-center justify-between mt-2">
                <span className="font-mono-num font-bold text-indigo-500">
                  {fmt(v.effectivePrice)}
                </span>
                <span className="text-xs font-mono-num opacity-75">Stock: {v.stockQty}</span>
              </div>
            </button>
          ))}
        </div>
      </Modal>

      {/* Customer picker modal */}
      <Modal
        open={customerModalOpen}
        onClose={() => setCustomerModalOpen(false)}
        title="Seleccionar Cliente"
        dark={dark}
      >
        <div className="space-y-3">
          <input
            autoFocus
            value={customerSearch}
            onChange={(e) => setCustomerSearch(e.target.value)}
            placeholder="Buscar por nombre, documento o teléfono..."
            className={`w-full rounded-xl border px-3.5 py-2.5 text-sm ${surface}`}
          />
          <button
            onClick={() => {
              cart.setCustomer(null);
              setCustomerModalOpen(false);
            }}
            className={`w-full text-left rounded-xl border p-3 text-sm font-medium ${subtle} hover:border-indigo-500`}
          >
            Consumidor Final (sin cliente específico)
          </button>
          <div className="max-h-72 overflow-y-auto space-y-1.5">
            {filteredCustomers.map((c) => (
              <button
                key={c.id}
                onClick={() => {
                  cart.setCustomer({
                    id: c.id,
                    name: c.name,
                    documentNumber: c.documentNumber,
                  });
                  setCustomerModalOpen(false);
                }}
                className={`w-full text-left rounded-xl border p-3 transition-colors hover:border-indigo-500 ${subtle}`}
              >
                <p className="font-semibold text-sm">{c.name}</p>
                <p className="text-xs opacity-65 font-mono-num">
                  {c.documentNumber ?? 'Sin doc.'} {c.phone ? `· ${c.phone}` : ''}
                </p>
              </button>
            ))}
          </div>
        </div>
      </Modal>

      {/* Open Shift quick modal */}
      <Modal
        open={openShiftOpen}
        onClose={() => setOpenShiftOpen(false)}
        title="Abrir Turno de Caja"
        dark={dark}
        size="sm"
      >
        <div className="space-y-3.5">
          <div>
            <label className="block text-xs font-semibold mb-1 opacity-80">Caja</label>
            <select
              value={
                openShiftRegId ||
                registersData?.registers.find((r) => !r.openSession)?.id ||
                ''
              }
              onChange={(e) => setOpenShiftRegId(e.target.value)}
              className={`w-full rounded-xl border px-3 py-2.5 text-sm ${surface}`}
            >
              {registersData?.registers
                .filter((r) => !r.openSession)
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} ({r.code})
                  </option>
                ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1 opacity-80">
              Base inicial en efectivo
            </label>
            <input
              type="number"
              min="0"
              step="any"
              value={openShiftAmount}
              onChange={(e) => setOpenShiftAmount(e.target.value)}
              className={`w-full rounded-xl border px-3 py-2.5 text-sm font-mono-num ${surface}`}
            />
          </div>
          <button
            onClick={() => void handleOpenShift()}
            className="w-full rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white py-2.5 text-sm font-bold"
          >
            Abrir Turno
          </button>
        </div>
      </Modal>

      <CheckoutModal
        open={checkoutOpen}
        onClose={() => setCheckoutOpen(false)}
        totalCents={cart.totals.totalCents}
        effectiveDiscountPct={cart.totals.effectiveDiscountPct}
        dark={dark}
        submitting={submitting}
        onConfirm={handleCheckoutConfirm}
      />

      <SupervisorPinModal
        open={pinModalOpen}
        onClose={() => setPinModalOpen(false)}
        description={`El descuento total (${cart.totals.effectiveDiscountPct.toFixed(1)}%) supera el límite autorizado para cajero (${tenant?.cashierMaxDiscountPct ?? 5}%).`}
        dark={dark}
        loading={submitting}
        onConfirm={(pin) => void executeSale(pendingPayments, pin)}
      />

      <ThermalReceiptModal
        sale={receiptSale}
        open={Boolean(receiptSale)}
        onClose={() => setReceiptSale(null)}
        dark={dark}
        onNewSale={() => {
          setReceiptSale(null);
          searchRef.current?.focus();
        }}
      />
    </div>
  );
}
