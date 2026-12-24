import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

// ---- Enums ----
export const tenantStatusEnum = pgEnum('tenant_status', ['ACTIVE', 'SUSPENDED']);

export const roleEnum = pgEnum('user_role', [
  'SUPER_ADMIN',
  'TENANT_ADMIN',
  'BRANCH_MANAGER',
  'CASHIER',
  'INVENTORY_CLERK',
]);

export const movementTypeEnum = pgEnum('movement_type', [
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
]);

export const transferStatusEnum = pgEnum('transfer_status', [
  'DRAFT',
  'IN_TRANSIT',
  'RECEIVED',
  'RECEIVED_WITH_DISCREPANCY',
  'CANCELLED',
]);

export const purchaseStatusEnum = pgEnum('purchase_status', [
  'DRAFT',
  'ORDERED',
  'PARTIALLY_RECEIVED',
  'RECEIVED',
  'CANCELLED',
]);

export const cashSessionStatusEnum = pgEnum('cash_session_status', [
  'OPEN',
  'CLOSED',
]);

export const cashMovementTypeEnum = pgEnum('cash_movement_type', [
  'CASH_IN',
  'CASH_OUT',
  'SALE_CASH',
  'REFUND_CASH',
]);

export const paymentMethodEnum = pgEnum('payment_method', [
  'CASH',
  'CARD',
  'TRANSFER',
  'OTHER',
]);

export const saleStatusEnum = pgEnum('sale_status', [
  'COMPLETED',
  'PARTIALLY_RETURNED',
  'RETURNED',
  'VOIDED',
]);

export const returnDispositionEnum = pgEnum('return_disposition', [
  'RESTOCK',
  'DAMAGED',
]);

// ---- 1. Tenants ----
export const tenants = pgTable(
  'tenants',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    status: tenantStatusEnum('status').notNull().default('ACTIVE'),
    planName: text('plan_name').notNull().default('Inicial'),
    maxBranches: integer('max_branches').notNull().default(3),
    maxUsers: integer('max_users').notNull().default(10),
    currencyCode: text('currency_code').notNull().default('COP'),
    currencySymbol: text('currency_symbol').notNull().default('$'),
    defaultTaxRate: numeric('default_tax_rate', { precision: 5, scale: 2 })
      .notNull()
      .default('19.00'),
    cashierMaxDiscountPct: numeric('cashier_max_discount_pct', {
      precision: 5,
      scale: 2,
    })
      .notNull()
      .default('5.00'),
    taxId: text('tax_id'),
    receiptHeader: text('receipt_header'),
    receiptFooter: text('receipt_footer').default('¡Gracias por su compra!'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [uniqueIndex('tenants_slug_uidx').on(t.slug)],
);

// ---- 2. Users ----
export const users = pgTable(
  'users',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id').references(() => tenants.id, {
      onDelete: 'cascade',
    }),
    isSuperAdmin: boolean('is_super_admin').notNull().default(false),
    role: roleEnum('role').notNull().default('CASHIER'),
    name: text('name').notNull(),
    email: text('email').notNull(),
    passwordHash: text('password_hash').notNull(),
    supervisorPinHash: text('supervisor_pin_hash'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('users_tenant_email_uidx').on(t.tenantId, t.email),
    uniqueIndex('users_super_admin_email_uidx')
      .on(t.email)
      .where(sql`${t.isSuperAdmin} = true`),
    index('users_email_idx').on(t.email),
    index('users_tenant_idx').on(t.tenantId),
  ],
);

// ---- 3. Refresh Tokens ----
export const refreshTokens = pgTable(
  'refresh_tokens',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('refresh_tokens_hash_uidx').on(t.tokenHash),
    index('refresh_tokens_user_idx').on(t.userId),
  ],
);

// ---- 4. Branches ----
export const branches = pgTable(
  'branches',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    name: text('name').notNull(),
    address: text('address'),
    phone: text('phone'),
    allowNegativeStock: boolean('allow_negative_stock').notNull().default(false),
    defaultTaxRate: numeric('default_tax_rate', { precision: 5, scale: 2 }),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('branches_tenant_code_uidx').on(t.tenantId, t.code),
    index('branches_tenant_idx').on(t.tenantId),
  ],
);

// ---- 5. User Branches ----
export const userBranches = pgTable(
  'user_branches',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'cascade' }),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.branchId] }),
    index('user_branches_tenant_idx').on(t.tenantId),
  ],
);

// ---- 6. Categories ----
export const categories = pgTable(
  'categories',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('categories_tenant_name_uidx').on(t.tenantId, t.name),
    index('categories_tenant_idx').on(t.tenantId),
  ],
);

