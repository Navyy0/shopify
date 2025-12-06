const { syncTenant } = require('./syncService');

/**
 * Start scheduler to sync all tenants. Behavior is controlled by environment variables:
 * - ENABLE_SCHEDULER: 'false' or '0' disables the scheduler (default: enabled)
 * - SYNC_INTERVAL_MINUTES: minutes between runs (default: 15)
 *
 * Returns an object with a `.stop()` method to cancel future runs.
 * @param {PrismaClient} prisma
 */
function startScheduler(prisma) {
  const env = process.env || {};
  const rawEnable = env.ENABLE_SCHEDULER;
  const enableScheduler = rawEnable === undefined
    ? true
    : !(String(rawEnable).toLowerCase() === 'false' || String(rawEnable) === '0');

  const parsed = parseInt(env.SYNC_INTERVAL_MINUTES, 10);
  const intervalMinutes = Number.isFinite(parsed) && parsed >= 1 ? parsed : 15;

  if (!enableScheduler) {
    console.log('Scheduler disabled via ENABLE_SCHEDULER environment variable');
    return { stop: () => {} };
  }

  // Run immediately on startup, then every `intervalMinutes` minutes using setInterval
  const run = async () => {
    console.log('Scheduler: starting sync for all tenants', new Date().toISOString());
    try {
      const tenants = await prisma.tenant.findMany();
      for (const tenant of tenants) {
        // Skip tenants without Shopify configured
        if (!tenant.shopifyAccessToken || !tenant.shopifyStoreUrl) continue;

        try {
          const before = new Date().toISOString();
          const summary = await syncTenant(prisma, tenant);
          const payload = {
            tenantId: tenant.id,
            startedAt: before,
            finishedAt: new Date().toISOString(),
            summary,
          };
          await prisma.webhookLog.create({ data: { tenantId: tenant.id, topic: 'sync', payload: JSON.stringify(payload), processed: true } });
          console.log(`Scheduler: synced tenant ${tenant.id}`, summary);
          // small pause between tenants to reduce likelihood of hitting rate limits
          await new Promise((r) => setTimeout(r, 500));
        } catch (err) {
          console.error(`Scheduler: sync failed for tenant ${tenant.id}`, err?.message || err);
          const payload = { tenantId: tenant.id, error: err?.message || String(err), at: new Date().toISOString() };
          try {
            await prisma.webhookLog.create({ data: { tenantId: tenant.id, topic: 'sync_error', payload: JSON.stringify(payload), processed: false } });
          } catch (e) {
            console.error('Failed to write sync error log', e?.message || e);
          }
        }
      }
    } catch (err) {
      console.error('Scheduler error fetching tenants', err?.message || err);
    }
  };

  // Run once immediately
  run();

  const timer = setInterval(() => {
    run();
  }, intervalMinutes * 60 * 1000);

  console.log(`Scheduler initialized: will run every ${intervalMinutes} minute(s)`);

  return {
    stop: () => clearInterval(timer),
  };
}

module.exports = { startScheduler };
