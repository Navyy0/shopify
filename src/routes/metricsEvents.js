const express = require('express');
const { PrismaClient } = require('@prisma/client');
const { authenticateToken } = require('../middleware/auth');

const router = express.Router();
const prisma = new PrismaClient();

// Helper to generate last N days array
function lastNDays(days) {
  const arr = [];
  const start = new Date();
  start.setDate(start.getDate() - (days - 1));
  for (let i = 0; i < days; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    arr.push(d.toISOString().split('T')[0]);
  }
  return arr;
}


router.get('/abandoned-carts', authenticateToken, async (req, res) => {
  try {
    const tenantId = req.user.tenantId;
    const days = 30;
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - (days - 1));

    const raw = await prisma.$queryRaw`
      SELECT DATE("createdAt") as date, COUNT(*) as count
      FROM "Event"
      WHERE "tenantId" = ${tenantId} AND "eventType" IN ('cart_created','cart_updated') AND "createdAt" >= ${startDate}
      GROUP BY DATE("createdAt")
      ORDER BY DATE("createdAt") ASC
    `;

    const map = new Map();
    raw.forEach((r) => map.set(r.date.toISOString().split('T')[0], parseInt(r.count, 10)));

    const dates = lastNDays(days);
    const series = dates.map((d) => ({ date: d, abandonedCarts: map.get(d) || 0 }));

    res.json({ success: true, data: series });
  } catch (error) {
    console.error('Abandoned carts metrics error:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch abandoned carts metrics', error: error.message });
  }
});



router.get('/checkout-conversion', authenticateToken, async (req, res) => {
  try {
    const tenantId = req.user.tenantId;
    const days = 30;
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - (days - 1));

    // Checkouts started from Event table
    const checkoutsRaw = await prisma.$queryRaw`
      SELECT DATE("createdAt") as date, COUNT(*) as started
      FROM "Event"
      WHERE "tenantId" = ${tenantId} AND "eventType" IN ('checkout_created','checkout_updated') AND "createdAt" >= ${startDate}
      GROUP BY DATE("createdAt")
      ORDER BY DATE("createdAt") ASC
    `;

    // Orders created from Order table
    const ordersRaw = await prisma.$queryRaw`
      SELECT DATE("shopifyCreatedAt") as date, COUNT(*) as orders
      FROM "Order"
      WHERE "tenantId" = ${tenantId} AND "shopifyCreatedAt" >= ${startDate}
      GROUP BY DATE("shopifyCreatedAt")
      ORDER BY DATE("shopifyCreatedAt") ASC
    `;

    const checkoutsMap = new Map();
    checkoutsRaw.forEach((r) => checkoutsMap.set(r.date.toISOString().split('T')[0], parseInt(r.started, 10)));
    const ordersMap = new Map();
    ordersRaw.forEach((r) => ordersMap.set(r.date.toISOString().split('T')[0], parseInt(r.orders, 10)));

    const dates = lastNDays(days);
    const series = dates.map((d) => {
      const started = checkoutsMap.get(d) || 0;
      const orders = ordersMap.get(d) || 0;
      const conversion = started > 0 ? +(orders / started).toFixed(4) : 0;
      return { date: d, checkoutsStarted: started, ordersCreated: orders, conversionRate: conversion };
    });

    res.json({ success: true, data: series });
  } catch (error) {
    console.error('Checkout conversion metrics error:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch checkout conversion metrics', error: error.message });
  }
});

module.exports = router;
