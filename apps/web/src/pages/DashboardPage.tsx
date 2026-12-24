import { formatCurrency, PAYMENT_METHOD_LABELS, type PaymentMethod } from '@poscloud/shared';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeftRight,
  Download,
  Receipt,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { apiRequest, downloadCsv } from '../lib/api';

interface OverviewResponse {
  kpis: {
    totalSales: number;
    totalCost: number;
    grossMargin: number;
    marginPct: number;
    salesCount: number;
    avgTicket: number;
    totalTax: number;
    lowStockCount: number;
    inTransitTransfersCount: number;
  };
  inventoryValuation: {
    totalUnits: number;
    totalCostValue: number;
    totalRetailValue: number;
  };
  dailySeries: Array<{ date: string; sales: number; grossProfit: number; count: number }>;
  branchComparison: Array<{
    branchId: string;
    branchName: string;
    sales: number;
    grossProfit: number;
    count: number;
  }>;
  topProducts: Array<{ sku: string; name: string; qtySold: number; revenue: number; profit: number }>;
  paymentBreakdown: Array<{ method: PaymentMethod; amount: number }>;
}

export function DashboardPage() {
  const { tenant, branches } = useAuth();
  const toast = useToast();
  const [branchFilter, setBranchFilter] = useState<string>('');
  const [days, setDays] = useState<number>(30);

  const fromDate = new Date(Date.now() - (days - 1) * 86400000)
    .toISOString()
    .slice(0, 10);
  const toDate = new Date().toISOString().slice(0, 10);

  const { data, isLoading } = useQuery({
    queryKey: ['reports-overview', branchFilter, days],
    queryFn: () => {
      const params = new URLSearchParams({ from: fromDate, to: toDate });
      if (branchFilter) params.set('branchId', branchFilter);
      return apiRequest<OverviewResponse>(`/api/reports/overview?${params}`);
    },
  });

  const fmt = (n: number) =>
    formatCurrency(n, tenant?.currencyCode ?? 'COP', tenant?.currencySymbol ?? '$');

  const exportCsv = async (kind: 'sales' | 'inventory') => {
    try {
      const params = new URLSearchParams({ from: fromDate, to: toDate });
      if (branchFilter) params.set('branchId', branchFilter);
      await downloadCsv(`/api/reports/export/${kind}.csv?${params}`, `${kind}-${toDate}.csv`);
      toast.success(`Reporte ${kind === 'sales' ? 'de ventas' : 'de inventario'} descargado.`);
    } catch {
      toast.error('Error al exportar CSV.');
    }
  };

  const kpis = data?.kpis;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Panel de Control</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Resumen consolidado de ventas, margen bruto e inventario multi-sucursal
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={branchFilter}
            onChange={(e) => setBranchFilter(e.target.value)}
            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700"
          >
            <option value="">Todas las sucursales</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>

          <select
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700"
          >
            <option value={7}>Últimos 7 días</option>
            <option value={14}>Últimos 14 días</option>
            <option value={30}>Últimos 30 días</option>
            <option value={90}>Últimos 90 días</option>
          </select>

          <button
            onClick={() => void exportCsv('sales')}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3 py-2 text-sm font-medium text-slate-700"
          >
            <Download className="h-4 w-4" />
            Ventas CSV
          </button>
          <button
            onClick={() => void exportCsv('inventory')}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3 py-2 text-sm font-medium text-slate-700"
          >
            <Download className="h-4 w-4" />
            Stock CSV
          </button>
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Ventas Totales
            </span>
            <div className="h-9 w-9 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
              <Wallet className="h-4.5 w-4.5" />
            </div>
          </div>
          <p className="mt-3 text-2xl font-extrabold font-mono-num text-slate-900">
            {isLoading ? '...' : fmt(kpis?.totalSales ?? 0)}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            IVA incluido: <span className="font-mono-num">{fmt(kpis?.totalTax ?? 0)}</span>
          </p>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Margen Bruto
            </span>
            <div className="h-9 w-9 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <TrendingUp className="h-4.5 w-4.5" />
            </div>
          </div>
          <p className="mt-3 text-2xl font-extrabold font-mono-num text-emerald-700">
            {isLoading ? '...' : fmt(kpis?.grossMargin ?? 0)}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Rentabilidad: <span className="font-mono-num font-semibold">{kpis?.marginPct.toFixed(1) ?? 0}%</span>
          </p>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Tickets / Promedio
            </span>
            <div className="h-9 w-9 rounded-xl bg-sky-50 text-sky-600 flex items-center justify-center">
              <Receipt className="h-4.5 w-4.5" />
            </div>
          </div>
          <p className="mt-3 text-2xl font-extrabold font-mono-num text-slate-900">
            {isLoading ? '...' : `${kpis?.salesCount ?? 0}`}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Ticket promedio: <span className="font-mono-num font-semibold">{fmt(kpis?.avgTicket ?? 0)}</span>
          </p>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Alertas Operativas
            </span>
            <div className="h-9 w-9 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center">
              <AlertTriangle className="h-4.5 w-4.5" />
            </div>
          </div>
          <div className="mt-3 flex items-baseline gap-4">
            <div>
              <p className="text-2xl font-extrabold font-mono-num text-amber-700">
                {kpis?.lowStockCount ?? 0}
              </p>
              <p className="text-[11px] text-slate-500">Stock bajo</p>
            </div>
            <div className="border-l border-slate-200 pl-4">
              <p className="text-2xl font-extrabold font-mono-num text-indigo-700 flex items-center gap-1">
                {kpis?.inTransitTransfersCount ?? 0}
                <ArrowLeftRight className="h-4 w-4 text-indigo-400" />
              </p>
              <p className="text-[11px] text-slate-500">En tránsito</p>
            </div>
          </div>
        </div>
      </div>

      {/* Charts */}
      <div className="grid lg:grid-cols-12 gap-4">
        <div className="lg:col-span-8 bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
          <h2 className="text-base font-bold text-slate-900 mb-4">
            Tendencia de Ventas y Utilidad Bruta
          </h2>
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data?.dailySeries ?? []}>
                <defs>
                  <linearGradient id="salesGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#4f46e5" stopOpacity={0.25} />
                    <stop offset="95%" stopColor="#4f46e5" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="profitGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#10b981" stopOpacity={0.25} />
                    <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#64748b' }} />
                <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                <Tooltip formatter={(val) => fmt(Number(val ?? 0))} />
                <Area
                  type="monotone"
                  dataKey="sales"
                  name="Ventas"
                  stroke="#4f46e5"
                  strokeWidth={2.5}
                  fill="url(#salesGrad)"
                />
                <Area
                  type="monotone"
                  dataKey="grossProfit"
                  name="Margen Bruto"
                  stroke="#10b981"
                  strokeWidth={2}
                  fill="url(#profitGrad)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-4 bg-white rounded-2xl border border-slate-200 p-5 shadow-sm flex flex-col">
          <h2 className="text-base font-bold text-slate-900 mb-4">
            Comparativa por Sucursal
          </h2>
          <div className="h-56 w-full flex-1">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data?.branchComparison ?? []}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="branchName" tick={{ fontSize: 10, fill: '#64748b' }} />
                <YAxis tick={{ fontSize: 10, fill: '#64748b' }} />
                <Tooltip formatter={(val) => fmt(Number(val ?? 0))} />
                <Bar dataKey="sales" name="Ventas" fill="#4f46e5" radius={[8, 8, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-4 pt-3 border-t border-slate-100 grid grid-cols-2 gap-2 text-xs">
            <div className="rounded-xl bg-slate-50 p-2.5">
              <p className="text-slate-500">Valor Inv. (Costo)</p>
              <p className="font-mono-num font-bold text-slate-900 mt-0.5">
                {fmt(data?.inventoryValuation.totalCostValue ?? 0)}
              </p>
            </div>
            <div className="rounded-xl bg-slate-50 p-2.5">
              <p className="text-slate-500">Valor Inv. (Venta)</p>
              <p className="font-mono-num font-bold text-indigo-700 mt-0.5">
                {fmt(data?.inventoryValuation.totalRetailValue ?? 0)}
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Tables */}
      <div className="grid lg:grid-cols-12 gap-4">
        <div className="lg:col-span-8 bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100">
            <h2 className="text-base font-bold text-slate-900">Productos más vendidos</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs uppercase text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="text-left px-4 py-2.5">SKU / Producto</th>
                  <th className="text-right px-4 py-2.5">Unidades</th>
                  <th className="text-right px-4 py-2.5">Ingresos</th>
                  <th className="text-right px-4 py-2.5">Utilidad</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(data?.topProducts ?? []).length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-4 py-6 text-center text-slate-400">
                      Sin ventas en el periodo seleccionado.
                    </td>
                  </tr>
                )}
                {data?.topProducts.map((p) => (
                  <tr key={p.sku} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5">
                      <p className="font-medium text-slate-900">{p.name}</p>
                      <p className="text-xs font-mono-num text-slate-500">{p.sku}</p>
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono-num">{p.qtySold}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num font-semibold">
                      {fmt(p.revenue)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono-num text-emerald-700 font-semibold">
                      {fmt(p.profit)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="lg:col-span-4 bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
          <h2 className="text-base font-bold text-slate-900 mb-3">Métodos de Pago</h2>
          <div className="space-y-3">
            {(data?.paymentBreakdown ?? []).length === 0 && (
              <p className="text-sm text-slate-400 py-4 text-center">Sin pagos registrados.</p>
            )}
            {data?.paymentBreakdown.map((pb) => {
              const total = data.paymentBreakdown.reduce((s, x) => s + x.amount, 0) || 1;
              const pct = (pb.amount / total) * 100;
              return (
                <div key={pb.method}>
                  <div className="flex items-center justify-between text-sm mb-1">
                    <span className="font-medium text-slate-700">
                      {PAYMENT_METHOD_LABELS[pb.method]}
                    </span>
                    <span className="font-mono-num font-semibold text-slate-900">
                      {fmt(pb.amount)} ({pct.toFixed(0)}%)
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full bg-indigo-600 rounded-full"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
