const axios = require('axios');
const crypto = require('crypto');

class ShopifyService {
  constructor(storeUrl, accessToken) {
    this.storeUrl = storeUrl;
    this.accessToken = accessToken;
    this.baseUrl = `https://${storeUrl}/admin/api/2024-01`;
    this.client = axios.create({
      baseURL: this.baseUrl,
      headers: {
        'X-Shopify-Access-Token': accessToken,
        'Content-Type': 'application/json',
      },
      // increase timeout for large fetches
      timeout: 30_000,
    });
  }

 
  async fetchCustomers(limit = 250) {
    return this.fetchAll('/customers.json', { limit }, (r) => r.customers || []);
  }

  
  async fetchOrders(limit = 250, status = 'any') {
    return this.fetchAll('/orders.json', { limit, status }, (r) => r.orders || []);
  }

  
  async fetchProducts(limit = 250) {
    return this.fetchAll('/products.json', { limit }, (r) => r.products || []);
  }

  
  async fetchShop() {
    const response = await this.client.get('/shop.json');
    return response.data.shop;
  }

  
  async fetchOrder(orderId) {
    const response = await this.client.get(`/orders/${orderId}.json`);
    return response.data.order;
  }

  
  async registerWebhook(topic, callbackUrl) {
    const response = await this.client.post('/webhooks.json', {
      webhook: {
        topic,
        address: callbackUrl,
        format: 'json',
      },
    });
    return response.data.webhook;
  }

  
  static verifyWebhookSignature(req, secret) {
    const hmacHeader = req.headers['x-shopify-hmac-sha256'];
    if (!hmacHeader) return false;

    const body = req.rawBody || '';
    const hash = crypto.createHmac('sha256', secret).update(body, 'utf8').digest('base64');
    return hash === hmacHeader;
  }

  // Helper to sleep for ms
  static sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  // Generic fetchAll that follows Link header pagination and respects rate limits
  async fetchAll(path, params = {}, extractor = (r) => r) {
    const results = [];
    let url = path;
    let query = { ...params };

    while (true) {
      try {
        // axios will resolve absolute URLs too
        const response = await this.client.get(url, { params: query });

        // extract items using provided extractor
        const items = extractor(response.data || {});
        results.push(...items);

        // Check for Link header for pagination
        const link = response.headers && response.headers.link;
        if (link) {
          const match = link.match(/<([^>]+)>; rel="next"/);
          if (match && match[1]) {
            const nextUrl = match[1];
            url = nextUrl;
            query = {};

            // Respect Shopify rate limits: check call limit header
            const callLimit = response.headers['x-shopify-shop-api-call-limit'];
            if (callLimit) {
              const [used, max] = callLimit.split('/').map(Number);
              if (used / max > 0.8) {
                await ShopifyService.sleep(1000);
              }
            }
            continue;
          }
        }

        // No next link — break loop
        break;
      } catch (err) {
        const status = err?.response?.status;
        if (status === 429) {
          const retryAfter = parseInt(err.response.headers['retry-after'] || '2', 10) * 1000;
          console.warn(`Rate limited by Shopify, retrying after ${retryAfter}ms`);
          await ShopifyService.sleep(retryAfter);
          continue;
        }
        console.error('Shopify fetchAll error:', err?.message || err);
        throw err;
      }
    }

    return results;
  }
}

module.exports = ShopifyService;
