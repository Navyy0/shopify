const express = require('express');
const { PrismaClient } = require('@prisma/client');
const ShopifyService = require('../services/shopifyService');
const { authenticateToken } = require('../middleware/auth');

const router = express.Router();
const prisma = new PrismaClient();


router.post('/connect-shopify', authenticateToken, async (req, res) => {
  try {
    const { storeUrl, apiKey, apiPassword, accessToken } = req.body;
    const tenantId = req.user.tenantId;

    // Validation
    if (!storeUrl || !accessToken) {
      return res.status(400).json({
        success: false,
        message: 'Store URL and access token are required',
      });
    }

    // Verify Shopify connection
    const shopify = new ShopifyService(storeUrl, accessToken);
    try {
      await shopify.fetchCustomers(1); // Test connection
    } catch (error) {
      return res.status(400).json({
        success: false,
        message: 'Failed to verify Shopify credentials. Check store URL and access token.',
        error: error.message,
      });
    }

    // Update tenant with Shopify credentials
    // Fetch shop info (name, timezone, currency)
    let shopInfo = null;
    try {
      shopInfo = await shopify.fetchShop();
    } catch (err) {
      console.warn('Failed to fetch shop info after connect:', err?.message || err);
    }

    const updatedTenant = await prisma.tenant.update({
      where: { id: tenantId },
      data: {
        shopifyStoreUrl: storeUrl,
        shopifyApiKey: apiKey || '',
        shopifyApiPassword: apiPassword || '',
        shopifyAccessToken: accessToken,
        shopName: shopInfo?.name || undefined,
        shopCurrency: shopInfo?.currency || shopInfo?.money_format || undefined,
        shopTimezone: shopInfo?.iana_timezone || shopInfo?.timezone || undefined,
        shopDomain: shopInfo?.myshopify_domain || undefined,
      },
    });

    // Trigger initial full sync in background
    try {
      const { syncTenant } = require('../services/syncService');
      
      const { syncTenantAndInvalidate } = require('../services/syncService');
      syncTenantAndInvalidate(prisma, updatedTenant).then((summary) => {
        console.log('Initial sync completed for tenant', updatedTenant.id, summary);
      }).catch((syncErr) => {
        console.error('Initial sync failed for tenant', updatedTenant.id, syncErr?.message || syncErr);
      });
    } catch (err) {
      console.error('Failed to start initial sync task:', err?.message || err);
    }

    res.json({
      success: true,
      message: 'Shopify store connected successfully',
      data: {
        tenant: {
          id: updatedTenant.id,
          name: updatedTenant.name,
          shopifyStoreUrl: updatedTenant.shopifyStoreUrl,
        },
      },
    });
  } catch (error) {
    console.error('Connect Shopify error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to connect Shopify store',
      error: error.message,
    });
  }
});


router.get('/:id', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const tenantId = req.user.tenantId;

    // Ensure user can only access their own tenant
    if (id !== tenantId) {
      return res.status(403).json({
        success: false,
        message: 'Unauthorized access',
      });
    }

    const tenant = await prisma.tenant.findUnique({
      where: { id },
      include: {
        users: { select: { id: true, email: true } },
        _count: {
          select: { customers: true, orders: true, products: true },
        },
      },
    });

    if (!tenant) {
      return res.status(404).json({
        success: false,
        message: 'Tenant not found',
      });
    }

    res.json({
      success: true,
      data: {
        tenant: {
          ...tenant,
          users: tenant.users.map((u) => ({ id: u.id, email: u.email })),
        },
      },
    });
  } catch (error) {
    console.error('Get tenant error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to retrieve tenant',
      error: error.message,
    });
  }
});

module.exports = router;
