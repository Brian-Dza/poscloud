import { calculateSaleTotals, centsToFixed } from '@poscloud/shared';
import bcrypt from 'bcryptjs';
import { eq } from 'drizzle-orm';
import { closeDb, db } from './index.js';
import {
  branches,
  branchInventory,
  cashMovements,
  cashRegisters,
  cashSessions,
  categories,
  customers,
  inventoryMovements,
  products,
  productVariants,
  purchaseOrderItems,
  purchaseOrders,
  saleItems,
  salePayments,
  sales,
  stockTransferItems,
  stockTransfers,
  suppliers,
  tenants,
  userBranches,
  users,
} from './schema.js';

function daysAgo(days: number, hour = 14): Date {
  const d = new Date();
  d.setDate(d.getDate() - days);
  d.setHours(hour, Math.floor(Math.random() * 50), 0, 0);
  return d;
}

async function seed() {
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      '[SECURITY] Refusing to execute demo seed script in production environment.',
    );
  }
  console.log('Iniciando seed idempotente de POSCloud...');

  const superAdminHash = await bcrypt.hash('Admin123!', 10);
  const demoPassHash = await bcrypt.hash('Demo123!', 10);
  const pin1234 = await bcrypt.hash('1234', 10);
  const pin9999 = await bcrypt.hash('9999', 10);
  const pin4321 = await bcrypt.hash('4321', 10);

  // 1. Super Admin
  const existingSA = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, 'superadmin@poscloud.local'))
    .limit(1);

  if (existingSA.length === 0) {
    await db.insert(users).values({
      tenantId: null,
      isSuperAdmin: true,
      role: 'SUPER_ADMIN',
      name: 'Super Administrador',
      email: 'superadmin@poscloud.local',
      passwordHash: superAdminHash,
      isActive: true,
    });
    console.log('  + Super Admin creado: superadmin@poscloud.local');
  }

  // 2. Tenant 1: NovaRetail Colombia (COP)
  const existingNova = await db
    .select({ id: tenants.id })
    .from(tenants)
    .where(eq(tenants.slug, 'novaretail'))
    .limit(1);

  if (existingNova.length === 0) {
    await db.transaction(async (tx) => {
      const [nova] = await tx
        .insert(tenants)
        .values({
          name: 'NovaRetail Colombia',
          slug: 'novaretail',
          status: 'ACTIVE',
          planName: 'Profesional',
          maxBranches: 5,
          maxUsers: 20,
          currencyCode: 'COP',
          currencySymbol: '$',
          defaultTaxRate: '19.00',
          cashierMaxDiscountPct: '5.00',
          taxId: 'NIT 901.452.810-3',
          receiptHeader: 'NovaRetail Colombia S.A.S.\nRégimen Común — Precios con IVA incluido',
          receiptFooter: '¡Gracias por comprar en NovaRetail!\nCambios dentro de 30 días con ticket.',
        })
        .returning();
      const tId = nova!.id;

      // Branches
      const [bogota, medellin] = await tx
        .insert(branches)
        .values([
          {
            tenantId: tId,
            code: 'BOG-01',
            name: 'Sede Norte (Bogotá)',
            address: 'Cra. 15 #104-30, Bogotá',
            phone: '+57 601 555 0101',
            allowNegativeStock: false,
          },
          {
            tenantId: tId,
            code: 'MED-01',
            name: 'Sede Poblado (Medellín)',
            address: 'Calle 10 #43A-20, Medellín',
            phone: '+57 604 555 0202',
            allowNegativeStock: false,
          },
        ])
        .returning();

      // Cash Registers (2 per branch)
      const [bogC1, bogC2, medC1, medC2] = await tx
        .insert(cashRegisters)
        .values([
          { tenantId: tId, branchId: bogota!.id, code: 'CAJA-1', name: 'Caja Principal 1' },
          { tenantId: tId, branchId: bogota!.id, code: 'CAJA-2', name: 'Caja Rápida 2' },
          { tenantId: tId, branchId: medellin!.id, code: 'CAJA-1', name: 'Caja Principal 1' },
          { tenantId: tId, branchId: medellin!.id, code: 'CAJA-2', name: 'Caja Express 2' },
        ])
        .returning();

      void bogC2;
      void medC2;

      // Users
      const [adminU, managerU, cashierU, clerkU] = await tx
        .insert(users)
        .values([
          {
            tenantId: tId,
            role: 'TENANT_ADMIN',
            name: 'Laura Méndez',
            email: 'admin@novaretail.com',
            passwordHash: demoPassHash,
            supervisorPinHash: pin9999,
          },
          {
            tenantId: tId,
            role: 'BRANCH_MANAGER',
            name: 'Carlos Ramírez',
            email: 'gerente@novaretail.com',
            passwordHash: demoPassHash,
            supervisorPinHash: pin1234,
          },
          {
            tenantId: tId,
            role: 'CASHIER',
            name: 'Sofía Torres',
            email: 'cajero@novaretail.com',
            passwordHash: demoPassHash,
          },
          {
            tenantId: tId,
            role: 'INVENTORY_CLERK',
            name: 'Diego Herrera',
            email: 'bodega@novaretail.com',
            passwordHash: demoPassHash,
          },
        ])
        .returning();

      await tx.insert(userBranches).values([
        { tenantId: tId, userId: managerU!.id, branchId: bogota!.id },
        { tenantId: tId, userId: managerU!.id, branchId: medellin!.id },
        { tenantId: tId, userId: cashierU!.id, branchId: bogota!.id },
        { tenantId: tId, userId: clerkU!.id, branchId: bogota!.id },
        { tenantId: tId, userId: clerkU!.id, branchId: medellin!.id },
      ]);

      // Categories
      const [catRopa, catHogar, catAlim, catElec] = await tx
        .insert(categories)
        .values([
          { tenantId: tId, name: 'Ropa y Accesorios', description: 'Prendas básicas y calzado' },
          { tenantId: tId, name: 'Hogar', description: 'Accesorios y artículos del hogar' },
          { tenantId: tId, name: 'Alimentos Básicos (Exento)', description: 'Canasta exenta de IVA' },
          { tenantId: tId, name: 'Electrónica', description: 'Audio y periféricos' },
        ])
        .returning();

      // Products & Variants
      interface SeedVariant {
        sku: string;
        barcode: string;
        variantName: string;
        basePrice: number;
        defaultCost: number;
        bogQty: number;
        medQty: number;
        minStock: number;
        medPriceOverride?: number;
        attributes?: Record<string, unknown>;
      }

      const productDefs: Array<{
        categoryId: string;
        name: string;
        description: string;
        hasVariants: boolean;
        taxRate: string | null;
        variants: SeedVariant[];
      }> = [
        {
          categoryId: catRopa!.id,
          name: 'Camiseta Básica Algodón',
          description: 'Camiseta 100% algodón peinado',
          hasVariants: true,
          taxRate: null,
          variants: [
            { sku: 'CAM-NEG-S', barcode: '7701001000011', variantName: 'Talla S / Negro', attributes: { talla: 'S', color: 'Negro' }, basePrice: 45000, defaultCost: 22000, bogQty: 24, medQty: 18, minStock: 6 },
            { sku: 'CAM-NEG-M', barcode: '7701001000028', variantName: 'Talla M / Negro', attributes: { talla: 'M', color: 'Negro' }, basePrice: 45000, defaultCost: 22000, bogQty: 30, medQty: 20, minStock: 8 },
            { sku: 'CAM-BLA-L', barcode: '7701001000035', variantName: 'Talla L / Blanco', attributes: { talla: 'L', color: 'Blanco' }, basePrice: 48000, defaultCost: 23500, bogQty: 3, medQty: 14, minStock: 6 },
          ],
        },
        {
          categoryId: catRopa!.id,
          name: 'Tenis Running Urban',
          description: 'Calzado deportivo suela EVA',
          hasVariants: true,
          taxRate: null,
          variants: [
            { sku: 'TEN-39', barcode: '7701001000042', variantName: 'Talla 39 / Gris', attributes: { talla: '39', color: 'Gris' }, basePrice: 189000, defaultCost: 98000, bogQty: 10, medQty: 8, minStock: 3 },
            { sku: 'TEN-41', barcode: '7701001000059', variantName: 'Talla 41 / Negro', attributes: { talla: '41', color: 'Negro' }, basePrice: 189000, defaultCost: 98000, bogQty: 12, medQty: 2, minStock: 4 },
            { sku: 'TEN-42', barcode: '7701001000066', variantName: 'Talla 42 / Azul', attributes: { talla: '42', color: 'Azul' }, basePrice: 189000, defaultCost: 98000, bogQty: 9, medQty: 7, minStock: 3 },
          ],
        },
        {
          categoryId: catRopa!.id,
          name: 'Gorra Clásica Bordada',
          description: 'Gorra ajustable unisex',
          hasVariants: false,
          taxRate: null,
          variants: [
            { sku: 'GOR-001', barcode: '7701001000073', variantName: 'Estándar', basePrice: 38000, defaultCost: 16000, bogQty: 28, medQty: 19, minStock: 6 },
          ],
        },
        {
          categoryId: catHogar!.id,
          name: 'Termo Acero Inox 750ml',
          description: 'Doble pared térmica (precio especial en Medellín)',
          hasVariants: false,
          taxRate: null,
          variants: [
            { sku: 'TER-750', barcode: '7701001000080', variantName: 'Estándar', basePrice: 65000, defaultCost: 31000, bogQty: 18, medQty: 15, minStock: 5, medPriceOverride: 69900 },
          ],
        },
        {
          categoryId: catHogar!.id,
          name: 'Lámpara Escritorio LED',
          description: '3 niveles de luz regulable USB',
          hasVariants: false,
          taxRate: null,
          variants: [
            { sku: 'LAM-LED', barcode: '7701001000097', variantName: 'Estándar', basePrice: 92000, defaultCost: 48000, bogQty: 12, medQty: 9, minStock: 4 },
          ],
        },
        {
          categoryId: catHogar!.id,
          name: 'Mug Cerámica Mate 350ml',
          description: 'Apto para microondas y lavavajillas',
          hasVariants: false,
          taxRate: null,
          variants: [
            { sku: 'MUG-350', barcode: '7701001000103', variantName: 'Estándar', basePrice: 24000, defaultCost: 9500, bogQty: 40, medQty: 25, minStock: 10 },
          ],
        },
        {
          categoryId: catAlim!.id,
          name: 'Café Orgánico Molido 500g',
          description: 'Origen Sierra Nevada — Exento de IVA (0%)',
          hasVariants: false,
          taxRate: '0.00',
          variants: [
            { sku: 'CAF-500', barcode: '7701001000110', variantName: 'Estándar', basePrice: 32000, defaultCost: 19000, bogQty: 35, medQty: 22, minStock: 8 },
          ],
        },
        {
          categoryId: catAlim!.id,
          name: 'Miel Pura de Abejas 300g',
          description: 'Producto artesanal — Exento de IVA (0%)',
          hasVariants: false,
          taxRate: '0.00',
          variants: [
            { sku: 'MIE-300', barcode: '7701001000127', variantName: 'Estándar', basePrice: 28000, defaultCost: 15000, bogQty: 4, medQty: 16, minStock: 6 },
          ],
        },
        {
          categoryId: catElec!.id,
          name: 'Audífonos Bluetooth Pro',
          description: 'Cancelación de ruido y estuche de carga',
          hasVariants: false,
          taxRate: null,
          variants: [
            { sku: 'AUD-BT-PRO', barcode: '7701001000134', variantName: 'Estándar', basePrice: 149000, defaultCost: 78000, bogQty: 14, medQty: 11, minStock: 4 },
          ],
        },
        {
          categoryId: catElec!.id,
          name: 'Cargador Rápido USB-C 65W',
          description: 'Tecnología GaN compacto',
          hasVariants: false,
          taxRate: null,
          variants: [
            { sku: 'CAR-65W', barcode: '7701001000141', variantName: 'Estándar', basePrice: 79000, defaultCost: 39000, bogQty: 20, medQty: 14, minStock: 5 },
          ],
        },
        {
          categoryId: catElec!.id,
          name: 'Power Bank 10.000mAh',
          description: 'Carga dual USB-A / USB-C',
          hasVariants: false,
          taxRate: null,
          variants: [
            { sku: 'PBK-10K', barcode: '7701001000158', variantName: 'Estándar', basePrice: 89000, defaultCost: 46000, bogQty: 15, medQty: 10, minStock: 4 },
          ],
        },
        {
          categoryId: catRopa!.id,
          name: 'Morral Antirrobo Impermeable',
          description: 'Compartimento acolchado portátil 15.6"',
          hasVariants: false,
          taxRate: null,
          variants: [
            { sku: 'MOR-IMP', barcode: '7701001000165', variantName: 'Estándar', basePrice: 135000, defaultCost: 68000, bogQty: 11, medQty: 9, minStock: 3 },
          ],
        },
      ];

      const variantMap = new Map<
        string,
        { id: string; sku: string; name: string; price: number; cost: number; taxRate: number }
      >();

      for (const pDef of productDefs) {
        const [prod] = await tx
          .insert(products)
          .values({
            tenantId: tId,
            categoryId: pDef.categoryId,
            name: pDef.name,
            description: pDef.description,
            hasVariants: pDef.hasVariants,
            taxRate: pDef.taxRate,
          })
          .returning();

        for (let idx = 0; idx < pDef.variants.length; idx++) {
          const v = pDef.variants[idx]!;
          const [createdVar] = await tx
            .insert(productVariants)
            .values({
              tenantId: tId,
              productId: prod!.id,
              sku: v.sku,
              barcode: v.barcode,
              variantName: v.variantName,
              attributes: v.attributes ?? null,
              isDefault: !pDef.hasVariants && idx === 0,
              basePrice: v.basePrice.toFixed(2),
              defaultCost: v.defaultCost.toFixed(4),
            })
            .returning();

          variantMap.set(v.sku, {
            id: createdVar!.id,
            sku: v.sku,
            name: pDef.hasVariants ? `${pDef.name} (${v.variantName})` : pDef.name,
            price: v.basePrice,
            cost: v.defaultCost,
            taxRate: pDef.taxRate !== null ? Number(pDef.taxRate) : 19,
          });

          await tx.insert(branchInventory).values([
            {
              tenantId: tId,
              branchId: bogota!.id,
              variantId: createdVar!.id,
              quantity: v.bogQty,
              minStock: v.minStock,
              averageCost: v.defaultCost.toFixed(4),
              isActiveInBranch: true,
            },
            {
              tenantId: tId,
              branchId: medellin!.id,
              variantId: createdVar!.id,
              quantity: v.medQty,
              minStock: v.minStock,
              averageCost: v.defaultCost.toFixed(4),
              priceOverride:
                v.medPriceOverride !== undefined
                  ? v.medPriceOverride.toFixed(2)
                  : null,
              isActiveInBranch: true,
            },
          ]);

          await tx.insert(inventoryMovements).values([
            {
              tenantId: tId,
              branchId: bogota!.id,
              variantId: createdVar!.id,
              type: 'PURCHASE_RECEIPT',
              quantityDelta: v.bogQty,
              balanceAfter: v.bogQty,
              unitCost: v.defaultCost.toFixed(4),
              referenceType: 'SEED',
              reason: 'Inventario inicial de apertura',
              createdByUserId: adminU!.id,
              createdAt: daysAgo(15, 9),
            },
            {
              tenantId: tId,
              branchId: medellin!.id,
              variantId: createdVar!.id,
              type: 'PURCHASE_RECEIPT',
              quantityDelta: v.medQty,
              balanceAfter: v.medQty,
              unitCost: v.defaultCost.toFixed(4),
              referenceType: 'SEED',
              reason: 'Inventario inicial de apertura',
              createdByUserId: adminU!.id,
              createdAt: daysAgo(15, 10),
            },
          ]);
        }
      }

      // Suppliers & Received Purchase Orders
      const [sup1, sup2] = await tx
        .insert(suppliers)
        .values([
          {
            tenantId: tId,
            name: 'Textiles Andinos S.A.S.',
            taxId: 'NIT 800.123.456-1',
            email: 'ventas@textilesandinos.co',
            phone: '+57 601 444 9000',
            address: 'Zona Industrial Montevideo, Bogotá',
          },
          {
            tenantId: tId,
            name: 'Importadora TechGlobal',
            taxId: 'NIT 900.876.543-2',
            email: 'pedidos@techglobal.co',
            phone: '+57 604 333 7000',
            address: 'El Poblado, Medellín',
          },
        ])
        .returning();

      const camM = variantMap.get('CAM-NEG-M')!;
      const ten41 = variantMap.get('TEN-41')!;
      const aud = variantMap.get('AUD-BT-PRO')!;
      const car = variantMap.get('CAR-65W')!;

      const [po1] = await tx
        .insert(purchaseOrders)
        .values({
          tenantId: tId,
          orderNumber: 'OC-0001',
          supplierId: sup1!.id,
          branchId: bogota!.id,
          status: 'RECEIVED',
          totalAmount: (20 * 22000 + 10 * 98000).toFixed(2),
          notes: 'Reposición colección básica',
          createdByUserId: clerkU!.id,
          orderedAt: daysAgo(14, 9),
          receivedAt: daysAgo(12, 11),
        })
        .returning();

      await tx.insert(purchaseOrderItems).values([
        { tenantId: tId, purchaseOrderId: po1!.id, variantId: camM.id, orderedQty: 20, receivedQty: 20, unitCost: '22000.0000' },
        { tenantId: tId, purchaseOrderId: po1!.id, variantId: ten41.id, orderedQty: 10, receivedQty: 10, unitCost: '98000.0000' },
      ]);

      const [po2] = await tx
        .insert(purchaseOrders)
        .values({
          tenantId: tId,
          orderNumber: 'OC-0002',
          supplierId: sup2!.id,
          branchId: medellin!.id,
          status: 'RECEIVED',
          totalAmount: (10 * 78000 + 15 * 39000).toFixed(2),
          notes: 'Lote electrónica trimestral',
          createdByUserId: managerU!.id,
          orderedAt: daysAgo(10, 8),
          receivedAt: daysAgo(8, 16),
        })
        .returning();

      await tx.insert(purchaseOrderItems).values([
        { tenantId: tId, purchaseOrderId: po2!.id, variantId: aud.id, orderedQty: 10, receivedQty: 10, unitCost: '78000.0000' },
        { tenantId: tId, purchaseOrderId: po2!.id, variantId: car.id, orderedQty: 15, receivedQty: 15, unitCost: '39000.0000' },
      ]);

      // 1 IN_TRANSIT Transfer ready to test reception & discrepancy
      const termo = variantMap.get('TER-750')!;
      const [trf] = await tx
        .insert(stockTransfers)
        .values({
          tenantId: tId,
          transferNumber: 'TRF-0001',
          fromBranchId: bogota!.id,
          toBranchId: medellin!.id,
          status: 'IN_TRANSIT',
          notes: 'Envío de refuerzo fin de semana — guía #45891',
          createdByUserId: clerkU!.id,
          dispatchedByUserId: clerkU!.id,
          dispatchedAt: daysAgo(1, 10),
        })
        .returning();

      await tx.insert(stockTransferItems).values([
        { tenantId: tId, transferId: trf!.id, variantId: camM.id, sentQty: 6, unitCost: '22000.0000' },
        { tenantId: tId, transferId: trf!.id, variantId: termo.id, sentQty: 4, unitCost: '31000.0000' },
      ]);

      await tx.insert(inventoryMovements).values([
        {
          tenantId: tId,
          branchId: bogota!.id,
          variantId: camM.id,
          type: 'TRANSFER_OUT',
          quantityDelta: -6,
          balanceAfter: 30,
          unitCost: '22000.0000',
          referenceType: 'TRANSFER',
          referenceId: trf!.id,
          reason: 'Despacho TRF-0001 a Sede Poblado',
          createdByUserId: clerkU!.id,
          createdAt: daysAgo(1, 10),
        },
        {
          tenantId: tId,
          branchId: bogota!.id,
          variantId: termo.id,
          type: 'TRANSFER_OUT',
          quantityDelta: -4,
          balanceAfter: 18,
          unitCost: '31000.0000',
          referenceType: 'TRANSFER',
          referenceId: trf!.id,
          reason: 'Despacho TRF-0001 a Sede Poblado',
          createdByUserId: clerkU!.id,
          createdAt: daysAgo(1, 10),
        },
      ]);

      // Customers
      const custRows = await tx
        .insert(customers)
        .values([
          { tenantId: tId, name: 'Ana María Gómez', documentNumber: 'CC 1020456789', email: 'ana.gomez@mail.com', phone: '310 555 1122' },
          { tenantId: tId, name: 'Juan Pablo Rojas', documentNumber: 'CC 79845123', email: 'jp.rojas@mail.com', phone: '311 555 3344' },
          { tenantId: tId, name: 'Valentina Cruz', documentNumber: 'CC 1032987654', email: 'vale.cruz@mail.com', phone: '300 555 5566' },
          { tenantId: tId, name: 'Comercializadora Sol S.A.S.', documentNumber: 'NIT 900.222.333-4', email: 'compras@solsas.co', phone: '601 555 7788' },
          { tenantId: tId, name: 'Mateo Salazar', documentNumber: 'CC 1018654321', email: 'mateo.salazar@mail.com', phone: '320 555 9900' },
        ])
        .returning();

      // Historical closed sessions + 1 OPEN session on Bogotá CAJA-1
      const [bogHistSession] = await tx
        .insert(cashSessions)
        .values({
          tenantId: tId,
          branchId: bogota!.id,
          registerId: bogC1!.id,
          openedByUserId: cashierU!.id,
          closedByUserId: cashierU!.id,
          status: 'CLOSED',
          openingAmount: '200000.00',
          expectedCash: '650000.00',
          countedCash: '650000.00',
          difference: '0.00',
          closingNotes: 'Cierre histórico cuadrado',
          openedAt: daysAgo(13, 8),
          closedAt: daysAgo(13, 20),
        })
        .returning();

      const [medHistSession] = await tx
        .insert(cashSessions)
        .values({
          tenantId: tId,
          branchId: medellin!.id,
          registerId: medC1!.id,
          openedByUserId: managerU!.id,
          closedByUserId: managerU!.id,
          status: 'CLOSED',
          openingAmount: '150000.00',
          expectedCash: '520000.00',
          countedCash: '520000.00',
          difference: '0.00',
          closingNotes: 'Cierre histórico Medellín',
          openedAt: daysAgo(12, 8),
          closedAt: daysAgo(12, 20),
        })
        .returning();

      // Active OPEN session so cashier can ring up POS immediately
      const [openBogSession] = await tx
        .insert(cashSessions)
        .values({
          tenantId: tId,
          branchId: bogota!.id,
          registerId: bogC1!.id,
          openedByUserId: cashierU!.id,
          status: 'OPEN',
          openingAmount: '250000.00',
          openedAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
        })
        .returning();

      await tx.insert(cashMovements).values({
        tenantId: tId,
        sessionId: openBogSession!.id,
        type: 'CASH_IN',
        amount: '50000.00',
        reason: 'Base adicional de sencillo',
        createdByUserId: managerU!.id,
      });

      // 18 Historical Sales across 14 days
      const allSkus = Array.from(variantMap.values());
      const methods = ['CASH', 'CARD', 'TRANSFER'] as const;

      for (let i = 0; i < 18; i++) {
        const isBog = i % 3 !== 0;
        const bId = isBog ? bogota!.id : medellin!.id;
        const rId = isBog ? bogC1!.id : medC1!.id;
        const sId = isBog ? bogHistSession!.id : medHistSession!.id;
        const sellerId = isBog ? cashierU!.id : managerU!.id;
        const dayOffset = Math.max(0, 13 - Math.floor((i * 14) / 18));
        const saleDate = daysAgo(dayOffset, 10 + (i % 9));

        const v1 = allSkus[i % allSkus.length]!;
        const v2 = allSkus[(i * 3 + 2) % allSkus.length]!;
        const lineInputs = [
          { variantId: v1.id, quantity: 1 + (i % 2), unitPrice: v1.price, taxRate: v1.taxRate },
          ...(i % 2 === 0
            ? [{ variantId: v2.id, quantity: 1, unitPrice: v2.price, taxRate: v2.taxRate }]
            : []),
        ];
        const totals = calculateSaleTotals(lineInputs, i % 5 === 0 ? 5000 : 0);
        const totalCost =
          lineInputs.reduce((acc, li) => {
            const vInfo = li.variantId === v1.id ? v1 : v2;
            return acc + vInfo.cost * li.quantity;
          }, 0);

        const recNum = `${isBog ? 'BOG' : 'MED'}-${String(i + 1).padStart(5, '0')}`;
        const [sale] = await tx
          .insert(sales)
          .values({
            tenantId: tId,
            branchId: bId,
            registerId: rId,
            sessionId: sId,
            customerId: i % 2 === 0 ? custRows[i % custRows.length]!.id : null,
            receiptNumber: recNum,
            idempotencyKey: `seed-nova-sale-${i + 1}`,
            status: 'COMPLETED',
            grossSubtotal: centsToFixed(totals.grossSubtotalCents),
            discountAmount: centsToFixed(totals.totalDiscountCents),
            taxBase: centsToFixed(totals.taxBaseCents),
            taxAmount: centsToFixed(totals.taxAmountCents),
            totalAmount: centsToFixed(totals.totalCents),
            totalCost: totalCost.toFixed(4),
            tenderedAmount: centsToFixed(totals.totalCents),
            changeAmount: '0.00',
            createdByUserId: sellerId,
            createdAt: saleDate,
          })
          .returning();

        for (const l of totals.lines) {
          const vInfo = l.variantId === v1.id ? v1 : v2;
          await tx.insert(saleItems).values({
            tenantId: tId,
            saleId: sale!.id,
            variantId: l.variantId,
            skuSnapshot: vInfo.sku,
            productNameSnapshot: vInfo.name,
            quantity: l.quantity,
            unitPrice: centsToFixed(l.unitPriceCents),
            discountAmount: centsToFixed(l.totalDiscountCents),
            taxRate: l.taxRate.toFixed(2),
            taxBase: centsToFixed(l.taxBaseCents),
            taxAmount: centsToFixed(l.taxAmountCents),
            lineTotal: centsToFixed(l.lineTotalCents),
            unitCost: vInfo.cost.toFixed(4),
          });
        }

        const primaryMethod = methods[i % methods.length]!;
        if (i % 4 === 0 && totals.totalCents > 2000000) {
          const half = Math.floor(totals.totalCents / 2);
          await tx.insert(salePayments).values([
            { tenantId: tId, saleId: sale!.id, method: 'CASH', amount: centsToFixed(half) },
            { tenantId: tId, saleId: sale!.id, method: 'CARD', amount: centsToFixed(totals.totalCents - half) },
          ]);
        } else {
          await tx.insert(salePayments).values({
            tenantId: tId,
            saleId: sale!.id,
            method: primaryMethod,
            amount: centsToFixed(totals.totalCents),
          });
        }
      }
    });
    console.log('  + Tenant demo NovaRetail Colombia (COP) creado');
  }

  // 3. Tenant 2: UrbanTech Store (USD)
  const existingUrban = await db
    .select({ id: tenants.id })
    .from(tenants)
    .where(eq(tenants.slug, 'urbantech'))
    .limit(1);

  if (existingUrban.length === 0) {
    await db.transaction(async (tx) => {
      const [urban] = await tx
        .insert(tenants)
        .values({
          name: 'UrbanTech Store',
          slug: 'urbantech',
          status: 'ACTIVE',
          planName: 'Inicial',
          maxBranches: 3,
          maxUsers: 10,
          currencyCode: 'USD',
          currencySymbol: '$',
          defaultTaxRate: '19.00',
          cashierMaxDiscountPct: '5.00',
          taxId: 'TAX-US-884120',
          receiptHeader: 'UrbanTech Store LLC\nGadgets & Accessories — Tax Included',
          receiptFooter: 'Thank you for shopping at UrbanTech!',
        })
        .returning();
      const tId = urban!.id;

      const [downtown, mall] = await tx
        .insert(branches)
        .values([
          { tenantId: tId, code: 'DT-01', name: 'Downtown', address: '420 Main Ave', phone: '+1 555 201 0011', allowNegativeStock: false },
          { tenantId: tId, code: 'MC-01', name: 'Mall Central', address: 'Local 214 Mall Central', phone: '+1 555 201 0022', allowNegativeStock: false },
        ])
        .returning();

      const [dtReg] = await tx
        .insert(cashRegisters)
        .values([
          { tenantId: tId, branchId: downtown!.id, code: 'POS-1', name: 'Front Desk POS 1' },
          { tenantId: tId, branchId: mall!.id, code: 'POS-1', name: 'Mall Kiosk POS 1' },
        ])
        .returning();

      const [uAdmin, uCashier] = await tx
        .insert(users)
        .values([
          {
            tenantId: tId,
            role: 'TENANT_ADMIN',
            name: 'David Morales',
            email: 'admin@urbantech.com',
            passwordHash: demoPassHash,
            supervisorPinHash: pin4321,
          },
          {
            tenantId: tId,
            role: 'CASHIER',
            name: 'Camila Vega',
            email: 'cajero@urbantech.com',
            passwordHash: demoPassHash,
          },
        ])
        .returning();

      await tx.insert(userBranches).values([
        { tenantId: tId, userId: uCashier!.id, branchId: downtown!.id },
      ]);

      const [catAudio, catPer] = await tx
        .insert(categories)
        .values([
          { tenantId: tId, name: 'Audio & Video' },
          { tenantId: tId, name: 'Periféricos' },
        ])
        .returning();

      const techDefs = [
        { cat: catPer!.id, name: 'Teclado Mecánico 75%', sku: 'UT-KEY-75', barcode: '88001001001', price: 89.99, cost: 45.0, dt: 14, mc: 8 },
        { cat: catPer!.id, name: 'Mouse Wireless Ergonomic', sku: 'UT-MOU-ERG', barcode: '88001001002', price: 49.5, cost: 24.0, dt: 22, mc: 12 },
        { cat: catPer!.id, name: 'Hub USB-C 8-en-1', sku: 'UT-HUB-8IN1', barcode: '88001001003', price: 39.0, cost: 18.5, dt: 18, mc: 10 },
        { cat: catAudio!.id, name: 'Speaker Portátil Waterproof', sku: 'UT-SPK-WP', barcode: '88001001004', price: 64.99, cost: 31.0, dt: 10, mc: 6 },
        { cat: catAudio!.id, name: 'Micrófono Condensador USB', sku: 'UT-MIC-USB', barcode: '88001001005', price: 79.0, cost: 38.0, dt: 3, mc: 5 },
        { cat: catPer!.id, name: 'SSD Externo 1TB', sku: 'UT-SSD-1TB', barcode: '88001001006', price: 119.0, cost: 68.0, dt: 9, mc: 7 },
      ];

      const techVariants: Array<{ id: string; sku: string; name: string; price: number; cost: number }> = [];
      for (const item of techDefs) {
        const [p] = await tx
          .insert(products)
          .values({ tenantId: tId, categoryId: item.cat, name: item.name, hasVariants: false })
          .returning();
        const [v] = await tx
          .insert(productVariants)
          .values({
            tenantId: tId,
            productId: p!.id,
            sku: item.sku,
            barcode: item.barcode,
            variantName: 'Estándar',
            isDefault: true,
            basePrice: item.price.toFixed(2),
            defaultCost: item.cost.toFixed(4),
          })
          .returning();

        techVariants.push({ id: v!.id, sku: item.sku, name: item.name, price: item.price, cost: item.cost });

        await tx.insert(branchInventory).values([
          { tenantId: tId, branchId: downtown!.id, variantId: v!.id, quantity: item.dt, minStock: 5, averageCost: item.cost.toFixed(4) },
          { tenantId: tId, branchId: mall!.id, variantId: v!.id, quantity: item.mc, minStock: 5, averageCost: item.cost.toFixed(4) },
        ]);
      }

      const [c1] = await tx
        .insert(customers)
        .values([
          { tenantId: tId, name: 'Lucas Martínez', documentNumber: 'ID-55123', email: 'lucas@urbantech-demo.com', phone: '+1 555 900 1111' },
          { tenantId: tId, name: 'Studio Nova LLC', documentNumber: 'EIN-77442', email: 'billing@studionova.io', phone: '+1 555 900 2222' },
        ])
        .returning();

      const [dtSess] = await tx
        .insert(cashSessions)
        .values({
          tenantId: tId,
          branchId: downtown!.id,
          registerId: dtReg!.id,
          openedByUserId: uAdmin!.id,
          status: 'OPEN',
          openingAmount: '200.00',
        })
        .returning();

      for (let i = 0; i < 5; i++) {
        const tv = techVariants[i % techVariants.length]!;
        const totals = calculateSaleTotals([{ variantId: tv.id, quantity: 1 + (i % 2), unitPrice: tv.price, taxRate: 19 }]);
        const [s] = await tx
          .insert(sales)
          .values({
            tenantId: tId,
            branchId: downtown!.id,
            registerId: dtReg!.id,
            sessionId: dtSess!.id,
            customerId: i % 2 === 0 ? c1!.id : null,
            receiptNumber: `DT-${String(i + 1).padStart(5, '0')}`,
            idempotencyKey: `seed-urban-sale-${i + 1}`,
            status: 'COMPLETED',
            grossSubtotal: centsToFixed(totals.grossSubtotalCents),
            discountAmount: '0.00',
            taxBase: centsToFixed(totals.taxBaseCents),
            taxAmount: centsToFixed(totals.taxAmountCents),
            totalAmount: centsToFixed(totals.totalCents),
            totalCost: (tv.cost * (1 + (i % 2))).toFixed(4),
            tenderedAmount: centsToFixed(totals.totalCents),
            changeAmount: '0.00',
            createdByUserId: uAdmin!.id,
            createdAt: daysAgo(5 - i, 13),
          })
          .returning();

        await tx.insert(saleItems).values({
          tenantId: tId,
          saleId: s!.id,
          variantId: tv.id,
          skuSnapshot: tv.sku,
          productNameSnapshot: tv.name,
          quantity: 1 + (i % 2),
          unitPrice: tv.price.toFixed(2),
          discountAmount: '0.00',
          taxRate: '19.00',
          taxBase: centsToFixed(totals.taxBaseCents),
          taxAmount: centsToFixed(totals.taxAmountCents),
          lineTotal: centsToFixed(totals.totalCents),
          unitCost: tv.cost.toFixed(4),
        });

        await tx.insert(salePayments).values({
          tenantId: tId,
          saleId: s!.id,
          method: i % 2 === 0 ? 'CARD' : 'CASH',
          amount: centsToFixed(totals.totalCents),
        });
      }
    });
    console.log('  + Tenant demo UrbanTech Store (USD) creado');
  }

  console.log('Seed completado correctamente.');
}

seed()
  .catch((err) => {
    console.error('Error ejecutando seed:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDb();
  });
