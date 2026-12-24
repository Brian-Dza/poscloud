import { z } from 'zod';
import {
  MOVEMENT_TYPES,
  PAYMENT_METHODS,
  PURCHASE_STATUSES,
  RETURN_DISPOSITIONS,
  SALE_STATUSES,
  TENANT_ROLES,
  TENANT_STATUSES,
  TRANSFER_STATUSES,
} from './enums.js';

const uuidSchema = z.string().uuid('ID inválido');
const emailSchema = z.string().trim().toLowerCase().email('Correo inválido').max(254);
const nonNegativeNum = z.coerce.number().finite().min(0);
const positiveNum = z.coerce.number().finite().positive();
const positiveInt = z.coerce.number().int().positive();
const nonNegativeInt = z.coerce.number().int().min(0);
const pinSchema = z
  .string()
  .trim()
  .regex(/^\d{4,6}$/, 'El PIN debe tener entre 4 y 6 dígitos');

export const strongPasswordSchema = z
  .string()
  .min(10, 'La contraseña debe tener al menos 10 caracteres')
  .max(100, 'La contraseña no puede superar los 100 caracteres')
  .regex(/[a-z]/, 'La contraseña debe incluir al menos una letra minúscula')
  .regex(/[A-Z]/, 'La contraseña debe incluir al menos una letra mayúscula')
  .regex(/\d/, 'La contraseña debe incluir al menos un número')
  .regex(
    /[^A-Za-z0-9]/,
    'La contraseña debe incluir al menos un carácter especial',
  );

const isoDateParamSchema = z
  .string()
  .trim()
  .refine((val) => !Number.isNaN(Date.parse(val)), 'Fecha inválida');

// ---- Auth ----
export const registerTenantSchema = z.object({
  companyName: z.string().trim().min(2).max(120),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Solo minúsculas, números y guiones')
    .min(2)
    .max(60)
    .optional(),
  currencyCode: z.string().trim().toUpperCase().min(3).max(5).default('COP'),
  currencySymbol: z.string().trim().min(1).max(5).default('$'),
  defaultTaxRate: nonNegativeNum.max(50).default(19),
  taxId: z.string().trim().max(60).optional(),
  branchName: z.string().trim().min(2).max(100).default('Sucursal Principal'),
  adminName: z.string().trim().min(2).max(100),
  adminEmail: emailSchema,
  password: strongPasswordSchema,
  supervisorPin: pinSchema.optional(),
});

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Contraseña requerida').max(128),
  tenantSlug: z.string().trim().toLowerCase().max(60).optional(),
});

export const refreshSchema = z.object({
  refreshToken: z.string().min(1).max(512).optional(),
});

export const logoutSchema = z
  .object({
    refreshToken: z.string().min(1).max(512).optional(),
  })
  .optional()
  .default({});

// ---- Super Admin ----
export const createTenantAdminSchema = z.object({
  name: z.string().trim().min(2).max(120),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
    .min(2)
    .max(60),
  planName: z.string().trim().min(2).max(40).default('Inicial'),
  maxBranches: positiveInt.max(500).default(3),
  maxUsers: positiveInt.max(2000).default(10),
  currencyCode: z.string().trim().toUpperCase().min(3).max(5).default('COP'),
  currencySymbol: z.string().trim().min(1).max(5).default('$'),
  defaultTaxRate: nonNegativeNum.max(50).default(19),
  branchName: z.string().trim().min(2).max(100).default('Sucursal Principal'),
  adminName: z.string().trim().min(2).max(100),
  adminEmail: emailSchema,
  adminPassword: strongPasswordSchema,
});

export const updateTenantAdminSchema = z.object({
  status: z.enum(TENANT_STATUSES).optional(),
  planName: z.string().trim().min(2).max(40).optional(),
  maxBranches: positiveInt.max(500).optional(),
  maxUsers: positiveInt.max(2000).optional(),
});

// ---- Tenant Settings ----
export const updateTenantSettingsSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  currencyCode: z.string().trim().toUpperCase().min(3).max(5).optional(),
  currencySymbol: z.string().trim().min(1).max(5).optional(),
  defaultTaxRate: nonNegativeNum.max(50).optional(),
  cashierMaxDiscountPct: nonNegativeNum.max(100).optional(),
  taxId: z.string().trim().max(60).nullable().optional(),
  receiptHeader: z.string().trim().max(300).nullable().optional(),
  receiptFooter: z.string().trim().max(300).nullable().optional(),
});

// ---- Branches & Registers ----
export const createBranchSchema = z.object({
  code: z.string().trim().toUpperCase().min(2).max(20),
  name: z.string().trim().min(2).max(120),
  address: z.string().trim().max(200).optional(),
  phone: z.string().trim().max(40).optional(),
  allowNegativeStock: z.boolean().default(false),
  defaultTaxRate: nonNegativeNum.max(50).nullable().optional(),
});

