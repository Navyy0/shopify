const dotenv = require('dotenv');
const { app, prisma } = require('./src/app');

// Load environment variables
dotenv.config();

const PORT = process.env.PORT || 3000;

// Start server
app.listen(PORT, async () => {
  console.log(`🚀 Xeno Shopify Ingestion Service running on http://localhost:${PORT}`);
  console.log(`📊 Environment: ${process.env.NODE_ENV || 'development'}`);
  
  // Test database connection
  try {
    await prisma.$queryRaw`SELECT 1`;
    console.log('✅ Database connected successfully');
  } catch (error) {
    console.error('❌ Database connection failed:', error.message);
    console.log('⚠️  Make sure PostgreSQL is running and DATABASE_URL is correct');
  }
});

// Start scheduler (sync every 15 minutes)
try {
  const { startScheduler } = require('./src/services/scheduler');
  startScheduler(prisma);
} catch (err) {
  console.error('Failed to start scheduler', err?.message || err);
}

// Start webhook retry task
try {
  const { startWebhookRetryTask } = require('./src/services/webhookRetryService');
  startWebhookRetryTask();
} catch (err) {
  console.error('Failed to start webhook retry task', err?.message || err);
}

// Start notification daily summary job
try {
  const { startDailySummary } = require('./src/services/notificationService');
  startDailySummary(prisma);
} catch (err) {
  console.error('Failed to start notification daily summary', err?.message || err);
}

// Handle graceful shutdown
process.on('SIGTERM', async () => {
  console.log('SIGTERM received, shutting down gracefully...');
  await prisma.$disconnect();
  process.exit(0);
});
