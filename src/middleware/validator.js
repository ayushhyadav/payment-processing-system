/**
 * Request Validation Middleware
 * Uses Joi for request body/params/query validation
 */
const { ValidationError } = require('../utils/errors');

/**
 * Creates a validation middleware for the given Joi schema
 * @param {Object} schema - Joi validation schema with optional body, params, query keys
 * @returns {Function} Express middleware
 */
function validate(schema) {
  return (req, res, next) => {
    const errors = [];

    // Validate body
    if (schema.body) {
      const { error, value } = schema.body.validate(req.body, {
        abortEarly: false,
        stripUnknown: true,
      });
      if (error) {
        errors.push(
          ...error.details.map((d) => ({
            field: d.path.join('.'),
            message: d.message,
            type: d.type,
          }))
        );
      } else {
        req.body = value; // Use sanitized/coerced values
      }
    }

    // Validate params
    if (schema.params) {
      const { error, value } = schema.params.validate(req.params, {
        abortEarly: false,
        stripUnknown: true,
      });
      if (error) {
        errors.push(
          ...error.details.map((d) => ({
            field: `params.${d.path.join('.')}`,
            message: d.message,
            type: d.type,
          }))
        );
      } else {
        req.params = value;
      }
    }

    // Validate query
    if (schema.query) {
      const { error, value } = schema.query.validate(req.query, {
        abortEarly: false,
        stripUnknown: true,
      });
      if (error) {
        errors.push(
          ...error.details.map((d) => ({
            field: `query.${d.path.join('.')}`,
            message: d.message,
            type: d.type,
          }))
        );
      } else {
        req.query = value;
      }
    }

    if (errors.length > 0) {
      return next(new ValidationError('Validation failed', errors));
    }

    next();
  };
}

module.exports = { validate };
