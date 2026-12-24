import {
  createCategorySchema,
  createProductSchema,
  updateCategorySchema,
  updateProductSchema,
  upsertBranchOverrideSchema,
} from '@poscloud/shared';
import { and, asc, eq, ilike, inArray, or } from 'drizzle-orm';
import { Router } from 'express';
import { db } from '../../db/index.js';
import {
  branches,
  branchInventory,
  categories,
  products,
  productVariants,
} from '../../db/schema.js';
import {
  assertBranchAccess,
  getAccessibleBranchIdsFilter,
  requireActiveTenant,
  requireAuth,
  requireRole,
} from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';
import { writeAuditLog } from '../../services/audit.service.js';
import { AppError, getParam, getQueryString } from '../../utils/http.js';

export const catalogRouter = Router();

catalogRouter.use(requireAuth, requireActiveTenant);

// ---- Categories ----
catalogRouter.get('/categories', async (req, res) => {
  const list = await db
    .select()
    .from(categories)
    .where(eq(categories.tenantId, req.tenant!.id))
    .orderBy(asc(categories.name));
  res.json({ categories: list });
});

catalogRouter.post(
  '/categories',
  requireRole('TENANT_ADMIN', 'BRANCH_MANAGER'),
  validateBody(createCategorySchema),
  async (req, res) => {
    const [created] = await db
      .insert(categories)
      .values({
        tenantId: req.tenant!.id,
        name: req.body.name,
        description: req.body.description ?? null,
      })
      .returning();
    res.status(201).json({ category: created });
  },
);

catalogRouter.patch(
  '/categories/:id',
  requireRole('TENANT_ADMIN', 'BRANCH_MANAGER'),
  validateBody(updateCategorySchema),
  async (req, res) => {
    const id = getParam(req, 'id');
    const patch: Partial<typeof categories.$inferInsert> = {};
    if (req.body.name !== undefined) patch.name = req.body.name;
    if (req.body.description !== undefined) patch.description = req.body.description;
    if (req.body.isActive !== undefined) patch.isActive = req.body.isActive;

    const [updated] = await db
      .update(categories)
      .set(patch)
      .where(and(eq(categories.id, id), eq(categories.tenantId, req.tenant!.id)))
      .returning();
    if (!updated) throw new AppError(404, 'CATEGORY_NOT_FOUND', 'Categoría no encontrada.');
    res.json({ category: updated });
  },
);

catalogRouter.delete(
  '/categories/:id',
  requireRole('TENANT_ADMIN'),
  async (req, res) => {
    const id = getParam(req, 'id');
    const [deleted] = await db
      .delete(categories)
      .where(and(eq(categories.id, id), eq(categories.tenantId, req.tenant!.id)))
      .returning();
    if (!deleted) throw new AppError(404, 'CATEGORY_NOT_FOUND', 'Categoría no encontrada.');
    await writeAuditLog(db, {
      tenantId: req.tenant!.id,
      actorUserId: req.auth!.userId,
      action: 'CATEGORY_DELETED',
      entityType: 'category',
      entityId: id,
      metadata: { name: deleted.name },
    });
    res.json({ ok: true });
  },
);

