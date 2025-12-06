const express = require('express');
const { PrismaClient } = require('@prisma/client');
const ShopifyService = require('../services/shopifyService');

const router = express.Router();
const prisma = new PrismaClient();


router.use(express.raw({ type: 'application/json' }));


router.post('/shopify', async (req, res) => {
  try {
    const topic = req.headers['x-shopify-topic'];
    const hmac = req.headers['x-shopify-hmac-sha256'];
      const storeUrl = req.headers['x-shopify-shop-api-call-limit'];
      const webhookIdHeader = req.headers['x-shopify-webhook-id'] || req.headers['x-shopify-delivery-id'] || req.headers['x-shopify-webhook-delivery-id'];

    
    const tenantId = req.headers['x-tenant-id']; // Custom header that your client sends

    if (!tenantId) {
      console.warn('Webhook received without tenant ID');
      return res.status(400).json({ success: false, message: 'Tenant ID required' });
    }

    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
    });

    if (!tenant) {
      return res.status(404).json({ success: false, message: 'Tenant not found' });
    }

    // Verify webhook signature
    const isValid = ShopifyService.verifyWebhookSignature(req, tenant.shopifyApiPassword);
    if (!isValid) {
      console.warn('Invalid webhook signature');
      return res.status(403).json({ success: false, message: 'Invalid signature' });
    }

    const body = req.body.toString('utf8');
    const data = JSON.parse(body);

    let existingLog = null;
    if (webhookIdHeader) {
      existingLog = await prisma.webhookLog.findFirst({ where: { tenantId, webhookId: webhookIdHeader } });
      if (existingLog && existingLog.processed) {
        // Already processed — return 200 (idempotent)
        return res.json({ success: true, message: 'Webhook already processed' });
      }
    }

    // Create a webhook log entry (or reuse existing)
    let log;
    if (existingLog) {
      log = existingLog;
      await prisma.webhookLog.update({ where: { id: log.id }, data: { payload: body, topic, processed: false, error: null, status: 'pending' } });
      log = await prisma.webhookLog.findUnique({ where: { id: log.id } });
    } else {
      log = await prisma.webhookLog.create({
        data: {
          tenantId,
          topic,
          payload: body,
          processed: false,
          status: 'pending',
          attemptCount: 0,
          lastAttemptAt: null,
          webhookId: webhookIdHeader || null,
        },
      });
    }

    // Handle different webhook topics
    try {
      switch (topic) {
        case 'customers/create':
        case 'customers/update':
          await handleCustomerWebhook(tenantId, data);
          break;
        case 'orders/create':
        case 'orders/updated':
          await handleOrderWebhook(tenantId, data);
          break;
        case 'products/create':
        case 'products/update':
          await handleProductWebhook(tenantId, data);
          break;
        case 'carts/create':
          await handleCartWebhook(tenantId, data, 'cart_created');
          break;
        case 'carts/update':
          await handleCartWebhook(tenantId, data, 'cart_updated');
          break;
        case 'checkouts/create':
          await handleCheckoutWebhook(tenantId, data, 'checkout_created');
          break;
        case 'checkouts/update':
          await handleCheckoutWebhook(tenantId, data, 'checkout_updated');
          break;
        default:
          console.log(`Unhandled webhook topic: ${topic}`);
      }

      // Mark this specific webhook log as processed
      if (log && log.id) {
        await prisma.webhookLog.update({ where: { id: log.id }, data: { processed: true, status: 'processed', error: null } });
        // invalidate caches for this tenant since data changed
        try {
          const cache = require('../services/cache');
          cache.invalidateTenantMetrics(tenantId);
        } catch (e) {
          console.warn('Failed to invalidate cache after webhook:', e?.message || e);
        }
      }
    } catch (procErr) {
      console.error('Error processing webhook topic:', procErr);
      if (log && log.id) {
        await prisma.webhookLog.update({ where: { id: log.id }, data: { processed: false, status: 'failed', attemptCount: { increment: 1 }, lastAttemptAt: new Date(), error: procErr.message } });
      }
      return res.status(500).json({ success: false, message: 'Error processing webhook', error: procErr.message });
    }

    res.json({ success: true, message: 'Webhook processed' });
  } catch (error) {
    console.error('Webhook error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to process webhook',
      error: error.message,
    });
  }
});