// ---- 7. Products ----
export const products = pgTable(
  'products',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    categoryId: uuid('category_id').references(() => categories.id, {
      onDelete: 'set null',
    }),
    name: text('name').notNull(),
    description: text('description'),
    hasVariants: boolean('has_variants').notNull().default(false),
    taxRate: numeric('tax_rate', { precision: 5, scale: 2 }),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index('products_tenant_idx').on(t.tenantId, t.name)],
);

// ---- 8. Product Variants ----
export const productVariants = pgTable(
  'product_variants',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    sku: text('sku').notNull(),
    barcode: text('barcode'),
    variantName: text('variant_name').notNull().default('Estándar'),
    attributes: jsonb('attributes').$type<Record<string, unknown>>(),
    isDefault: boolean('is_default').notNull().default(false),
    basePrice: numeric('base_price', { precision: 12, scale: 2 }).notNull(),
    defaultCost: numeric('default_cost', { precision: 14, scale: 4 })
      .notNull()
      .default('0.0000'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('variants_tenant_sku_uidx').on(t.tenantId, t.sku),
    uniqueIndex('variants_tenant_barcode_uidx')
      .on(t.tenantId, t.barcode)
      .where(sql`${t.barcode} IS NOT NULL`),
    index('variants_tenant_product_idx').on(t.tenantId, t.productId),
  ],
);

// ---- 9. Branch Inventory ----
export const branchInventory = pgTable(
  'branch_inventory',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'cascade' }),
    variantId: uuid('variant_id')
      .notNull()
      .references(() => productVariants.id, { onDelete: 'cascade' }),
    quantity: integer('quantity').notNull().default(0),
    minStock: integer('min_stock').notNull().default(5),
    averageCost: numeric('average_cost', { precision: 14, scale: 4 })
      .notNull()
      .default('0.0000'),
    priceOverride: numeric('price_override', { precision: 12, scale: 2 }),
    isActiveInBranch: boolean('is_active_in_branch').notNull().default(true),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('branch_inv_tenant_branch_variant_uidx').on(
      t.tenantId,
      t.branchId,
      t.variantId,
    ),
    index('branch_inv_tenant_variant_idx').on(t.tenantId, t.variantId),
  ],
);

// ---- 10. Inventory Movements (Kardex) ----
export const inventoryMovements = pgTable(
  'inventory_movements',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'cascade' }),
    variantId: uuid('variant_id')
      .notNull()
      .references(() => productVariants.id, { onDelete: 'cascade' }),
    type: movementTypeEnum('type').notNull(),
    quantityDelta: integer('quantity_delta').notNull(),
    balanceAfter: integer('balance_after').notNull(),
    unitCost: numeric('unit_cost', { precision: 14, scale: 4 })
      .notNull()
      .default('0.0000'),
    referenceType: text('reference_type'),
    referenceId: text('reference_id'),
    reason: text('reason'),
    createdByUserId: uuid('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('inv_mov_tenant_created_idx').on(t.tenantId, t.createdAt),
    index('inv_mov_tenant_branch_variant_idx').on(
      t.tenantId,
      t.branchId,
      t.variantId,
    ),
  ],
);