// ---- Barcode exact lookup (POS USB scanner) ----
catalogRouter.get('/barcode/:code', async (req, res) => {
  const code = getParam(req, 'code').trim();
  const branchId = getQueryString(req, 'branchId');
  const tenantId = req.tenant!.id;

  let branchTaxRate: number | null = null;
  if (branchId) {
    const branch = await assertBranchAccess(req, branchId);
    branchTaxRate = branch.defaultTaxRate != null ? Number(branch.defaultTaxRate) : null;
  }

  const [variant] = await db
    .select()
    .from(productVariants)
    .where(
      and(
        eq(productVariants.tenantId, tenantId),
        eq(productVariants.isActive, true),
        or(
          eq(productVariants.barcode, code),
          eq(productVariants.sku, code.toUpperCase()),
        ),
      ),
    )
    .limit(1);

  if (!variant) {
    throw new AppError(404, 'PRODUCT_NOT_FOUND', `No se encontró ningún producto con código "${code}".`);
  }

  const [product] = await db
    .select()
    .from(products)
    .where(and(eq(products.id, variant.productId), eq(products.tenantId, tenantId)))
    .limit(1);

  if (!product || !product.isActive) {
    throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Producto inactivo o no encontrado.');
  }

  let inv: typeof branchInventory.$inferSelect | undefined;
  if (branchId) {
    const [row] = await db
      .select()
      .from(branchInventory)
      .where(
        and(
          eq(branchInventory.tenantId, tenantId),
          eq(branchInventory.branchId, branchId),
          eq(branchInventory.variantId, variant.id),
        ),
      )
      .limit(1);
    inv = row;
    if (inv && !inv.isActiveInBranch) {
      throw new AppError(
        404,
        'PRODUCT_UNAVAILABLE_IN_BRANCH',
        'Este producto no está disponible en la sucursal seleccionada.',
      );
    }
  }

  const effectiveTaxRate =
    product.taxRate != null
      ? Number(product.taxRate)
      : (branchTaxRate ?? Number(req.tenant!.defaultTaxRate));

  const effectivePrice =
    inv?.priceOverride != null
      ? Number(inv.priceOverride)
      : Number(variant.basePrice);

  res.json({
    item: {
      variantId: variant.id,
      productId: product.id,
      productName: product.name,
      variantName: variant.variantName,
      hasVariants: product.hasVariants,
      displayName: product.hasVariants
        ? `${product.name} (${variant.variantName})`
        : product.name,
      sku: variant.sku,
      barcode: variant.barcode,
      basePrice: Number(variant.basePrice),
      priceOverride: inv?.priceOverride != null ? Number(inv.priceOverride) : null,
      effectivePrice,
      effectiveTaxRate,
      stockQty: inv?.quantity ?? 0,
      minStock: inv?.minStock ?? 5,
      averageCost: inv ? Number(inv.averageCost) : Number(variant.defaultCost),
      isActiveInBranch: inv?.isActiveInBranch ?? true,
    },
  });
});

// ---- Products ----
catalogRouter.get('/products', async (req, res) => {
  const tenantId = req.tenant!.id;
  const search = getQueryString(req, 'search')?.toLowerCase();
  const categoryId = getQueryString(req, 'categoryId');
  const branchId = getQueryString(req, 'branchId');
  const activeOnly = req.query.activeOnly === 'true';

  let branchTaxRate: number | null = null;
  if (branchId) {
    const b = await assertBranchAccess(req, branchId);
    branchTaxRate = b.defaultTaxRate != null ? Number(b.defaultTaxRate) : null;
  }

  const productFilters = [eq(products.tenantId, tenantId)];
  if (categoryId) productFilters.push(eq(products.categoryId, categoryId));
  if (activeOnly) productFilters.push(eq(products.isActive, true));

  const allProducts = await db
    .select()
    .from(products)
    .where(and(...productFilters))
    .orderBy(asc(products.name));

  if (allProducts.length === 0) {
    res.json({ products: [] });
    return;
  }

  const pIds = allProducts.map((p) => p.id);
  const allVariants = await db
    .select()
    .from(productVariants)
    .where(
      and(
        eq(productVariants.tenantId, tenantId),
        inArray(productVariants.productId, pIds),
      ),
    )
    .orderBy(asc(productVariants.sku));

  const invRows = branchId
    ? await db
        .select()
        .from(branchInventory)
        .where(
          and(
            eq(branchInventory.tenantId, tenantId),
            eq(branchInventory.branchId, branchId),
          ),
        )
    : [];

  const invMap = new Map(invRows.map((i) => [i.variantId, i]));
  const catList = await db
    .select()
    .from(categories)
    .where(eq(categories.tenantId, tenantId));
  const catMap = new Map(catList.map((c) => [c.id, c.name]));

  const varsByProduct = new Map<string, Array<Record<string, unknown>>>();
  for (const v of allVariants) {
    if (activeOnly && !v.isActive) continue;
    const inv = invMap.get(v.id);
    if (activeOnly && branchId && inv && !inv.isActiveInBranch) continue;

    const arr = varsByProduct.get(v.productId) ?? [];
    arr.push({
      id: v.id,
      productId: v.productId,
      sku: v.sku,
      barcode: v.barcode,
      variantName: v.variantName,
      attributes: v.attributes,
      isDefault: v.isDefault,
      isActive: v.isActive,
      basePrice: Number(v.basePrice),
      defaultCost: Number(v.defaultCost),
      priceOverride: inv?.priceOverride != null ? Number(inv.priceOverride) : null,
      effectivePrice:
        inv?.priceOverride != null ? Number(inv.priceOverride) : Number(v.basePrice),
      stockQty: inv?.quantity ?? 0,
      minStock: inv?.minStock ?? 5,
      averageCost: inv ? Number(inv.averageCost) : Number(v.defaultCost),
      isActiveInBranch: inv?.isActiveInBranch ?? true,
    });
    varsByProduct.set(v.productId, arr);
  }

  let result = allProducts.map((p) => {
    const effectiveTaxRate =
      p.taxRate != null
        ? Number(p.taxRate)
        : (branchTaxRate ?? Number(req.tenant!.defaultTaxRate));
    return {
      ...p,
      categoryName: p.categoryId ? (catMap.get(p.categoryId) ?? null) : null,
      taxRate: p.taxRate != null ? Number(p.taxRate) : null,
      effectiveTaxRate,
      variants: varsByProduct.get(p.id) ?? [],
    };
  });

  if (search) {
    result = result.filter((p) => {
      if (p.name.toLowerCase().includes(search)) return true;
      return p.variants.some(
        (v) =>
          String(v.sku ?? '').toLowerCase().includes(search) ||
          String(v.barcode ?? '').toLowerCase().includes(search) ||
          String(v.variantName ?? '').toLowerCase().includes(search),
      );
    });
  }

  if (activeOnly) {
    result = result.filter((p) => p.variants.length > 0);
  }

  res.json({ products: result });
});

