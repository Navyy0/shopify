const express = require('express');
const { PrismaClient } = require('@prisma/client');
const ShopifyService = require('../services/shopifyService');
const { authenticateToken } = require('../middleware/auth');

const router = express.Router();
const prisma = new PrismaClient();


async function getShopifyService(tenantId) {
  const tenant = await prisma.tenant.findUnique({
    where: { id: tenantId },
  });

  if (!tenant || !tenant.shopifyAccessToken) {
    throw new Error('Shopify credentials not configured for this tenant');
  }

  return new ShopifyService(tenant.shopifyStoreUrl, tenant.shopifyAccessToken);
}


router.post('/customers', authenticateToken, async (req, res) => {
  try {
    const tenantId = req.user.tenantId;

    const shopify = await getShopifyService(tenantId);
    const shopifyCustomers = await shopify.fetchCustomers();

    let synced = 0;
    let updated = 0;

    for (const customer of shopifyCustomers) {
      const existingCustomer = await prisma.customer.findUnique({
        where: {
          tenantId_shopifyId: {
            tenantId,
            shopifyId: customer.id.toString(),
          },
        },
      });

      if (existingCustomer) {
        // Update existing customer
        await prisma.customer.update({
          where: { id: existingCustomer.id },
          data: {
            email: customer.email || existingCustomer.email,
            firstName: customer.first_name,
            lastName: customer.last_name,
            phone: customer.phone,
            totalSpent: parseFloat(customer.total_spent) || 0,
            ordersCount: customer.orders_count || 0,
          },
        });
        updated++;
      } else {
        // Create new customer
        await prisma.customer.create({
          data: {
            tenantId,
            shopifyId: customer.id.toString(),
            email: customer.email || `customer-${customer.id}@shopify.com`,
            firstName: customer.first_name,
            lastName: customer.last_name,
            phone: customer.phone,
            totalSpent: parseFloat(customer.total_spent) || 0,
            ordersCount: customer.orders_count || 0,
          },
        });
        synced++;
      }
    }

    res.json({
      success: true,
      message: 'Customers synced successfully',
      data: {
        synced,
        updated,
        total: shopifyCustomers.length,
      },
    });
  } catch (error) {
    console.error('Sync customers error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to sync customers',
      error: error.message,
    });
  }
});


router.post('/products', authenticateToken, async (req, res) => {
  try {
    const tenantId = req.user.tenantId;

    const shopify = await getShopifyService(tenantId);
    const shopifyProducts = await shopify.fetchProducts();

    let synced = 0;
    let updated = 0;

    for (const product of shopifyProducts) {
      const price =
        product.variants && product.variants.length > 0
          ? parseFloat(product.variants[0].price)
          : 0;

      const existingProduct = await prisma.product.findUnique({
        where: {
          tenantId_shopifyId: {
            tenantId,
            shopifyId: product.id.toString(),
          },
        },
      });

      if (existingProduct) {
        // Update existing product
        await prisma.product.update({
          where: { id: existingProduct.id },
          data: {
            title: product.title,
            description: product.body_html,
            price,
          },
        });
        updated++;
      } else {
        // Create new product
        await prisma.product.create({
          data: {
            tenantId,
            shopifyId: product.id.toString(),
            title: product.title,
            description: product.body_html,
            price,
          },
        });
        synced++;
      }
    }

    res.json({
      success: true,
      message: 'Products synced successfully',
      data: {
        synced,
        updated,
        total: shopifyProducts.length,
      },
    });
  } catch (error) {
    console.error('Sync products error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to sync products',
      error: error.message,
    });
  }
});


router.post('/orders', authenticateToken, async (req, res) => {
  try {
    const tenantId = req.user.tenantId;

    const shopify = await getShopifyService(tenantId);
    const shopifyOrders = await shopify.fetchOrders();

    let synced = 0;
    let updated = 0;

    for (const order of shopifyOrders) {
      // Ensure customer exists
      const customer = await prisma.customer.findUnique({
        where: {
          tenantId_shopifyId: {
            tenantId,
            shopifyId: order.customer?.id?.toString() || 'unknown',
          },
        },
      });

      if (!customer && order.customer) {
        // Create customer if doesn't exist
        await prisma.customer.create({
          data: {
            tenantId,
            shopifyId: order.customer.id.toString(),
            email: order.customer.email || `customer-${order.customer.id}@shopify.com`,
            firstName: order.customer.first_name,
            lastName: order.customer.last_name,
            phone: order.customer.phone,
            totalSpent: 0,
            orders: 0,
          },
        });
      }

      const finalCustomer = customer || (await prisma.customer.findUnique({
        where: {
          tenantId_shopifyId: {
            tenantId,
            shopifyId: order.customer?.id?.toString() || 'unknown',
          },
        },
      }));

      const existingOrder = await prisma.order.findUnique({
        where: {
          tenantId_shopifyId: {
            tenantId,
            shopifyId: order.id.toString(),
          },
        },
      });

      if (existingOrder) {
        // Update existing order
        await prisma.order.update({
          where: { id: existingOrder.id },
          data: {
            status: order.financial_status,
            fulfillmentStatus: order.fulfillment_status,
            totalPrice: parseFloat(order.total_price),
          },
        });
        updated++;
      } else {
        // Create new order with items
        await prisma.order.create({
          data: {
            tenantId,
            shopifyId: order.id.toString(),
            customerId: finalCustomer?.id,
            orderNumber: order.order_number,
            totalPrice: parseFloat(order.total_price),
            status: order.financial_status,
            fulfillmentStatus: order.fulfillment_status,
            shopifyCreatedAt: new Date(order.created_at),
            items: {
              create: (order.line_items || []).map((item) => ({
                quantity: item.quantity,
                price: parseFloat(item.price),
                productId: null, // Will be linked if product exists
              })),
            },
          },
        });
        synced++;
      }
    }

    res.json({
      success: true,
      message: 'Orders synced successfully',
      data: {
        synced,
        updated,
        total: shopifyOrders.length,
      },
    });
  } catch (error) {
    console.error('Sync orders error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to sync orders',
      error: error.message,
    });
  }
});

module.exports = router;
