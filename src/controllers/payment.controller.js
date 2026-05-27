/**
 * Payment Controller
 * HTTP request handlers for payment endpoints
 */
const paymentService = require('../services/payment.service');
const logger = require('../utils/logger');

/**
 * POST /api/v1/payments
 * Initiates a new payment
 */
async function createPayment(req, res, next) {
  try {
    const payment = await paymentService.initiatePayment(
      req.body,
      req.idempotencyKey,
      req.correlationId
    );

    res.status(201).json({
      success: true,
      data: payment,
      message: 'Payment initiated and queued for processing',
      correlationId: req.correlationId,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    next(error);
  }
}

/**
 * GET /api/v1/payments/:id
 * Gets payment status with full history
 */
async function getPayment(req, res, next) {
  try {
    const payment = await paymentService.getPaymentStatus(req.params.id);

    res.json({
      success: true,
      data: payment,
      correlationId: req.correlationId,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    next(error);
  }
}

/**
 * GET /api/v1/payments
 * Lists payments with pagination and filtering
 */
async function listPayments(req, res, next) {
  try {
    const result = await paymentService.listPayments(req.query);

    res.json({
      success: true,
      data: result.payments,
      pagination: result.pagination,
      correlationId: req.correlationId,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    next(error);
  }
}

/**
 * POST /api/v1/payments/:id/retry
 * Manually retries a failed payment
 */
async function retryPayment(req, res, next) {
  try {
    const payment = await paymentService.retryPayment(
      req.params.id,
      req.correlationId
    );

    res.json({
      success: true,
      data: payment,
      message: 'Payment retry initiated',
      correlationId: req.correlationId,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    next(error);
  }
}

/**
 * POST /api/v1/payments/:id/cancel
 * Cancels a pending payment
 */
async function cancelPayment(req, res, next) {
  try {
    const payment = await paymentService.cancelPayment(
      req.params.id,
      req.correlationId
    );

    res.json({
      success: true,
      data: payment,
      message: 'Payment cancelled successfully',
      correlationId: req.correlationId,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    next(error);
  }
}

module.exports = {
  createPayment,
  getPayment,
  listPayments,
  retryPayment,
  cancelPayment,
};