// GET /api/catalog/products/:id
catalogRouter.get('/products/:id', async (req, res) => {
  const id = getParam(req, 'id');
  const tenantId = req.tenant!.id;

  const [product] = await db
    .select()
    .from(products)
    .where(and(eq(products.id, id), eq(products.tenantId, tenantId)))
    .limit(1);

  if (!product) {
    throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Producto no encontrado.');
  }

  const vars = await db
    .select()
    .from(productVariants)
    .where(
      and(
        eq(productVariants.tenantId, tenantId),
        eq(productVariants.productId, id),
      ),
    )
    .orderBy(asc(productVariants.sku));

  const branchFilter = getAccessibleBranchIdsFilter(req.auth!);
  const invConds = [
    eq(branchInventory.tenantId, tenantId),
    inArray(
      branchInventory.variantId,
      vars.map((v) => v.id),
    ),
  ];
  if (branchFilter) {
    if (branchFilter.length > 0) {
      invConds.push(inArray(branchInventory.branchId, branchFilter));
    }
  }

  const invs =
    vars.length > 0 && (!branchFilter || branchFilter.length > 0)
      ? await db
          .select()
          .from(branchInventory)
          .where(and(...invConds))
      : [];

  res.json({
    product: {
      ...product,
      taxRate: product.taxRate != null ? Number(product.taxRate) : null,
      variants: vars.map((v) => ({
        ...v,
        basePrice: Number(v.basePrice),
        defaultCost: Number(v.defaultCost),
        branchSettings: invs
          .filter((i) => i.variantId === v.id)
          .map((i) => ({
            branchId: i.branchId,
            quantity: i.quantity,
            minStock: i.minStock,
            averageCost: Number(i.averageCost),
            priceOverride: i.priceOverride != null ? Number(i.priceOverride) : null,
            isActiveInBranch: i.isActiveInBranch,
          })),
      })),
    },
  });
});

