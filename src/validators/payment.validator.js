/**
 * Payment Request Validators
 * Joi schemas for validating payment API requests
 */
const Joi = require('joi');
const { SUPPORTED_CURRENCIES, PaymentStatus } = require('../utils/constants');

/**
 * Schema for creating a new payment
 */
const createPayment = {
  body: Joi.object({
    amount: Joi.number()
      .positive()
      .precision(2)
      .max(10000000) // Max 1 crore
      .required()
      .messages({
        'number.positive': 'Amount must be a positive number',
        'number.max': 'Amount cannot exceed 10,000,000',
        'any.required': 'Amount is required',
      }),
    currency: Joi.string()
      .valid(...SUPPORTED_CURRENCIES)
      .default('INR')
      .messages({
        'any.only': `Currency must be one of: ${SUPPORTED_CURRENCIES.join(', ')}`,
      }),
    merchantId: Joi.string()
      .trim()
      .min(1)
      .max(100)
      .required()
      .messages({
        'any.required': 'Merchant ID is required',
        'string.empty': 'Merchant ID cannot be empty',
      }),
    description: Joi.string()
      .trim()
      .max(500)
      .optional(),
    customerEmail: Joi.string()
      .email()
      .optional()
      .messages({
        'string.email': 'Please provide a valid email address',
      }),
    metadata: Joi.object()
      .optional()
      .default({}),
  }),
};

/**
 * Schema for getting payment by ID
 */
const getPayment = {
  params: Joi.object({
    id: Joi.string()
      .uuid()
      .required()
      .messages({
        'string.guid': 'Payment ID must be a valid UUID',
      }),
  }),
};

/**
 * Schema for listing payments
 */
const listPayments = {
  query: Joi.object({
    status: Joi.string()
      .valid(...Object.values(PaymentStatus))
      .optional(),
    merchantId: Joi.string()
      .optional(),
    page: Joi.number()
      .integer()
      .min(1)
      .default(1),
    limit: Joi.number()
      .integer()
      .min(1)
      .max(100)
      .default(20),
    sortBy: Joi.string()
      .valid('createdAt', 'amount', 'status', 'updatedAt')
      .default('createdAt'),
    sortOrder: Joi.string()
      .valid('asc', 'desc')
      .default('desc'),
  }),
};

/**
 * Schema for retry payment
 */
const retryPayment = {
  params: Joi.object({
    id: Joi.string()
      .uuid()
      .required(),
  }),
};

/**
 * Schema for cancel payment
 */
const cancelPayment = {
  params: Joi.object({
    id: Joi.string()
      .uuid()
      .required(),
  }),
};

/**
 * Schema for webhook payload
 */
const webhookPayload = {
  body: Joi.object({
    eventId: Joi.string()
      .required(),
    eventType: Joi.string()
      .valid('payment.success', 'payment.failed', 'payment.processing', 'payment.refunded')
      .required(),
    paymentId: Joi.string()
      .uuid()
      .required(),
    gatewayRef: Joi.string()
      .optional(),
    amount: Joi.number()
      .optional(),
    currency: Joi.string()
      .optional(),
    status: Joi.string()
      .optional(),
    reason: Joi.string()
      .optional(),
    timestamp: Joi.string()
      .isoDate()
      .optional(),
    signature: Joi.string()
      .optional(),
  }),
};

module.exports = {
  createPayment,
  getPayment,
  listPayments,
  retryPayment,
  cancelPayment,
  webhookPayload,
};