// ---- 11. Stock Transfers ----
export const stockTransfers = pgTable(
  'stock_transfers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    transferNumber: text('transfer_number').notNull(),
    fromBranchId: uuid('from_branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'restrict' }),
    toBranchId: uuid('to_branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'restrict' }),
    status: transferStatusEnum('status').notNull().default('DRAFT'),
    notes: text('notes'),
    createdByUserId: uuid('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    dispatchedByUserId: uuid('dispatched_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    dispatchedAt: timestamp('dispatched_at', { withTimezone: true }),
    receivedByUserId: uuid('received_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    receivedAt: timestamp('received_at', { withTimezone: true }),
    cancelledByUserId: uuid('cancelled_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('transfers_tenant_num_uidx').on(t.tenantId, t.transferNumber),
    index('transfers_tenant_status_idx').on(t.tenantId, t.status),
  ],
);

// ---- 12. Stock Transfer Items ----
export const stockTransferItems = pgTable(
  'stock_transfer_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    transferId: uuid('transfer_id')
      .notNull()
      .references(() => stockTransfers.id, { onDelete: 'cascade' }),
    variantId: uuid('variant_id')
      .notNull()
      .references(() => productVariants.id, { onDelete: 'restrict' }),
    sentQty: integer('sent_qty').notNull(),
    receivedQty: integer('received_qty').notNull().default(0),
    damagedQty: integer('damaged_qty').notNull().default(0),
    unitCost: numeric('unit_cost', { precision: 14, scale: 4 })
      .notNull()
      .default('0.0000'),
    discrepancyNote: text('discrepancy_note'),
  },
  (t) => [
    index('transfer_items_transfer_idx').on(t.tenantId, t.transferId),
  ],
);

// ---- 13. Suppliers ----
export const suppliers = pgTable(
  'suppliers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    taxId: text('tax_id'),
    email: text('email'),
    phone: text('phone'),
    address: text('address'),
    notes: text('notes'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index('suppliers_tenant_idx').on(t.tenantId, t.name)],
);

// ---- 14. Purchase Orders ----
export const purchaseOrders = pgTable(
  'purchase_orders',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    orderNumber: text('order_number').notNull(),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id, { onDelete: 'restrict' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'restrict' }),
    status: purchaseStatusEnum('status').notNull().default('DRAFT'),
    notes: text('notes'),
    totalAmount: numeric('total_amount', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    createdByUserId: uuid('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    orderedAt: timestamp('ordered_at', { withTimezone: true }),
    receivedAt: timestamp('received_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('po_tenant_num_uidx').on(t.tenantId, t.orderNumber),
    index('po_tenant_status_idx').on(t.tenantId, t.status),
  ],
);

// ---- 15. Purchase Order Items ----
export const purchaseOrderItems = pgTable(
  'purchase_order_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    purchaseOrderId: uuid('purchase_order_id')
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: 'cascade' }),
    variantId: uuid('variant_id')
      .notNull()
      .references(() => productVariants.id, { onDelete: 'restrict' }),
    orderedQty: integer('ordered_qty').notNull(),
    receivedQty: integer('received_qty').notNull().default(0),
    unitCost: numeric('unit_cost', { precision: 14, scale: 4 }).notNull(),
  },
  (t) => [index('po_items_po_idx').on(t.tenantId, t.purchaseOrderId)],
);

// ---- 16. Customers ----
export const customers = pgTable(
  'customers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    documentNumber: text('document_number'),
    email: text('email'),
    phone: text('phone'),
    address: text('address'),
    notes: text('notes'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('customers_tenant_name_idx').on(t.tenantId, t.name),
    index('customers_tenant_doc_idx').on(t.tenantId, t.documentNumber),
  ],
);

// ---- 17. Cash Registers ----
export const cashRegisters = pgTable(
  'cash_registers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    name: text('name').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('cash_reg_tenant_branch_code_uidx').on(
      t.tenantId,
      t.branchId,
      t.code,
    ),
  ],
);

