/**
 * Payment Routes
 * RESTful API routes for payment operations
 */
const { Router } = require('express');
const paymentController = require('../controllers/payment.controller');
const { validate } = require('../middleware/validator');
const { idempotencyMiddleware } = require('../middleware/idempotency');
const { paymentCreationLimiter } = require('../middleware/rateLimiter');
const paymentValidator = require('../validators/payment.validator');

const router = Router();

/**
 * @swagger
 * /api/v1/payments:
 *   post:
 *     summary: Create a new payment
 *     description: Initiates a new payment and queues it for processing
 *     tags: [Payments]
 *     parameters:
 *       - in: header
 *         name: Idempotency-Key
 *         required: true
 *         schema:
 *           type: string
 *         description: Unique key to prevent duplicate payments
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - amount
 *               - merchantId
 *             properties:
 *               amount:
 *                 type: number
 *                 example: 1000.00
 *               currency:
 *                 type: string
 *                 enum: [INR, USD, EUR, GBP]
 *                 default: INR
 *               merchantId:
 *                 type: string
 *                 example: "merchant-123"
 *               description:
 *                 type: string
 *                 example: "Order #12345"
 *               customerEmail:
 *                 type: string
 *                 example: "customer@example.com"
 *               metadata:
 *                 type: object
 *     responses:
 *       201:
 *         description: Payment created successfully
 *       400:
 *         description: Validation error
 *       409:
 *         description: Duplicate payment (idempotency conflict)
 *       429:
 *         description: Rate limit exceeded
 */
router.post(
  '/',
  paymentCreationLimiter,
  idempotencyMiddleware({ required: true }),
  validate(paymentValidator.createPayment),
  paymentController.createPayment
);

/**
 * @swagger
 * /api/v1/payments:
 *   get:
 *     summary: List all payments
 *     description: Retrieve payments with pagination and filtering
 *     tags: [Payments]
 *     parameters:
 *       - in: query
 *         name: status
 *         schema:
 *           type: string
 *           enum: [PENDING, PROCESSING, SUCCESS, FAILED, REFUNDED, CANCELLED]
 *       - in: query
 *         name: merchantId
 *         schema:
 *           type: string
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *           default: 1
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *           default: 20
 *       - in: query
 *         name: sortBy
 *         schema:
 *           type: string
 *           enum: [createdAt, amount, status, updatedAt]
 *       - in: query
 *         name: sortOrder
 *         schema:
 *           type: string
 *           enum: [asc, desc]
 *     responses:
 *       200:
 *         description: Paginated list of payments
 */
router.get(
  '/',
  validate(paymentValidator.listPayments),
  paymentController.listPayments
);

/**
 * @swagger
 * /api/v1/payments/{id}:
 *   get:
 *     summary: Get payment details
 *     description: Retrieve payment status and full history
 *     tags: [Payments]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *     responses:
 *       200:
 *         description: Payment details with history
 *       404:
 *         description: Payment not found
 */
router.get(
  '/:id',
  validate(paymentValidator.getPayment),
  paymentController.getPayment
);

/**
 * @swagger
 * /api/v1/payments/{id}/retry:
 *   post:
 *     summary: Retry a failed payment
 *     description: Manually triggers a retry for a payment in FAILED state
 *     tags: [Payments]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *     responses:
 *       200:
 *         description: Retry initiated
 *       404:
 *         description: Payment not found
 *       409:
 *         description: Invalid state for retry
 */
router.post(
  '/:id/retry',
  validate(paymentValidator.retryPayment),
  paymentController.retryPayment
);

/**
 * @swagger
 * /api/v1/payments/{id}/cancel:
 *   post:
 *     summary: Cancel a payment
 *     description: Cancels a payment that is in PENDING or FAILED state
 *     tags: [Payments]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *     responses:
 *       200:
 *         description: Payment cancelled
 *       404:
 *         description: Payment not found
 *       409:
 *         description: Invalid state for cancellation
 */
router.post(
  '/:id/cancel',
  validate(paymentValidator.cancelPayment),
  paymentController.cancelPayment
);

module.exports = router;
