/**
 * Webhook Controller
 * HTTP request handler for incoming gateway webhooks
 */
const webhookService = require('../services/webhook.service');
const logger = require('../utils/logger');

/**
 * POST /api/v1/webhooks/gateway
 * Receives webhook callbacks from the payment gateway
 */
async function handleGatewayWebhook(req, res, next) {
  try {
    const result = await webhookService.processWebhook(
      req.body,
      req.correlationId
    );

    // Always respond 200 to webhooks to prevent the gateway from retrying
    // (webhook processing errors are handled internally)
    res.status(200).json({
      success: true,
      data: result,
      correlationId: req.correlationId,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    // Log but still return 200 — webhooks should not fail externally
    logger.error('Webhook processing error', {
      correlationId: req.correlationId,
      error: error.message,
      payload: req.body,
    });

    res.status(200).json({
      success: false,
      error: {
        code: 'WEBHOOK_PROCESSING_ERROR',
        message: 'Webhook received but processing failed',
      },
      correlationId: req.correlationId,
      timestamp: new Date().toISOString(),
    });
  }
}

module.exports = { handleGatewayWebhook };
