/**
 * Correlation ID utility
 * Generates and manages unique correlation IDs for request tracing
 */
const { v4: uuidv4 } = require('uuid');

/**
 * Generates a new correlation ID
 * @returns {string} UUID v4
 */
function generateCorrelationId() {
  return uuidv4();
}

/**
 * Extracts correlation ID from request headers or generates a new one
 * @param {import('express').Request} req
 * @returns {string}
 */
function getCorrelationId(req) {
  return req.headers['x-correlation-id'] || generateCorrelationId();
}

module.exports = {
  generateCorrelationId,
  getCorrelationId,
};
