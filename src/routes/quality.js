const express = require('express');
const { PrismaClient } = require('@prisma/client');
const { authenticateToken } = require('../middleware/auth');

const router = express.Router();
const prisma = new PrismaClient();


router.get('/report', authenticateToken, async (req, res) => {
  try {
    const tenantId = req.user.tenantId;

    // 1) Missing customer emails (using raw SQL only)
    const missingEmailsCountRaw = await prisma.$queryRaw`
      SELECT COUNT(*) as cnt
      FROM "Customer"
      WHERE "tenantId" = ${tenantId} AND (email IS NULL OR email = '')
    `;
    const missingEmailsCount = parseInt(missingEmailsCountRaw[0]?.cnt || 0, 10);

    const missingEmailsSample = await prisma.$queryRaw`
      SELECT id, "shopifyId", "createdAt"
      FROM "Customer"
      WHERE "tenantId" = ${tenantId} AND (email IS NULL OR email = '')
      ORDER BY "createdAt" DESC
      LIMIT 10
    `;

    // 2) Orders without line items
    const ordersWithoutItemsRaw = await prisma.$queryRaw`
      SELECT o.id, o."shopifyId", o."orderNumber", o."createdAt"
      FROM "Order" o
      WHERE o."tenantId" = ${tenantId}
        AND NOT EXISTS (SELECT 1 FROM "OrderItem" oi WHERE oi."orderId" = o.id)
      ORDER BY o."createdAt" DESC
      LIMIT 10
    `;

    const ordersWithoutItemsCountRaw = await prisma.$queryRaw`
      SELECT COUNT(*) as cnt
      FROM "Order" o
      WHERE o."tenantId" = ${tenantId}
        AND NOT EXISTS (SELECT 1 FROM "OrderItem" oi WHERE oi."orderId" = o.id)
    `;
    const ordersWithoutItemsCount = parseInt(ordersWithoutItemsCountRaw[0]?.cnt || 0, 10);

    // 3) Products without price (price <= 0) - using raw SQL
    const productsWithoutPriceCountRaw = await prisma.$queryRaw`
      SELECT COUNT(*) as cnt
      FROM "Product"
      WHERE "tenantId" = ${tenantId} AND price <= 0
    `;
    const productsWithoutPriceCount = parseInt(productsWithoutPriceCountRaw[0]?.cnt || 0, 10);

    const productsWithoutPriceSample = await prisma.$queryRaw`
      SELECT id, "shopifyId", title
      FROM "Product"
      WHERE "tenantId" = ${tenantId} AND price <= 0
      LIMIT 10
    `;

    // 4) Duplicate customers (same email)
    const duplicateCustomersRaw = await prisma.$queryRaw`
      SELECT email, COUNT(*) as cnt, array_agg(id) as ids
      FROM "Customer"
      WHERE "tenantId" = ${tenantId} AND email IS NOT NULL AND email <> ''
      GROUP BY email
      HAVING COUNT(*) > 1
      ORDER BY cnt DESC
      LIMIT 20
    `;

    const duplicateCount = duplicateCustomersRaw.length;
    const duplicateSamples = duplicateCustomersRaw.map((r) => ({ email: r.email, count: parseInt(r.cnt, 10), ids: r.ids || [] }));

    // Recommendations based on findings
    const recommendations = [];
    if (missingEmailsCount > 0) recommendations.push('Consider prompting customers to provide an email during checkout or using fallback contact methods; run an email-collection campaign.');
    if (ordersWithoutItemsCount > 0) recommendations.push('Investigate orders without line items — these may be partial/abandoned or malformed webhooks, reconcile with Shopify API.');
    if (productsWithoutPriceCount > 0) recommendations.push('Review products missing prices and set a default price or remove inactive variants.');
    if (duplicateCount > 0) recommendations.push('Merge duplicate customer records by email to consolidate lifetime value and reduce fragmentation.');
    if (recommendations.length === 0) recommendations.push('No major data quality issues detected.');

    res.json({
      success: true,
      data: {
        missingCustomerEmails: {
          count: missingEmailsCount,
          sample: missingEmailsSample,
        },
        ordersWithoutLineItems: {
          count: ordersWithoutItemsCount,
          sample: ordersWithoutItemsRaw,
        },
        productsWithoutPrice: {
          count: productsWithoutPriceCount,
          sample: productsWithoutPriceSample,
        },
        duplicateCustomers: {
          groups: duplicateSamples,
          groupsCount: duplicateCount,
        },
        recommendations,
      },
    });
  } catch (error) {
    console.error('Quality report error:', error);
    res.status(500).json({ success: false, message: 'Failed to generate quality report', error: error.message });
  }
});

module.exports = router;