// POST /api/catalog/products
catalogRouter.post(
  '/products',
  requireRole('TENANT_ADMIN', 'BRANCH_MANAGER'),
  validateBody(createProductSchema),
  async (req, res) => {
    const tenantId = req.tenant!.id;
    const input = req.body;

    if (input.categoryId) {
      const [cat] = await db
        .select({ id: categories.id })
        .from(categories)
        .where(and(eq(categories.id, input.categoryId), eq(categories.tenantId, tenantId)))
        .limit(1);
      if (!cat) {
        throw new AppError(400, 'INVALID_CATEGORY', 'Categoría inválida.');
      }
    }

    const created = await db.transaction(async (tx) => {
      const [product] = await tx
        .insert(products)
        .values({
          tenantId,
          categoryId: input.categoryId ?? null,
          name: input.name,
          description: input.description ?? null,
          hasVariants: input.hasVariants || input.variants.length > 1,
          taxRate:
            input.taxRate !== undefined && input.taxRate !== null
              ? Number(input.taxRate).toFixed(2)
              : null,
        })
        .returning();

      const allBranches = await tx
        .select({ id: branches.id })
        .from(branches)
        .where(eq(branches.tenantId, tenantId));

      const createdVariants = [];
      for (let i = 0; i < input.variants.length; i++) {
        const v = input.variants[i]!;
        const cleanBarcode =
          v.barcode && v.barcode.trim().length > 0 ? v.barcode.trim() : null;
        const [variant] = await tx
          .insert(productVariants)
          .values({
            tenantId,
            productId: product!.id,
            sku: v.sku,
            barcode: cleanBarcode,
            variantName: v.variantName || 'Estándar',
            attributes: v.attributes ?? null,
            isDefault: !input.hasVariants && i === 0,
            basePrice: Number(v.basePrice).toFixed(2),
            defaultCost: Number(v.defaultCost ?? 0).toFixed(4),
          })
          .returning();

        createdVariants.push(variant!);

        if (allBranches.length > 0) {
          await tx
            .insert(branchInventory)
            .values(
              allBranches.map((b) => ({
                tenantId,
                branchId: b.id,
                variantId: variant!.id,
                quantity: 0,
                minStock: 5,
                averageCost: Number(v.defaultCost ?? 0).toFixed(4),
              })),
            )
            .onConflictDoNothing();
        }
      }

      await writeAuditLog(tx, {
        tenantId,
        actorUserId: req.auth!.userId,
        action: 'PRODUCT_CREATED',
        entityType: 'product',
        entityId: product!.id,
        metadata: { name: product!.name, variantCount: createdVariants.length },
      });

      return { ...product!, variants: createdVariants };
    });

    res.status(201).json({ product: created });
  },
);

// PATCH /api/catalog/products/:id
catalogRouter.patch(
  '/products/:id',
  requireRole('TENANT_ADMIN', 'BRANCH_MANAGER'),
  validateBody(updateProductSchema),
  async (req, res) => {
    const id = getParam(req, 'id');
    const tenantId = req.tenant!.id;

    const [existing] = await db
      .select()
      .from(products)
      .where(and(eq(products.id, id), eq(products.tenantId, tenantId)))
      .limit(1);

    if (!existing) {
      throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Producto no encontrado.');
    }

    if (req.body.categoryId) {
      const [cat] = await db
        .select({ id: categories.id })
        .from(categories)
        .where(
          and(
            eq(categories.id, req.body.categoryId),
            eq(categories.tenantId, tenantId),
          ),
        )
        .limit(1);
      if (!cat) {
        throw new AppError(400, 'INVALID_CATEGORY', 'Categoría inválida.');
      }
    }

    const updated = await db.transaction(async (tx) => {
      const patch: Partial<typeof products.$inferInsert> = {
        updatedAt: new Date(),
      };
      if (req.body.categoryId !== undefined) patch.categoryId = req.body.categoryId;
      if (req.body.name !== undefined) patch.name = req.body.name;
      if (req.body.description !== undefined) patch.description = req.body.description;
      if (req.body.hasVariants !== undefined) patch.hasVariants = req.body.hasVariants;
      if (req.body.isActive !== undefined) patch.isActive = req.body.isActive;
      if (req.body.taxRate !== undefined) {
        patch.taxRate =
          req.body.taxRate === null ? null : Number(req.body.taxRate).toFixed(2);
      }

      const [prod] = await tx
        .update(products)
        .set(patch)
        .where(and(eq(products.id, id), eq(products.tenantId, tenantId)))
        .returning();

      if (Array.isArray(req.body.variants)) {
        const allBranches = await tx
          .select({ id: branches.id })
          .from(branches)
          .where(eq(branches.tenantId, tenantId));

        for (const v of req.body.variants) {
          const cleanBarcode =
            v.barcode && v.barcode.trim().length > 0 ? v.barcode.trim() : null;
          if (v.id) {
            await tx
              .update(productVariants)
              .set({
                sku: v.sku,
                barcode: cleanBarcode,
                variantName: v.variantName || 'Estándar',
                attributes: v.attributes ?? null,
                basePrice: Number(v.basePrice).toFixed(2),
                defaultCost: Number(v.defaultCost ?? 0).toFixed(4),
                isActive: v.isActive ?? true,
              })
              .where(
                and(
                  eq(productVariants.id, v.id),
                  eq(productVariants.productId, id),
                  eq(productVariants.tenantId, tenantId),
                ),
              );
          } else {
            const [nv] = await tx
              .insert(productVariants)
              .values({
                tenantId,
                productId: id,
                sku: v.sku,
                barcode: cleanBarcode,
                variantName: v.variantName || 'Estándar',
                attributes: v.attributes ?? null,
                basePrice: Number(v.basePrice).toFixed(2),
                defaultCost: Number(v.defaultCost ?? 0).toFixed(4),
              })
              .returning();
            if (allBranches.length > 0) {
              await tx
                .insert(branchInventory)
                .values(
                  allBranches.map((b) => ({
                    tenantId,
                    branchId: b.id,
                    variantId: nv!.id,
                    quantity: 0,
                    minStock: 5,
                    averageCost: Number(v.defaultCost ?? 0).toFixed(4),
                  })),
                )
                .onConflictDoNothing();
            }
          }
        }
      }

      const vars = await tx
        .select()
        .from(productVariants)
        .where(
          and(
            eq(productVariants.tenantId, tenantId),
            eq(productVariants.productId, id),
          ),
        );
      await writeAuditLog(tx, {
        tenantId,
        actorUserId: req.auth!.userId,
        action: 'PRODUCT_UPDATED',
        entityType: 'product',
        entityId: id,
        metadata: { name: prod!.name },
      });

      return { ...prod!, variants: vars };
    });

    res.json({ product: updated });
  },
);

