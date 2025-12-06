const nodemailer = require('nodemailer');
const cron = require('node-cron');

const SMTP_HOST = process.env.SMTP_HOST;
const SMTP_PORT = process.env.SMTP_PORT;
const SMTP_USER = process.env.SMTP_USER;
const SMTP_PASS = process.env.SMTP_PASS;
const FROM_EMAIL = process.env.FROM_EMAIL || (SMTP_USER || 'no-reply@example.com');

let transporter = null;
if (SMTP_HOST && SMTP_PORT && SMTP_USER && SMTP_PASS) {
  transporter = nodemailer.createTransport({
    host: SMTP_HOST,
    port: Number(SMTP_PORT),
    secure: Number(SMTP_PORT) === 465, // true for 465, false for other ports
    auth: { user: SMTP_USER, pass: SMTP_PASS },
  });
} else {
  console.warn('NotificationService: SMTP not configured. Emails will be logged to console.');
}

async function sendEmail(to, subject, text, html) {
  if (!to) return;
  if (transporter) {
    try {
      await transporter.sendMail({ from: FROM_EMAIL, to, subject, text, html });
      console.log(`Email sent to ${to}: ${subject}`);
    } catch (err) {
      console.error('Failed to send email', err?.message || err);
    }
  } else {
    console.log('Email (mock) ->', { to, subject, text, html });
  }
}

async function getTenantOwnerEmail(prisma, tenantId) {
  try {
    const user = await prisma.user.findFirst({ where: { tenantId }, orderBy: { createdAt: 'asc' } });
    return user?.email;
  } catch (err) {
    console.warn('Failed to get tenant owner email', err?.message || err);
    return null;
  }
}

async function notifyHighValueOrder(prisma, tenantId, order) {
  try {
    const threshold = Number(process.env.HIGH_VALUE_ORDER_THRESHOLD || 500);
    const amount = Number(order.totalPrice || order.total_price || 0);
    if (amount <= threshold) return;

    const to = await getTenantOwnerEmail(prisma, tenantId);
    if (!to) return;

    const subject = `High-value order received — $${amount.toFixed(2)}`;
    const text = `A new high-value order was created for your store.
Order #: ${order.orderNumber || order.order_number || order.id}
Amount: $${amount.toFixed(2)}
Shopify ID: ${order.shopifyId || order.id}

Visit your dashboard to review the order.`;

    await sendEmail(to, subject, text, null);
  } catch (err) {
    console.error('notifyHighValueOrder error:', err?.message || err);
  }
}

async function checkAbandonedCartSpike(prisma, tenantId) {
  try {
    // counts of cart events: last hour vs previous hour
    const now = new Date();
    const oneHourAgo = new Date(now.getTime() - 60 * 60 * 1000);
    const twoHoursAgo = new Date(now.getTime() - 2 * 60 * 60 * 1000);

    const lastHourRaw = await prisma.event.count({ where: { tenantId, eventType: { in: ['cart_created', 'cart_updated'] }, createdAt: { gte: oneHourAgo } } });
    const prevHourRaw = await prisma.event.count({ where: { tenantId, eventType: { in: ['cart_created', 'cart_updated'] }, createdAt: { gte: twoHoursAgo, lt: oneHourAgo } } });

    const lastHour = lastHourRaw || 0;
    const prevHour = prevHourRaw || 0;

    // simple spike detection
    if (lastHour >= 10 && (prevHour === 0 ? lastHour >= 20 : lastHour / Math.max(1, prevHour) >= 2)) {
      const to = await getTenantOwnerEmail(prisma, tenantId);
      if (!to) return;
      const subject = `Spike in abandoned carts detected (${lastHour} in last hour)`;
      const text = `We detected ${lastHour} cart events in the last hour for your store, compared to ${prevHour} in the previous hour. This may indicate a sudden spike in abandoned carts.`;
      await sendEmail(to, subject, text, null);
    }
  } catch (err) {
    console.error('checkAbandonedCartSpike error:', err?.message || err);
  }
}

function startDailySummary(prisma) {
  // schedule at 08:00 UTC every day (adjust as needed)
  cron.schedule('0 8 * * *', async () => {
    try {
      console.log('NotificationService: running daily summary job');
      const tenants = await prisma.tenant.findMany();
      const yesterdayEnd = new Date();
      yesterdayEnd.setUTCHours(0, 0, 0, 0);
      yesterdayEnd.setDate(yesterdayEnd.getDate());
      const yesterdayStart = new Date(yesterdayEnd.getTime() - 24 * 60 * 60 * 1000);

      for (const t of tenants) {
        try {
          const ordersRaw = await prisma.$queryRaw`
            SELECT COUNT(*) as cnt, COALESCE(SUM("totalPrice"),0) as revenue
            FROM "Order"
            WHERE "tenantId" = ${t.id} AND "shopifyCreatedAt" >= ${yesterdayStart} AND "shopifyCreatedAt" < ${yesterdayEnd}
          `;
          const ordersCount = parseInt(ordersRaw[0]?.cnt || 0, 10);
          const revenue = parseFloat(ordersRaw[0]?.revenue || 0);

          const to = await getTenantOwnerEmail(prisma, t.id);
          if (!to) continue;

          const subject = `Daily summary — ${ordersCount} orders, $${revenue.toFixed(2)} revenue`;
          const text = `Your store had ${ordersCount} orders yesterday with total revenue $${revenue.toFixed(2)}.`;
          await sendEmail(to, subject, text, null);
        } catch (err) {
          console.error('Daily summary tenant error:', t.id, err?.message || err);
        }
      }
    } catch (err) {
      console.error('Daily summary job failed:', err?.message || err);
    }
  });

  console.log('NotificationService: daily summary scheduled at 08:00 UTC');
}

module.exports = { sendEmail, notifyHighValueOrder, checkAbandonedCartSpike, startDailySummary };
