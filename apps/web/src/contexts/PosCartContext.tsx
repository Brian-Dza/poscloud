import { calculateSaleTotals, type CalculatedSaleTotals } from '@poscloud/shared';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useAuth } from './AuthContext';

export interface CartItem {
  variantId: string;
  productName: string;
  sku: string;
  barcode?: string | null;
  unitPrice: number;
  taxRate: number;
  stockQty: number;
  quantity: number;
  discountAmount: number;
}

export interface SelectedCustomer {
  id: string;
  name: string;
  documentNumber?: string | null;
}

interface PersistedCart {
  items: CartItem[];
  orderDiscountAmount: number;
  customer: SelectedCustomer | null;
  notes: string;
}

interface PosCartContextValue {
  items: CartItem[];
  orderDiscountAmount: number;
  customer: SelectedCustomer | null;
  notes: string;
  totals: CalculatedSaleTotals;
  itemCount: number;
  addItem: (item: Omit<CartItem, 'quantity' | 'discountAmount'>) => void;
  updateQty: (variantId: string, qty: number) => void;
  updateLineDiscount: (variantId: string, amount: number) => void;
  removeItem: (variantId: string) => void;
  setOrderDiscountAmount: (amount: number) => void;
  setCustomer: (customer: SelectedCustomer | null) => void;
  setNotes: (notes: string) => void;
  clearCart: () => void;
}

const PosCartContext = createContext<PosCartContextValue | null>(null);

export function PosCartProvider({ children }: { children: React.ReactNode }) {
  const { tenant, activeBranchId } = useAuth();
  const storageKey =
    tenant && activeBranchId
      ? `poscloud_cart:${tenant.id}:${activeBranchId}`
      : null;

  const [items, setItems] = useState<CartItem[]>([]);
  const [orderDiscountAmount, setOrderDiscountAmount] = useState(0);
  const [customer, setCustomer] = useState<SelectedCustomer | null>(null);
  const [notes, setNotes] = useState('');
  const [hydratedKey, setHydratedKey] = useState<string | null>(null);

  // Hydrate when tenant/branch changes
  useEffect(() => {
    if (!storageKey) {
      setItems([]);
      setOrderDiscountAmount(0);
      setCustomer(null);
      setNotes('');
      setHydratedKey(null);
      return;
    }
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as PersistedCart;
        setItems(Array.isArray(parsed.items) ? parsed.items : []);
        setOrderDiscountAmount(Number(parsed.orderDiscountAmount) || 0);
        setCustomer(parsed.customer ?? null);
        setNotes(parsed.notes ?? '');
      } else {
        setItems([]);
        setOrderDiscountAmount(0);
        setCustomer(null);
        setNotes('');
      }
    } catch {
      setItems([]);
    }
    setHydratedKey(storageKey);
  }, [storageKey]);

  // Persist changes
  useEffect(() => {
    if (!storageKey || hydratedKey !== storageKey) return;
    const payload: PersistedCart = {
      items,
      orderDiscountAmount,
      customer,
      notes,
    };
    localStorage.setItem(storageKey, JSON.stringify(payload));
  }, [storageKey, hydratedKey, items, orderDiscountAmount, customer, notes]);

  const addItem = useCallback(
    (incoming: Omit<CartItem, 'quantity' | 'discountAmount'>) => {
      setItems((prev) => {
        const idx = prev.findIndex((i) => i.variantId === incoming.variantId);
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = {
            ...next[idx]!,
            ...incoming,
            quantity: next[idx]!.quantity + 1,
          };
          return next;
        }
        return [...prev, { ...incoming, quantity: 1, discountAmount: 0 }];
      });
    },
    [],
  );

  const updateQty = useCallback((variantId: string, qty: number) => {
    if (qty <= 0) {
      setItems((prev) => prev.filter((i) => i.variantId !== variantId));
      return;
    }
    setItems((prev) =>
      prev.map((i) => (i.variantId === variantId ? { ...i, quantity: Math.trunc(qty) } : i)),
    );
  }, []);

  const updateLineDiscount = useCallback((variantId: string, amount: number) => {
    setItems((prev) =>
      prev.map((i) =>
        i.variantId === variantId
          ? { ...i, discountAmount: Math.max(0, Number(amount) || 0) }
          : i,
      ),
    );
  }, []);

  const removeItem = useCallback((variantId: string) => {
    setItems((prev) => prev.filter((i) => i.variantId !== variantId));
  }, []);

  const clearCart = useCallback(() => {
    setItems([]);
    setOrderDiscountAmount(0);
    setCustomer(null);
    setNotes('');
  }, []);

  const totals = useMemo(
    () =>
      calculateSaleTotals(
        items.map((i) => ({
          variantId: i.variantId,
          quantity: i.quantity,
          unitPrice: i.unitPrice,
          taxRate: i.taxRate,
          discountAmount: i.discountAmount,
        })),
        orderDiscountAmount,
      ),
    [items, orderDiscountAmount],
  );

  const itemCount = useMemo(
    () => items.reduce((s, i) => s + i.quantity, 0),
    [items],
  );

  return (
    <PosCartContext.Provider
      value={{
        items,
        orderDiscountAmount,
        customer,
        notes,
        totals,
        itemCount,
        addItem,
        updateQty,
        updateLineDiscount,
        removeItem,
        setOrderDiscountAmount,
        setCustomer,
        setNotes,
        clearCart,
      }}
    >
      {children}
    </PosCartContext.Provider>
  );
}

export function usePosCart() {
  const ctx = useContext(PosCartContext);
  if (!ctx) throw new Error('usePosCart debe usarse dentro de PosCartProvider');
  return ctx;
}
