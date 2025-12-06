const ShopifyService = require('./shopifyService');

/**
 * Sync logic per tenant: fetch customers, products, orders and upsert into DB
 * @param {PrismaClient} prisma
 * @param {Object} tenant - tenant record from DB
 * @returns {Object} summary of sync counts
 */
async function syncTenant(prisma, tenant) {
  const shopify = new ShopifyService(tenant.shopifyStoreUrl, tenant.shopifyAccessToken);
  const summary = { customers: 0, products: 0, orders: 0, updated: 0 };

  // Customers
  const customers = await shopify.fetchCustomers(250);
  for (const c of customers) {
    const shopifyId = c.id.toString();
    const where = { tenantId_shopifyId: { tenantId: tenant.id, shopifyId } };
    const data = {
      tenantId: tenant.id,
      shopifyId,
      email: c.email || `customer-${shopifyId}@shopify.com`,
      firstName: c.first_name,
      lastName: c.last_name,
      phone: c.phone,
      totalSpent: parseFloat(c.total_spent) || 0,
      ordersCount: c.orders_count || 0,
    };
    try {
      await prisma.customer.upsert({ where, update: data, create: data });
      summary.customers += 1;
    } catch (err) {
      console.warn('Customer upsert failed for', shopifyId, err?.message || err);
    }
  }

  // Products
  const products = await shopify.fetchProducts(250);
  for (const p of products) {
    const shopifyId = p.id.toString();
    const where = { tenantId_shopifyId: { tenantId: tenant.id, shopifyId } };
    const price = p.variants && p.variants.length > 0 ? parseFloat(p.variants[0].price) : 0;
    const data = {
      tenantId: tenant.id,
      shopifyId,
      title: p.title,
      description: p.body_html,
      price,
    };
    try {
      await prisma.product.upsert({ where, update: data, create: data });
      summary.products += 1;
    } catch (err) {
      console.warn('Product upsert failed for', shopifyId, err?.message || err);
    }
  }

  // Orders
  const orders = await shopify.fetchOrders(250);
  for (const o of orders) {
    const shopifyId = o.id.toString();
    const where = { tenantId_shopifyId: { tenantId: tenant.id, shopifyId } };

    // Ensure customer exists (best-effort)
    let customerId = null;
    if (o.customer && o.customer.id) {
      const custShopifyId = o.customer.id.toString();
      const cust = await prisma.customer.findUnique({ where: { tenantId_shopifyId: { tenantId: tenant.id, shopifyId: custShopifyId } } });
      if (cust) customerId = cust.id;
    }

    const orderData = {
      tenantId: tenant.id,
      shopifyId,
      customerId,
      orderNumber: o.order_number || 0,
      totalPrice: parseFloat(o.total_price) || 0,
      status: o.financial_status || 'pending',
      fulfillmentStatus: o.fulfillment_status || null,
      shopifyCreatedAt: o.created_at ? new Date(o.created_at) : null,
    };

    try {
      // Upsert order (we won't upsert nested items here reliably) -- create or update
      const upserted = await prisma.order.upsert({ where, update: orderData, create: orderData });

      // Replace items: delete existing then create new ones
      await prisma.orderItem.deleteMany({ where: { orderId: upserted.id } });
      const lineItems = o.line_items || [];
      for (const item of lineItems) {
        // Try to find a product for this line item by Shopify product id
        let productId = null;
        if (item.product_id) {
          const prod = await prisma.product.findUnique({ where: { tenantId_shopifyId: { tenantId: tenant.id, shopifyId: item.product_id.toString() } } });
          if (prod) productId = prod.id;
        }
        await prisma.orderItem.create({ data: { orderId: upserted.id, productId, quantity: item.quantity, price: parseFloat(item.price) || 0 } });
      }

      summary.orders += 1;
    } catch (err) {
      console.warn('Order upsert failed for', shopifyId, err?.message || err);
    }
  }

  return summary;
}

// invalidate caches after a full sync
async function syncTenantAndInvalidate(prisma, tenant) {
  const summary = await syncTenant(prisma, tenant);
  try {
    const cache = require('./cache');
    cache.invalidateTenantMetrics(tenant.id);
  } catch (err) {
    console.warn('Failed to invalidate cache after sync:', err?.message || err);
  }
  return summary;
}

module.exports = { syncTenant };
