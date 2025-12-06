
const store = new Map();

function set(key, value, ttlMs) {
  const expiresAt = ttlMs ? Date.now() + ttlMs : null;
  store.set(key, { value, expiresAt });
}

function get(key) {
  const entry = store.get(key);
  if (!entry) return undefined;
  if (entry.expiresAt && Date.now() > entry.expiresAt) {
    store.delete(key);
    return undefined;
  }
  return entry.value;
}

function del(key) {
  store.delete(key);
}

function clear() {
  store.clear();
}

function keys() {
  return Array.from(store.keys());
}

function invalidateTenantMetrics(tenantId) {
  // keys used by metrics endpoints
  const keysToDelete = [
    `metrics:summary:${tenantId}`,
    `metrics:topCustomers:${tenantId}`,
    `metrics:revenueTrend:${tenantId}`,
    `metrics:newCustomers:${tenantId}`,
    `metrics:ltv:${tenantId}`,
    `metrics:productInsights:${tenantId}`,
    `metrics:events:abandonedCarts:${tenantId}`,
    `metrics:events:checkoutConversion:${tenantId}`,
  ];
  for (const k of keysToDelete) store.delete(k);
}

module.exports = { get, set, del, clear, keys, invalidateTenantMetrics };
