/**
 * Prisma Client Singleton
 * Ensures a single database connection pool across the application
 */
const { PrismaClient } = require('@prisma/client');
const config = require('./index');
const logger = require('../utils/logger');

let prisma;

/**
 * Creates or returns the singleton Prisma client instance
 * @returns {PrismaClient}
 */
function getPrismaClient() {
  if (!prisma) {
    prisma = new PrismaClient({
      log: config.env === 'development'
        ? [
            { emit: 'event', level: 'query' },
            { emit: 'event', level: 'error' },
            { emit: 'event', level: 'warn' },
          ]
        : [{ emit: 'event', level: 'error' }],
    });

    // Log slow queries in development
    if (config.env === 'development') {
      prisma.$on('query', (e) => {
        if (e.duration > 100) {
          logger.warn('Slow query detected', {
            query: e.query,
            duration: `${e.duration}ms`,
          });
        }
      });
    }

    prisma.$on('error', (e) => {
      logger.error('Prisma error', { error: e.message });
    });
  }

  return prisma;
}

/**
 * Disconnects the Prisma client gracefully
 */
async function disconnectPrisma() {
  if (prisma) {
    await prisma.$disconnect();
    prisma = null;
    logger.info('Database connection closed');
  }
}

module.exports = { getPrismaClient, disconnectPrisma };
