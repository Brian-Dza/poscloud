export const ROLES = [
  'SUPER_ADMIN',
  'TENANT_ADMIN',
  'BRANCH_MANAGER',
  'CASHIER',
  'INVENTORY_CLERK',
] as const;
export type Role = (typeof ROLES)[number];

export const TENANT_ROLES = [
  'TENANT_ADMIN',
  'BRANCH_MANAGER',
  'CASHIER',
  'INVENTORY_CLERK',
] as const;
export type TenantRole = (typeof TENANT_ROLES)[number];

export const TENANT_STATUSES = ['ACTIVE', 'SUSPENDED'] as const;
export type TenantStatus = (typeof TENANT_STATUSES)[number];

export const MOVEMENT_TYPES = [
  'SALE',
  'SALE_VOID',
  'RETURN_RESTOCK',
  'RETURN_DAMAGED',
  'PURCHASE_RECEIPT',
  'TRANSFER_OUT',
  'TRANSFER_IN',
  'TRANSFER_LOSS',
  'TRANSFER_CANCEL_RETURN',
  'ADJUSTMENT_IN',
  'ADJUSTMENT_OUT',
] as const;
export type MovementType = (typeof MOVEMENT_TYPES)[number];

export const TRANSFER_STATUSES = [
  'DRAFT',
  'IN_TRANSIT',
  'RECEIVED',
  'RECEIVED_WITH_DISCREPANCY',
  'CANCELLED',
] as const;
export type TransferStatus = (typeof TRANSFER_STATUSES)[number];

export const PURCHASE_STATUSES = [
  'DRAFT',
  'ORDERED',
  'PARTIALLY_RECEIVED',
  'RECEIVED',
  'CANCELLED',
] as const;
export type PurchaseStatus = (typeof PURCHASE_STATUSES)[number];

export const CASH_SESSION_STATUSES = ['OPEN', 'CLOSED'] as const;
export type CashSessionStatus = (typeof CASH_SESSION_STATUSES)[number];

export const CASH_MOVEMENT_TYPES = [
  'CASH_IN',
  'CASH_OUT',
  'SALE_CASH',
  'REFUND_CASH',
] as const;
export type CashMovementType = (typeof CASH_MOVEMENT_TYPES)[number];

export const PAYMENT_METHODS = ['CASH', 'CARD', 'TRANSFER', 'OTHER'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const SALE_STATUSES = [
  'COMPLETED',
  'PARTIALLY_RETURNED',
  'RETURNED',
  'VOIDED',
] as const;
export type SaleStatus = (typeof SALE_STATUSES)[number];

export const RETURN_DISPOSITIONS = ['RESTOCK', 'DAMAGED'] as const;
export type ReturnDisposition = (typeof RETURN_DISPOSITIONS)[number];

export const ROLE_LABELS: Record<Role, string> = {
  SUPER_ADMIN: 'Super Admin',
  TENANT_ADMIN: 'Administrador',
  BRANCH_MANAGER: 'Gerente de Sucursal',
  CASHIER: 'Cajero',
  INVENTORY_CLERK: 'Bodeguero',
};

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  CASH: 'Efectivo',
  CARD: 'Tarjeta',
  TRANSFER: 'Transferencia',
  OTHER: 'Otro',
};

export const MOVEMENT_TYPE_LABELS: Record<MovementType, string> = {
  SALE: 'Venta POS',
  SALE_VOID: 'Anulación de venta',
  RETURN_RESTOCK: 'Devolución (Reingreso)',
  RETURN_DAMAGED: 'Devolución (Merma)',
  PURCHASE_RECEIPT: 'Recepción de compra',
  TRANSFER_OUT: 'Salida por transferencia',
  TRANSFER_IN: 'Entrada por transferencia',
  TRANSFER_LOSS: 'Pérdida/Daño en transferencia',
  TRANSFER_CANCEL_RETURN: 'Reverso por transferencia cancelada',
  ADJUSTMENT_IN: 'Ajuste manual (+)',
  ADJUSTMENT_OUT: 'Ajuste manual (-)',
};

export const TRANSFER_STATUS_LABELS: Record<TransferStatus, string> = {
  DRAFT: 'Borrador',
  IN_TRANSIT: 'En tránsito',
  RECEIVED: 'Recibida',
  RECEIVED_WITH_DISCREPANCY: 'Recibida con discrepancia',
  CANCELLED: 'Cancelada',
};

export const PURCHASE_STATUS_LABELS: Record<PurchaseStatus, string> = {
  DRAFT: 'Borrador',
  ORDERED: 'Ordenada',
  PARTIALLY_RECEIVED: 'Recibida parcial',
  RECEIVED: 'Recibida',
  CANCELLED: 'Cancelada',
};

export const SALE_STATUS_LABELS: Record<SaleStatus, string> = {
  COMPLETED: 'Completada',
  PARTIALLY_RETURNED: 'Devolución parcial',
  RETURNED: 'Devuelta',
  VOIDED: 'Anulada',
};
