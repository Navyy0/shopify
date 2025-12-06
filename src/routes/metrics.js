const express = require('express');
const { PrismaClient } = require('@prisma/client');
const { authenticateToken } = require('../middleware/auth');
const cache = require('../services/cache');

const router = express.Router();
const prisma = new PrismaClient();


router.get('/', authenticateToken, async (req, res) => {
  try {
    const tenantId = req.user.tenantId;

    // Try cache for summary metrics (5 minutes)
    const summaryKey = `metrics:summary:${tenantId}`;
    let summary = cache.get(summaryKey);
    if (!summary) {
      // Total customers and orders (counts)
      const customersCount = await prisma.customer.count({ where: { tenantId } });
      const ordersCount = await prisma.order.count({ where: { tenantId } });

      // Total revenue (sum of totalPrice)
      const revenueResult = await prisma.order.aggregate({
        where: { tenantId },
        _sum: { totalPrice: true },
      });
      const totalRevenue = revenueResult._sum.totalPrice || 0;

      summary = { customersCount, ordersCount, totalRevenue };
      cache.set(summaryKey, summary, 5 * 60 * 1000); // 5 minutes
    }

    // Orders by date (last 30 days) - group by date
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    const ordersByDateRaw = await prisma.$queryRaw`
      SELECT DATE("shopifyCreatedAt") as date, COUNT(*) as count, SUM("totalPrice") as revenue
      FROM "Order"
      WHERE "tenantId" = ${tenantId} AND "shopifyCreatedAt" >= ${thirtyDaysAgo}
      GROUP BY DATE("shopifyCreatedAt")
      ORDER BY DATE("shopifyCreatedAt") ASC
    `;

    const ordersByDate = ordersByDateRaw.map((r) => ({
      date: r.date.toISOString().split('T')[0],
      count: parseInt(r.count, 10),
      revenue: parseFloat(r.revenue || 0),
    }));

    // Top 5 customers by spend
    // top customers: cache for 10 minutes
    const topCustomersKey = `metrics:topCustomers:${tenantId}`;
    let topCustomers = cache.get(topCustomersKey);
    if (!topCustomers) {
      const topCustomersRaw = await prisma.$queryRaw`
      SELECT c.id, c.email, SUM(o."totalPrice") as spend
      FROM "Customer" c
      JOIN "Order" o ON o."customerId" = c.id
      WHERE c."tenantId" = ${tenantId}
      GROUP BY c.id, c.email
      ORDER BY spend DESC
      LIMIT 5
    `;

      topCustomers = topCustomersRaw.map((r) => ({
        id: r.id,
        email: r.email,
        spend: parseFloat(r.spend || 0),
      }));
      cache.set(topCustomersKey, topCustomers, 10 * 60 * 1000); // 10 minutes
    }
    res.json({
      success: true,
      data: {
        customersCount: summary.customersCount,
        ordersCount: summary.ordersCount,
        totalRevenue: summary.totalRevenue,
        ordersByDate,
        topCustomers,
      },
    });
  } catch (error) {
    console.error('Metrics error:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch metrics', error: error.message });
  }
});


router.get('/revenue-trend', authenticateToken, async (req, res) => {
  try {
    const tenantId = req.user.tenantId;
    const days = 30;
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - (days - 1));

    const raw = await prisma.$queryRaw`
      SELECT DATE("shopifyCreatedAt") as date, COALESCE(SUM("totalPrice"),0) as revenue
      FROM "Order"
      WHERE "tenantId" = ${tenantId} AND "shopifyCreatedAt" >= ${startDate}
      GROUP BY DATE("shopifyCreatedAt")
      ORDER BY DATE("shopifyCreatedAt") ASC
    `;

    // normalize to full 30 days array
    const map = new Map();
    raw.forEach((r) => map.set(r.date.toISOString().split('T')[0], parseFloat(r.revenue || 0)));

    const result = [];
    for (let i = 0; i < days; i++) {
      const d = new Date(startDate);
      d.setDate(startDate.getDate() + i);
      const key = d.toISOString().split('T')[0];
      result.push({ date: key, revenue: parseFloat((map.get(key) || 0).toFixed(2)) });
    }

    res.json({ success: true, data: result });
  } catch (error) {
    console.error('Revenue trend error:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch revenue trend', error: error.message });
  }
});