// ---- 18. Cash Sessions ----
export const cashSessions = pgTable(
  'cash_sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'restrict' }),
    registerId: uuid('register_id')
      .notNull()
      .references(() => cashRegisters.id, { onDelete: 'restrict' }),
    openedByUserId: uuid('opened_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    closedByUserId: uuid('closed_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    status: cashSessionStatusEnum('status').notNull().default('OPEN'),
    openingAmount: numeric('opening_amount', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    expectedCash: numeric('expected_cash', { precision: 12, scale: 2 }),
    countedCash: numeric('counted_cash', { precision: 12, scale: 2 }),
    difference: numeric('difference', { precision: 12, scale: 2 }),
    closingNotes: text('closing_notes'),
    openedAt: timestamp('opened_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    closedAt: timestamp('closed_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('cash_sessions_one_open_per_reg_uidx')
      .on(t.registerId)
      .where(sql`${t.status} = 'OPEN'`),
    index('cash_sessions_tenant_branch_idx').on(t.tenantId, t.branchId),
  ],
);

// ---- 19. Cash Movements ----
export const cashMovements = pgTable(
  'cash_movements',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    sessionId: uuid('session_id')
      .notNull()
      .references(() => cashSessions.id, { onDelete: 'cascade' }),
    type: cashMovementTypeEnum('type').notNull(),
    amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),
    reason: text('reason').notNull(),
    referenceId: text('reference_id'),
    createdByUserId: uuid('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index('cash_mov_tenant_session_idx').on(t.tenantId, t.sessionId)],
);

// ---- 20. Sales ----
export const sales = pgTable(
  'sales',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'restrict' }),
    registerId: uuid('register_id')
      .notNull()
      .references(() => cashRegisters.id, { onDelete: 'restrict' }),
    sessionId: uuid('session_id')
      .notNull()
      .references(() => cashSessions.id, { onDelete: 'restrict' }),
    customerId: uuid('customer_id').references(() => customers.id, {
      onDelete: 'set null',
    }),
    receiptNumber: text('receipt_number').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    status: saleStatusEnum('status').notNull().default('COMPLETED'),
    grossSubtotal: numeric('gross_subtotal', { precision: 12, scale: 2 }).notNull(),
    discountAmount: numeric('discount_amount', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    taxBase: numeric('tax_base', { precision: 12, scale: 2 }).notNull(),
    taxAmount: numeric('tax_amount', { precision: 12, scale: 2 }).notNull(),
    totalAmount: numeric('total_amount', { precision: 12, scale: 2 }).notNull(),
    totalCost: numeric('total_cost', { precision: 14, scale: 4 })
      .notNull()
      .default('0.0000'),
    tenderedAmount: numeric('tendered_amount', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    changeAmount: numeric('change_amount', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    notes: text('notes'),
    createdByUserId: uuid('created_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    authorizedByUserId: uuid('authorized_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    voidedByUserId: uuid('voided_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    voidReason: text('void_reason'),
    voidedAt: timestamp('voided_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('sales_tenant_branch_receipt_uidx').on(
      t.tenantId,
      t.branchId,
      t.receiptNumber,
    ),
    uniqueIndex('sales_tenant_idempotency_uidx').on(
      t.tenantId,
      t.idempotencyKey,
    ),
    index('sales_tenant_created_idx').on(t.tenantId, t.createdAt),
    index('sales_tenant_branch_created_idx').on(
      t.tenantId,
      t.branchId,
      t.createdAt,
    ),
    index('sales_tenant_customer_idx').on(t.tenantId, t.customerId),
  ],
);

// ---- 21. Sale Items ----
export const saleItems = pgTable(
  'sale_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    saleId: uuid('sale_id')
      .notNull()
      .references(() => sales.id, { onDelete: 'cascade' }),
    variantId: uuid('variant_id')
      .notNull()
      .references(() => productVariants.id, { onDelete: 'restrict' }),
    skuSnapshot: text('sku_snapshot').notNull(),
    productNameSnapshot: text('product_name_snapshot').notNull(),
    quantity: integer('quantity').notNull(),
    returnedQty: integer('returned_qty').notNull().default(0),
    unitPrice: numeric('unit_price', { precision: 12, scale: 2 }).notNull(),
    discountAmount: numeric('discount_amount', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    taxRate: numeric('tax_rate', { precision: 5, scale: 2 }).notNull(),
    taxBase: numeric('tax_base', { precision: 12, scale: 2 }).notNull(),
    taxAmount: numeric('tax_amount', { precision: 12, scale: 2 }).notNull(),
    lineTotal: numeric('line_total', { precision: 12, scale: 2 }).notNull(),
    unitCost: numeric('unit_cost', { precision: 14, scale: 4 })
      .notNull()
      .default('0.0000'),
  },
  (t) => [index('sale_items_tenant_sale_idx').on(t.tenantId, t.saleId)],
);

// ---- 22. Sale Payments ----
export const salePayments = pgTable(
  'sale_payments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    saleId: uuid('sale_id')
      .notNull()
      .references(() => sales.id, { onDelete: 'cascade' }),
    method: paymentMethodEnum('method').notNull(),
    amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),
    reference: text('reference'),
  },
  (t) => [index('sale_payments_tenant_sale_idx').on(t.tenantId, t.saleId)],
);

// ---- 23. Sale Returns ----
export const saleReturns = pgTable(
  'sale_returns',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    saleId: uuid('sale_id')
      .notNull()
      .references(() => sales.id, { onDelete: 'restrict' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'restrict' }),
    sessionId: uuid('session_id').references(() => cashSessions.id, {
      onDelete: 'set null',
    }),
    returnNumber: text('return_number').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    reason: text('reason').notNull(),
    totalRefundAmount: numeric('total_refund_amount', {
      precision: 12,
      scale: 2,
    }).notNull(),
    refundMethod: paymentMethodEnum('refund_method').notNull().default('CASH'),
    createdByUserId: uuid('created_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    authorizedByUserId: uuid('authorized_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('sale_returns_tenant_idempotency_uidx').on(
      t.tenantId,
      t.idempotencyKey,
    ),
    index('sale_returns_tenant_sale_idx').on(t.tenantId, t.saleId),
  ],
);

// ---- 24. Sale Return Items ----
export const saleReturnItems = pgTable(
  'sale_return_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    saleReturnId: uuid('sale_return_id')
      .notNull()
      .references(() => saleReturns.id, { onDelete: 'cascade' }),
    saleItemId: uuid('sale_item_id')
      .notNull()
      .references(() => saleItems.id, { onDelete: 'restrict' }),
    variantId: uuid('variant_id')
      .notNull()
      .references(() => productVariants.id, { onDelete: 'restrict' }),
    quantity: integer('quantity').notNull(),
    disposition: returnDispositionEnum('disposition').notNull(),
    unitPrice: numeric('unit_price', { precision: 12, scale: 2 }).notNull(),
    refundAmount: numeric('refund_amount', { precision: 12, scale: 2 }).notNull(),
    unitCost: numeric('unit_cost', { precision: 14, scale: 4 })
      .notNull()
      .default('0.0000'),
  },
  (t) => [
    index('sale_return_items_return_idx').on(t.tenantId, t.saleReturnId),
  ],
);

// ---- 25. Audit Logs ----
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id').references(() => tenants.id, {
      onDelete: 'cascade',
    }),
    actorUserId: uuid('actor_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index('audit_logs_tenant_created_idx').on(t.tenantId, t.createdAt)],
);
