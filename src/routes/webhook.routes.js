/**
 * Webhook Routes
 * Routes for handling external gateway webhook callbacks
 */
const { Router } = require('express');
const webhookController = require('../controllers/webhook.controller');
const { validate } = require('../middleware/validator');
const paymentValidator = require('../validators/payment.validator');

const router = Router();

/**
 * @swagger
 * /api/v1/webhooks/gateway:
 *   post:
 *     summary: Gateway webhook callback
 *     description: Receives asynchronous payment status updates from the payment gateway
 *     tags: [Webhooks]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - eventId
 *               - eventType
 *               - paymentId
 *             properties:
 *               eventId:
 *                 type: string
 *                 description: Unique webhook event identifier
 *               eventType:
 *                 type: string
 *                 enum: [payment.success, payment.failed, payment.processing, payment.refunded]
 *               paymentId:
 *                 type: string
 *                 format: uuid
 *               gatewayRef:
 *                 type: string
 *               status:
 *                 type: string
 *               signature:
 *                 type: string
 *                 description: HMAC signature for verification
 *     responses:
 *       200:
 *         description: Webhook received
 */
router.post(
  '/gateway',
  validate(paymentValidator.webhookPayload),
  webhookController.handleGatewayWebhook
);

module.exports = router;