export const updateBranchSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  address: z.string().trim().max(200).nullable().optional(),
  phone: z.string().trim().max(40).nullable().optional(),
  allowNegativeStock: z.boolean().optional(),
  defaultTaxRate: nonNegativeNum.max(50).nullable().optional(),
  isActive: z.boolean().optional(),
});

export const createCashRegisterSchema = z.object({
  code: z.string().trim().toUpperCase().min(2).max(20),
  name: z.string().trim().min(2).max(80),
});

export const updateCashRegisterSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  isActive: z.boolean().optional(),
});

// ---- Users ----
export const createUserSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: emailSchema,
  password: strongPasswordSchema,
  role: z.enum(TENANT_ROLES),
  branchIds: z.array(uuidSchema).default([]),
  supervisorPin: pinSchema.nullable().optional(),
  isActive: z.boolean().default(true),
});

export const updateUserSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  role: z.enum(TENANT_ROLES).optional(),
  branchIds: z.array(uuidSchema).optional(),
  password: strongPasswordSchema.optional(),
  supervisorPin: pinSchema.nullable().optional(),
  isActive: z.boolean().optional(),
});

// ---- Catalog ----
export const createCategorySchema = z.object({
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(300).optional(),
});

export const updateCategorySchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  description: z.string().trim().max(300).nullable().optional(),
  isActive: z.boolean().optional(),
});

export const variantInputSchema = z.object({
  id: uuidSchema.optional(),
  sku: z.string().trim().toUpperCase().min(1).max(60),
  barcode: z.string().trim().max(80).nullable().optional(),
  variantName: z.string().trim().min(1).max(120).default('Estándar'),
  attributes: z.record(z.string(), z.unknown()).optional(),
  basePrice: nonNegativeNum,
  defaultCost: nonNegativeNum.default(0),
  isDefault: z.boolean().optional(),
  isActive: z.boolean().optional(),
});

export const createProductSchema = z.object({
  categoryId: uuidSchema.nullable().optional(),
  name: z.string().trim().min(1).max(160),
  description: z.string().trim().max(500).nullable().optional(),
  hasVariants: z.boolean().default(false),
  taxRate: nonNegativeNum.max(50).nullable().optional(),
  variants: z.array(variantInputSchema).min(1, 'Debe incluir al menos una variante o precio base'),
});

export const updateProductSchema = z.object({
  categoryId: uuidSchema.nullable().optional(),
  name: z.string().trim().min(1).max(160).optional(),
  description: z.string().trim().max(500).nullable().optional(),
  hasVariants: z.boolean().optional(),
  taxRate: nonNegativeNum.max(50).nullable().optional(),
  isActive: z.boolean().optional(),
  variants: z.array(variantInputSchema).optional(),
});

export const upsertBranchOverrideSchema = z.object({
  branchId: uuidSchema,
  priceOverride: nonNegativeNum.nullable().optional(),
  minStock: nonNegativeInt.optional(),
  isActiveInBranch: z.boolean().optional(),
});

// ---- Inventory ----
export const inventoryAdjustmentSchema = z.object({
  branchId: uuidSchema,
  variantId: uuidSchema,
  type: z.enum(['ADJUSTMENT_IN', 'ADJUSTMENT_OUT']),
  quantity: positiveInt,
  unitCost: nonNegativeNum.optional(),
  reason: z.string().trim().min(3, 'El motivo es obligatorio').max(300),
});

// ---- Transfers ----
export const createTransferSchema = z.object({
  fromBranchId: uuidSchema,
  toBranchId: uuidSchema,
  notes: z.string().trim().max(400).optional(),
  items: z
    .array(
      z.object({
        variantId: uuidSchema,
        sentQty: positiveInt,
      }),
    )
    .min(1, 'Debe incluir al menos un producto'),
});

export const receiveTransferSchema = z.object({
  notes: z.string().trim().max(400).optional(),
  items: z
    .array(
      z.object({
        variantId: uuidSchema,
        receivedQty: nonNegativeInt,
        damagedQty: nonNegativeInt.default(0),
        discrepancyNote: z.string().trim().max(300).optional(),
      }),
    )
    .min(1),
});

// ---- Purchases ----
export const createSupplierSchema = z.object({
  name: z.string().trim().min(2).max(140),
  taxId: z.string().trim().max(60).optional(),
  email: emailSchema.nullable().optional().or(z.literal('')),
  phone: z.string().trim().max(40).optional(),
  address: z.string().trim().max(200).optional(),
  notes: z.string().trim().max(400).optional(),
});

export const updateSupplierSchema = createSupplierSchema.partial().extend({
  isActive: z.boolean().optional(),
});

export const createPurchaseOrderSchema = z.object({
  supplierId: uuidSchema,
  branchId: uuidSchema,
  notes: z.string().trim().max(400).optional(),
  orderImmediately: z.boolean().default(false),
  items: z
    .array(
      z.object({
        variantId: uuidSchema,
        orderedQty: positiveInt,
        unitCost: nonNegativeNum,
      }),
    )
    .min(1, 'Debe agregar al menos un artículo'),
});