// PUT /api/catalog/variants/:variantId/branch-override
catalogRouter.put(
  '/variants/:variantId/branch-override',
  requireRole('TENANT_ADMIN', 'BRANCH_MANAGER'),
  validateBody(upsertBranchOverrideSchema),
  async (req, res) => {
    const variantId = getParam(req, 'variantId');
    const tenantId = req.tenant!.id;
    const { branchId, priceOverride, minStock, isActiveInBranch } = req.body;

    await assertBranchAccess(req, branchId);

    const [variant] = await db
      .select()
      .from(productVariants)
      .where(
        and(eq(productVariants.id, variantId), eq(productVariants.tenantId, tenantId)),
      )
      .limit(1);

    if (!variant) {
      throw new AppError(404, 'VARIANT_NOT_FOUND', 'Variante no encontrada.');
    }

    const [existing] = await db
      .select()
      .from(branchInventory)
      .where(
        and(
          eq(branchInventory.tenantId, tenantId),
          eq(branchInventory.branchId, branchId),
          eq(branchInventory.variantId, variantId),
        ),
      )
      .limit(1);

    if (!existing) {
      const [created] = await db
        .insert(branchInventory)
        .values({
          tenantId,
          branchId,
          variantId,
          quantity: 0,
          minStock: minStock ?? 5,
          averageCost: variant.defaultCost,
          priceOverride:
            priceOverride != null ? Number(priceOverride).toFixed(2) : null,
          isActiveInBranch: isActiveInBranch ?? true,
        })
        .returning();
      await writeAuditLog(db, {
        tenantId,
        actorUserId: req.auth!.userId,
        action: 'BRANCH_PRICE_OVERRIDE_UPDATED',
        entityType: 'branch_inventory',
        entityId: created!.id,
        metadata: { branchId, variantId, priceOverride: priceOverride ?? null, minStock },
      });
      res.json({ setting: created });
      return;
    }

    const patch: Partial<typeof branchInventory.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (priceOverride !== undefined) {
      patch.priceOverride =
        priceOverride === null ? null : Number(priceOverride).toFixed(2);
    }
    if (minStock !== undefined) patch.minStock = minStock;
    if (isActiveInBranch !== undefined) patch.isActiveInBranch = isActiveInBranch;

    const [updated] = await db
      .update(branchInventory)
      .set(patch)
      .where(
        and(
          eq(branchInventory.id, existing.id),
          eq(branchInventory.tenantId, tenantId),
        ),
      )
      .returning();

    await writeAuditLog(db, {
      tenantId,
      actorUserId: req.auth!.userId,
      action: 'BRANCH_PRICE_OVERRIDE_UPDATED',
      entityType: 'branch_inventory',
      entityId: existing.id,
      metadata: { branchId, variantId, priceOverride, minStock, isActiveInBranch },
    });

    res.json({ setting: updated });
  },
);
