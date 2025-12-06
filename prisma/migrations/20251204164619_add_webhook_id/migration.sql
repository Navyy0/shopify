/*
  Warnings:

  - A unique constraint covering the columns `[tenantId,webhookId]` on the table `WebhookLog` will be added. If there are existing duplicate values, this will fail.

*/
-- AlterTable
ALTER TABLE "WebhookLog" ADD COLUMN     "webhookId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "WebhookLog_tenantId_webhookId_key" ON "WebhookLog"("tenantId", "webhookId");
