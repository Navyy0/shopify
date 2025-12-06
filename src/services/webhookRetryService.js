const cron = require('node-cron');
const { PrismaClient } = require('@prisma/client');
const ShopifyService = require('./shopifyService');

const prisma = new PrismaClient();

// Exponential backoff intervals in minutes for attempts 1..4 (attempt 5 -> stop)
const BACKOFF_MINUTES = [1, 5, 15, 30];
const MAX_ATTEMPTS = 5;

async function shouldRetry(log) {
  const attempts = log.attemptCount || 0;
  if (attempts >= MAX_ATTEMPTS) return false;
  const nextIndex = Math.min(attempts, BACKOFF_MINUTES.length - 1);
  const waitMinutes = BACKOFF_MINUTES[nextIndex];
  if (!log.lastAttemptAt) return true; // never attempted yet
  const nextTryAt = new Date(log.lastAttemptAt.getTime() + waitMinutes * 60 * 1000);
  return new Date() >= nextTryAt;
}

async function processLog(log) {
  try {
    // Tenant lookup
    const tenant = await prisma.tenant.findUnique({ where: { id: log.tenantId } });
    if (!tenant) {
      await prisma.webhookLog.update({ where: { id: log.id }, data: { status: 'permanent_failure', error: 'Tenant not found' } });
      return;
    }

    // Re-process: parse payload and call existing handlers
    const topic = log.topic;
    const data = JSON.parse(log.payload);

    // Call same handlers used by webhook route
    switch (topic) {
      case 'customers/create':
      case 'customers/update':
        await require('../routes/webhooks').handleCustomerWebhook?.(log.tenantId, data) || (await require('../routes/webhooks').handleCustomerWebhook(log.tenantId, data));
        break;
      case 'orders/create':
      case 'orders/updated':
        await require('../routes/webhooks').handleOrderWebhook?.(log.tenantId, data) || (await require('../routes/webhooks').handleOrderWebhook(log.tenantId, data));
        break;
      case 'products/create':
      case 'products/update':
        await require('../routes/webhooks').handleProductWebhook?.(log.tenantId, data) || (await require('../routes/webhooks').handleProductWebhook(log.tenantId, data));
        break;
      case 'carts/create':
      case 'carts/update':
        await require('../routes/webhooks').handleCartWebhook?.(log.tenantId, data, topic === 'carts/create' ? 'cart_created' : 'cart_updated') || (await require('../routes/webhooks').handleCartWebhook(log.tenantId, data, topic === 'carts/create' ? 'cart_created' : 'cart_updated'));
        break;
      case 'checkouts/create':
      case 'checkouts/update':
        await require('../routes/webhooks').handleCheckoutWebhook?.(log.tenantId, data, topic === 'checkouts/create' ? 'checkout_created' : 'checkout_updated') || (await require('../routes/webhooks').handleCheckoutWebhook(log.tenantId, data, topic === 'checkouts/create' ? 'checkout_created' : 'checkout_updated'));
        break;
      default:
        console.log('Retry: unhandled topic', topic);
    }

    // On success mark processed
    await prisma.webhookLog.update({ where: { id: log.id }, data: { processed: true, status: 'processed', error: null } });
    // invalidate caches since data changed
    try {
      const cache = require('./cache');
      cache.invalidateTenantMetrics(log.tenantId);
    } catch (e) {
      console.warn('Failed to invalidate cache after retry processed:', e?.message || e);
    }
  } catch (err) {
    console.error('Retry processing failed for log', log.id, err.message);
    // increment attemptCount and set lastAttemptAt
    const updated = await prisma.webhookLog.update({
      where: { id: log.id },
      data: { attemptCount: { increment: 1 }, lastAttemptAt: new Date(), status: (log.attemptCount + 1) >= MAX_ATTEMPTS ? 'permanent_failure' : 'failed', error: err.message },
    });
    if ((updated.attemptCount || 0) >= MAX_ATTEMPTS) {
      console.warn('WebhookLog marked permanent_failure after max attempts', log.id);
    }
  }
}

async function runRetries() {
  console.log('WebhookRetry: scanning for failed webhook logs to retry...');
  const failedLogs = await prisma.webhookLog.findMany({
    where: { status: 'failed', attemptCount: { lt: MAX_ATTEMPTS } },
    orderBy: { createdAt: 'asc' },
    take: 100,
  });

  for (const log of failedLogs) {
    if (await shouldRetry(log)) {
      await processLog(log);
    }
  }
}

function startWebhookRetryTask() {
  // run immediately
  runRetries().catch((e) => console.error('WebhookRetry run error:', e.message));
  // schedule every hour at minute 0
  cron.schedule('0 * * * *', () => {
    runRetries().catch((e) => console.error('WebhookRetry run error:', e.message));
  });
  console.log('WebhookRetry: scheduled to run every hour');
}

module.exports = { startWebhookRetryTask, runRetries };
