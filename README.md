# Xeno Shopify Data Ingestion & Insights Service

A multi-tenant Node.js + Express backend service that integrates with Shopify APIs to ingest customers, orders, and products, with real-time webhook support and multi-tenant data isolation.

## Features

✅ **Multi-Tenant Architecture**: Complete data isolation using `tenant_id` at the database level
✅ **Shopify Integration**: REST API integration to fetch customers, orders, and products
✅ **Webhook Support**: Real-time event handling for customer, order, and product updates
✅ **Email Authentication**: JWT-based user authentication with email/password
✅ **Data Sync**: Manual sync endpoints and scheduled background jobs
✅ **Error Handling**: Comprehensive error handling and validation
✅ **PostgreSQL Database**: Prisma ORM for type-safe database operations

## Tech Stack

- **Backend**: Node.js + Express.js
- **Database**: PostgreSQL
- **ORM**: Prisma
- **Authentication**: JWT + bcryptjs
- **Shopify Integration**: axios
 - **Shopify Integration**: axios
 - **Scheduling**: main scheduler uses `setInterval`; `node-cron` is still used for retry/notification cron jobs

## Architecture Diagram

The following diagram illustrates the runtime components and flows for the Shopify sync service.

<div align="center">

<svg xmlns="http://www.w3.org/2000/svg" width="900" height="260" viewBox="0 0 900 260">
  <style>
    .box { fill:#ffffff; stroke:#0f4c5c; stroke-width:1.6; rx:8; }
    .title { font-family: Arial, Helvetica, sans-serif; font-size:13px; font-weight:700; fill:#072b34; }
    .body { font-family: Arial, Helvetica, sans-serif; font-size:12px; fill:#0f4c5c; }
    .muted { font-size:11px; fill:#3b6a76; }
    .arrow { stroke:#3b6a76; stroke-width:1.4; fill:none; marker-end: url(#a); }
  </style>
  <defs>
    <marker id="a" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto">
      <path d="M0 0 L7 3 L0 6 z" fill="#3b6a76" />
    </marker>
  </defs>

  <!-- Left column -->
  <rect x="28" y="22" width="220" height="78" class="box" />
  <text x="42" y="44" class="title">App / API (Express)</text>
  <text x="42" y="62" class="body">Routes: auth, tenants, webhooks, sync</text>
  <text x="42" y="78" class="muted">Entry points for HTTP and webhook events</text>

  <!-- Middle column -->
  <rect x="310" y="18" width="220" height="58" class="box" />
  <text x="324" y="36" class="title">Scheduler</text>
  <text x="324" y="52" class="body">ENABLE_SCHEDULER, SYNC_INTERVAL_MINUTES</text>

  <rect x="310" y="92" width="220" height="58" class="box" />
  <text x="324" y="110" class="title">Sync Service</text>
  <text x="324" y="126" class="body">syncTenant(prisma, tenant)</text>

  <!-- Right column -->
  <rect x="602" y="18" width="240" height="58" class="box" />
  <text x="616" y="36" class="title">Prisma / PostgreSQL</text>
  <text x="616" y="52" class="body">tenant, webhookLog, products, orders</text>

  <rect x="602" y="92" width="240" height="58" class="box" />
  <text x="616" y="110" class="title">Shopify API</text>
  <text x="616" y="126" class="body">External calls: products, orders, customers</text>

  <!-- Arrows -->
  <path class="arrow" d="M248 61 L310 61" />
  <path class="arrow" d="M530 61 L602 61" />
  <path class="arrow" d="M420 76 L420 92" />
  <path class="arrow" d="M530 118 L602 118" />

  <!-- Legend -->
  <rect x="28" y="176" width="814" height="68" rx="6" fill="#f7fcfe" stroke="#e6f3f6" />
  <text x="42" y="196" class="title">Legend</text>
  <text x="42" y="214" class="muted">Scheduler writes run summaries to `webhookLog` (topic: sync / sync_error). For multi-instance deployments use leader election or external cron.</text>
</svg>

</div>

---

## Shopify Sync — Architecture & Reference

**Purpose**: This section describes the scheduler-driven Shopify synchronization service used by this project. It includes assumptions, runtime configuration, a compact architecture flow, API highlights, data model summaries, scheduler behaviour, and operational notes.

**Assumptions**:
- The service runs on a single Node.js process per deployment (horizontal scaling is possible but external coordination is required).
- Tenants are stored in a `tenant` table through Prisma; a tenant with `shopifyAccessToken` and `shopifyStoreUrl` is eligible for sync.
- Synchronization is initiated by an internal scheduler which calls `syncTenant(prisma, tenant)` from `src/services/syncService.js`.
- Sync runs produce logs persisted in `webhookLog` (topic: `sync` or `sync_error`) for auditing.
- Rate-limit and retry policies are implemented in `syncService` (not covered in depth here).
- Environment variables control scheduler behavior (see "Runtime configuration").

**Runtime configuration**
- `ENABLE_SCHEDULER` (default: enabled): when set to `false` or `0`, the scheduler will be disabled and no periodic syncs will run.
- `SYNC_INTERVAL_MINUTES` (default: `15`): integer number of minutes between scheduled runs. Minimum accepted value is 1.

Example in `.env`:
```
ENABLE_SCHEDULER=true
SYNC_INTERVAL_MINUTES=10
```

**Compact architecture flow**:

[HTTP API] -> [app] -> (webhooks) -> db/webhookLog
                      |
                      +-> [Scheduler loop] -> for each tenant: syncService -> Shopify

Notes:
- The scheduler runs `syncTenant` sequentially over tenants with a small (500ms) pause between tenants to reduce likelihood of hitting rate limits.
- The scheduler persists success and error payloads into `webhookLog` for later inspection.

**API Endpoints (summary)**
- `POST /api/auth/register` — Create a new user account.
- `POST /api/auth/login` — Obtain session/token.
- `GET /api/tenants` — List tenants.
- `POST /api/tenants/connect-shopify` — Connect a Shopify store to a tenant.
- `POST /api/sync/*` — Manual sync endpoints for customers, orders, products.
- `POST /api/webhooks/shopify` — Receive Shopify webhooks.

**Data Models (Prisma summaries)**
- `Tenant` — `id`, `shopifyAccessToken`, `shopifyStoreUrl`, and tenant metadata.
- `WebhookLog` — `tenantId`, `topic`, `payload`, `processed`, `createdAt`/`updatedAt`.

See `prisma/schema.prisma` for full model definitions.

**Scheduler behaviour**
- Implementation: `src/services/scheduler.js`.
- On app start: scheduler checks `ENABLE_SCHEDULER` and `SYNC_INTERVAL_MINUTES`.
- If enabled: runs one immediate sync pass, then repeats every `SYNC_INTERVAL_MINUTES` minutes.
- On success: writes a `webhookLog` entry with topic `sync` and `processed: true`.
- On failure: writes a `webhookLog` with topic `sync_error` and `processed: false`.

**Operational notes & run instructions**
- To disable the scheduler: `ENABLE_SCHEDULER=false` in `.env` and restart the process.
- To change interval: set `SYNC_INTERVAL_MINUTES` and restart.

Quick commands (Powershell):
```powershell
$env:ENABLE_SCHEDULER = 'true'; $env:SYNC_INTERVAL_MINUTES = '15'
npm start
# or
node server.js
```

**Debugging tips**
- Check server logs for `Scheduler initialized` and `Scheduler: starting sync for all tenants` messages.
- Inspect `webhookLog` rows for `topic = 'sync'` or `topic = 'sync_error'`.

**Next steps / suggestions**
- Add a health endpoint that reports the scheduler status and last run timestamp.
- Consider leader election or external cron for multi-instance deployments.

## Limitations

- Single-process scheduling: the main scheduler uses an in-process loop (`setInterval`). In multi-instance deployments this can cause duplicate runs — use leader election or an external scheduler (Kubernetes CronJob, cloud scheduled task) for a single coordinator.
- No cluster-aware leader election: scheduler is not safe for multiple app instances without external coordination.
- Partial retry coverage: webhook retry logic attempts re-processing but may not cover all edge cases; monitor `webhookLog` for repeated failures.
- Email delivery depends on SMTP configuration; when SMTP is not configured emails are logged to console.



## Setup Instructions

### 1. Prerequisites

- Node.js v18+ (current: v20.12.2)
- PostgreSQL 12+ running locally or remote connection
- Shopify Partner Account & Development Store
- Shopify App API credentials

### 2. Install Dependencies

```bash
npm install
```

### 3. Configure Environment Variables

Copy `.env.example` to `.env` and update values:

```bash
# Unix/macOS
cp .env.example .env

# Windows PowerShell
Copy-Item .env.example .env
```

Edit `.env`:
```
DATABASE_URL="postgresql://postgres:password@localhost:5432/xeno_shopify_dev"
JWT_SECRET="your-secure-secret-key"
PORT=3000
NODE_ENV=development
```

### 4. Create PostgreSQL Database

```bash
# Using psql
createdb xeno_shopify_dev

# Or manually in PostgreSQL:
# CREATE DATABASE xeno_shopify_dev;
```

### 5. Run Prisma Migrations

```bash
npx prisma migrate dev --name init
```

This will:
- Create all database tables
- Generate Prisma Client

### 6. Start the Server

```bash
npm start
```

Server runs at: `http://localhost:3000`

Health check: `GET http://localhost:3000/health`

### Environment variables (important)

Key environment variables used by the service:

- `DATABASE_URL`: Postgres connection string used by Prisma.
- `JWT_SECRET`: secret for signing JWTs.
- `PORT`: HTTP port (default: 3000).
- `NODE_ENV`: `development` / `production`.
- `ENABLE_SCHEDULER`: `true`/`false` or `1`/`0` — enable or disable the main background scheduler (default: enabled).
- `SYNC_INTERVAL_MINUTES`: integer minutes between main scheduler runs (default: `15`).
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `FROM_EMAIL`: used by notification email service (optional).
- `HIGH_VALUE_ORDER_THRESHOLD`: threshold for high-value order notifications (optional).

Place these in `.env` or in your deployment environment.

## API Endpoints

### Authentication

```
POST /api/auth/register
Body: { email, password, tenantName }
Response: { token, user, tenant }

POST /api/auth/login
Body: { email, password }
Response: { token, user, tenant }
```

### Tenant Management

```
POST /api/tenants/connect-shopify
Headers: Authorization: Bearer <token>
Body: { storeUrl, accessToken, apiKey?, apiPassword? }
Response: { tenant }

GET /api/tenants/:id
Headers: Authorization: Bearer <token>
Response: { tenant with stats }
```

### Data Sync

```
POST /api/sync/customers
POST /api/sync/orders
POST /api/sync/products

Headers: Authorization: Bearer <token>
Response: { synced, updated, total }
```

### Webhooks

```
POST /api/webhooks/shopify
Headers: 
  - x-shopify-topic
  - x-shopify-hmac-sha256
  - x-tenant-id (custom)
  - Content-Type: application/json
Body: Raw JSON payload from Shopify
```

## Database Schema

### Tenants (Multi-Tenant)
- Stores Shopify store credentials
- Isolates data for each store

### Users
- Email/password authentication
- Associated with single tenant

### Customers
- Shopify customer data
- Tenant-isolated with unique `(tenantId, shopifyId)` constraint

### Orders
- Shopify order data with items
- Links to customers

### Products
- Shopify product data
- Referenced by order items

### Events
- Custom events (cart_abandoned, checkout_started)
- For bonus feature tracking

### WebhookLogs
- Audit trail of webhook deliveries
- Track processed/failed webhooks

## Usage Flow

### 1. User Registration
```bash
curl -X POST http://localhost:3000/api/auth/register \
  -H "Content-Type: application/json" \
  -d '{
    "email": "merchant@example.com",
    "password": "secure123",
    "tenantName": "My Store"
  }'
```

Response includes JWT token for subsequent requests.

### 2. Connect Shopify Store
```bash
curl -X POST http://localhost:3000/api/tenants/connect-shopify \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{
    "storeUrl": "my-store.myshopify.com",
    "accessToken": "shpat_xxxxx"
  }'
```

### 3. Sync Historical Data
```bash
curl -X POST http://localhost:3000/api/sync/customers \
  -H "Authorization: Bearer <token>"

curl -X POST http://localhost:3000/api/sync/orders \
  -H "Authorization: Bearer <token>"

curl -X POST http://localhost:3000/api/sync/products \
  -H "Authorization: Bearer <token>"
```

### 4. Setup Webhooks in Shopify
In Shopify Admin → Settings → Webhooks, register webhook endpoint:
```
https://your-deployed-api.com/api/webhooks/shopify
```

Topics to subscribe:
- `customers/create`, `customers/update`
- `orders/create`, `orders/update`
- `products/create`, `products/update`
- `carts/update` (cart abandoned)

## Project Structure

```
d:\shopify/
├── server.js                 # Entry point
├── src/
│   ├── app.js               # Express app setup
│   ├── middleware/
│   │   └── auth.js          # JWT authentication
│   ├── routes/
│   │   ├── auth.js          # Register/login
│   │   ├── tenants.js       # Shopify connection
│   │   ├── sync.js          # Data sync endpoints
│   │   └── webhooks.js      # Webhook handler
│   └── services/
│       └── shopifyService.js # Shopify API client
├── prisma/
│   └── schema.prisma        # Database schema
├── .env                      # Environment variables
├── .env.example              # Template
└── package.json              # Dependencies
```

## Next Steps (Productionization)

1. **OAuth Flow**: Implement OAuth instead of custom app for multi-store onboarding
2. **Rate Limiting**: Add express-rate-limit for API protection
3. **Caching**: Use Redis for session and webhook deduplication
4. **Monitoring**: Integrate error tracking (Sentry) and logging (Winston)
5. **Testing**: Add Jest/Mocha test suite
6. **Deployment**: Configure CI/CD pipeline for Render/Railway
7. **API Documentation**: Generate OpenAPI/Swagger docs
8. **Advanced RBAC**: Implement role-based access control (admin, viewer)
9. **Data Retention**: Implement data archiving and cleanup policies
10. **Performance**: Add database indexing, query optimization, caching strategies

## Troubleshooting

### Database Connection Error
- Ensure PostgreSQL is running
- Verify `DATABASE_URL` in `.env`
- Run `psql -U postgres -d xeno_shopify_dev` to test

### Prisma Migration Error
```bash
# Reset database (WARNING: deletes data)
npx prisma migrate reset

# Or create fresh migration
npx prisma migrate dev --name init
```

### Shopify API Connection Error
- Verify access token is valid
- Check store URL format: `store-name.myshopify.com`
- Ensure custom app has required scopes

## Support

For issues or questions, refer to:
- Shopify API Docs: https://shopify.dev/docs
- Prisma Docs: https://www.prisma.io/docs
- Express Docs: https://expressjs.com