router.get('/new-customers', authenticateToken, async (req, res) => {
  try {
    const tenantId = req.user.tenantId;
    const days = 30;
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - (days - 1));

    const raw = await prisma.$queryRaw`
      SELECT DATE("createdAt") as date, COUNT(*) as count
      FROM "Customer"
      WHERE "tenantId" = ${tenantId} AND "createdAt" >= ${startDate}
      GROUP BY DATE("createdAt")
      ORDER BY DATE("createdAt") ASC
    `;

    const map = new Map();
    raw.forEach((r) => map.set(r.date.toISOString().split('T')[0], parseInt(r.count, 10)));

    const result = [];
    for (let i = 0; i < days; i++) {
      const d = new Date(startDate);
      d.setDate(startDate.getDate() + i);
      const key = d.toISOString().split('T')[0];
      result.push({ date: key, newCustomers: map.get(key) || 0 });
    }

    res.json({ success: true, data: result });
  } catch (error) {
    console.error('New customers error:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch new customers', error: error.message });
  }
});



router.get('/ltv', authenticateToken, async (req, res) => {
  try {
    const tenantId = req.user.tenantId;

    // Total spend per customer
    const ltvRaw = await prisma.$queryRaw`
      SELECT c.id as customer_id, c.email, COALESCE(SUM(o."totalPrice"),0) as total_spend, COUNT(o.id) as orders_count
      FROM "Customer" c
      LEFT JOIN "Order" o ON o."customerId" = c.id AND o."tenantId" = ${tenantId}
      WHERE c."tenantId" = ${tenantId}
      GROUP BY c.id, c.email
      ORDER BY total_spend DESC
      LIMIT 100
    `;

    const customers = ltvRaw.map((r) => ({
      customerId: r.customer_id,
      email: r.email,
      totalSpend: parseFloat(r.total_spend || 0),
      ordersCount: parseInt(r.orders_count, 10),
    }));

    const repeatRaw = await prisma.$queryRaw`
      SELECT SUM(CASE WHEN cnt >= 2 THEN 1 ELSE 0 END) as repeat_count, SUM(CASE WHEN cnt >= 1 THEN 1 ELSE 0 END) as purchaser_count
      FROM (
        SELECT "customerId", COUNT(*) as cnt
        FROM "Order"
        WHERE "tenantId" = ${tenantId} AND "customerId" IS NOT NULL
        GROUP BY "customerId"
      ) s
    `;

    const repeatCount = parseInt(repeatRaw[0].repeat_count || 0, 10);
    const purchaserCount = parseInt(repeatRaw[0].purchaser_count || 0, 10);
    const repeatRate = purchaserCount > 0 ? +(repeatCount / purchaserCount).toFixed(4) : 0;

    // Average order value
    const aovRaw = await prisma.order.aggregate({ where: { tenantId }, _avg: { totalPrice: true } });
    const aov = aovRaw._avg.totalPrice ? parseFloat(aovRaw._avg.totalPrice.toFixed(2)) : 0;

    res.json({
      success: true,
      data: {
        customers,
        repeatPurchaseRate: repeatRate,
        averageOrderValue: aov,
      },
    });
  } catch (error) {
    console.error('LTV error:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch LTV', error: error.message });
  }
});



router.get('/product-insights', authenticateToken, async (req, res) => {
  try {
    const tenantId = req.user.tenantId;

    const raw = await prisma.$queryRaw`
      SELECT p.id as product_id, p.title, SUM(oi.quantity) as quantity_sold, SUM(oi.quantity * oi.price) as revenue
      FROM "OrderItem" oi
      JOIN "Product" p ON p.id = oi."productId"
      WHERE p."tenantId" = ${tenantId}
      GROUP BY p.id, p.title
      ORDER BY quantity_sold DESC
      LIMIT 5
    `;

    const products = raw.map((r) => ({
      productId: r.product_id,
      title: r.title,
      quantitySold: parseInt(r.quantity_sold || 0, 10),
      revenue: parseFloat(r.revenue || 0),
    }));

    res.json({ success: true, data: products });
  } catch (error) {
    console.error('Product insights error:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch product insights', error: error.message });
  }
});

module.exports = router;