async function handleCustomerWebhook(tenantId, customer) {
  try {
    const existingCustomer = await prisma.customer.findUnique({
      where: {
        tenantId_shopifyId: {
          tenantId,
          shopifyId: customer.id.toString(),
        },
      },
    });

    if (existingCustomer) {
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
    } else {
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
    }
  } catch (error) {
    console.error('Error handling customer webhook:', error);
  }
}


const notificationService = require('../services/notificationService');

async function handleOrderWebhook(tenantId, order) {
  try {
    const customerId = order.customer?.id;

    let customer = await prisma.customer.findUnique({
      where: {
        tenantId_shopifyId: {
          tenantId,
          shopifyId: customerId?.toString() || 'unknown',
        },
      },
    });

    if (!customer && order.customer) {
      customer = await prisma.customer.create({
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

    const existingOrder = await prisma.order.findUnique({
      where: {
        tenantId_shopifyId: {
          tenantId,
          shopifyId: order.id.toString(),
        },
      },
    });

    if (existingOrder) {
      await prisma.order.update({
        where: { id: existingOrder.id },
        data: {
          status: order.financial_status,
          fulfillmentStatus: order.fulfillment_status,
          totalPrice: parseFloat(order.total_price),
        },
      });
    } else {
      const created = await prisma.order.create({
        data: {
          tenantId,
          shopifyId: order.id.toString(),
          customerId: customer?.id,
          orderNumber: order.order_number,
          totalPrice: parseFloat(order.total_price),
          status: order.financial_status,
          fulfillmentStatus: order.fulfillment_status,
          shopifyCreatedAt: new Date(order.created_at),
        },
      });
      // trigger notification for high-value orders (async)
      try {
        notificationService.notifyHighValueOrder(prisma, tenantId, { ...order, totalPrice: parseFloat(order.total_price), orderNumber: order.order_number, shopifyId: order.id });
      } catch (e) {
        console.warn('Failed to trigger high-value notification', e?.message || e);
      }
    }
  } catch (error) {
    console.error('Error handling order webhook:', error);
  }
}


async function handleProductWebhook(tenantId, product) {
  try {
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
      await prisma.product.update({
        where: { id: existingProduct.id },
        data: {
          title: product.title,
          description: product.body_html,
          price,
        },
      });
    } else {
      await prisma.product.create({
        data: {
          tenantId,
          shopifyId: product.id.toString(),
          title: product.title,
          description: product.body_html,
          price,
        },
      });
    }
  } catch (error) {
    console.error('Error handling product webhook:', error);
  }
}


async function handleCartWebhook(tenantId, data, eventType) {
  try {
    await prisma.event.create({
      data: {
        tenantId,
        eventType,
        payload: JSON.stringify(data),
      },
    });
    // Check for spikes in abandoned carts and notify tenant owner if needed
    try {
      const notificationService = require('../services/notificationService');
      notificationService.checkAbandonedCartSpike(prisma, tenantId).catch((e) => console.warn('Cart spike check failed', e?.message || e));
    } catch (e) {
      console.warn('Failed to invoke cart spike checker', e?.message || e);
    }
  } catch (error) {
    console.error(`Error handling ${eventType} webhook:`, error);
  }
}

async function handleCheckoutWebhook(tenantId, data, eventType) {
  try {
    await prisma.event.create({
      data: {
        tenantId,
        eventType,
        payload: JSON.stringify(data),
      },
    });
  } catch (error) {
    console.error(`Error handling ${eventType} webhook:`, error);
  }
}

module.exports = router;