export const receivePurchaseOrderSchema = z.object({
  notes: z.string().trim().max(400).optional(),
  items: z
    .array(
      z.object({
        variantId: uuidSchema,
        receivedQty: positiveInt,
        unitCost: nonNegativeNum.optional(),
      }),
    )
    .min(1),
});

// ---- Customers ----
export const createCustomerSchema = z.object({
  name: z.string().trim().min(2).max(140),
  documentNumber: z.string().trim().max(50).optional(),
  email: emailSchema.nullable().optional().or(z.literal('')),
  phone: z.string().trim().max(40).optional(),
  address: z.string().trim().max(200).optional(),
  notes: z.string().trim().max(400).optional(),
});

export const updateCustomerSchema = createCustomerSchema.partial().extend({
  isActive: z.boolean().optional(),
});

// ---- Cash ----
export const openCashSessionSchema = z.object({
  branchId: uuidSchema,
  registerId: uuidSchema,
  openingAmount: nonNegativeNum,
});

export const cashMovementSchema = z.object({
  type: z.enum(['CASH_IN', 'CASH_OUT']),
  amount: positiveNum,
  reason: z.string().trim().min(3).max(300),
  supervisorPin: z.string().trim().optional(),
});

export const closeCashSessionSchema = z.object({
  countedCash: nonNegativeNum,
  closingNotes: z.string().trim().max(400).optional(),
  supervisorPin: z.string().trim().optional(),
});

// ---- Sales & Returns ----
export const createSaleSchema = z.object({
  branchId: uuidSchema,
  sessionId: uuidSchema,
  customerId: uuidSchema.nullable().optional(),
  idempotencyKey: z.string().trim().min(8).max(120).optional(),
  orderDiscountAmount: nonNegativeNum.default(0),
  notes: z.string().trim().max(300).optional(),
  supervisorPin: z.string().trim().optional(),
  items: z
    .array(
      z.object({
        variantId: uuidSchema,
        quantity: positiveInt,
        discountAmount: nonNegativeNum.default(0),
      }),
    )
    .min(1, 'El carrito no puede estar vacío'),
  payments: z
    .array(
      z.object({
        method: z.enum(PAYMENT_METHODS),
        amount: positiveNum,
        reference: z.string().trim().max(100).optional(),
      }),
    )
    .min(1, 'Debe registrar al menos un método de pago'),
});

export const voidSaleSchema = z.object({
  reason: z.string().trim().min(3, 'Debe indicar el motivo de anulación').max(300),
  sessionId: uuidSchema.optional(),
  supervisorPin: z.string().trim().optional(),
});

export const createReturnSchema = z.object({
  idempotencyKey: z.string().trim().min(8).max(120).optional(),
  sessionId: uuidSchema.optional(),
  reason: z.string().trim().min(3, 'Debe indicar el motivo de devolución').max(300),
  refundMethod: z.enum(['CASH', 'CARD', 'TRANSFER']).default('CASH'),
  supervisorPin: z.string().trim().optional(),
  items: z
    .array(
      z.object({
        saleItemId: uuidSchema,
        quantity: positiveInt,
        disposition: z.enum(RETURN_DISPOSITIONS),
      }),
    )
    .min(1, 'Debe seleccionar al menos un producto a devolver'),
});

// ---- Query Parameter Schemas ----
export const listInventoryMovementsQuerySchema = z.object({
  branchId: uuidSchema.optional(),
  variantId: uuidSchema.optional(),
  type: z.enum(MOVEMENT_TYPES).optional(),
  from: isoDateParamSchema.optional(),
  to: isoDateParamSchema.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});

export const listSalesQuerySchema = z.object({
  branchId: uuidSchema.optional(),
  status: z.enum(SALE_STATUSES).optional(),
  from: isoDateParamSchema.optional(),
  to: isoDateParamSchema.optional(),
  search: z.string().trim().max(120).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(80),
});

export const listTransfersQuerySchema = z.object({
  status: z.enum(TRANSFER_STATUSES).optional(),
});

export const listPurchaseOrdersQuerySchema = z.object({
  branchId: uuidSchema.optional(),
  status: z.enum(PURCHASE_STATUSES).optional(),
});

export const reportsDateRangeQuerySchema = z.object({
  branchId: uuidSchema.optional(),
  from: isoDateParamSchema.optional(),
  to: isoDateParamSchema.optional(),
});

export const reportsInventoryExportQuerySchema = z.object({
  branchId: uuidSchema.optional(),
});

export type RegisterTenantInput = z.infer<typeof registerTenantSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type CreateProductInput = z.infer<typeof createProductSchema>;
export type CreateSaleInput = z.infer<typeof createSaleSchema>;
export type CreateReturnInput = z.infer<typeof createReturnSchema>;
