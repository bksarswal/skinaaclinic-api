import express, { type Express } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { rateLimit } from 'express-rate-limit';
import { pinoHttp } from 'pino-http';
import { env } from './config/env.js';
import { logger } from './utils/logger.js';
import HealthRouter from './modules/health/health.route.js';
import DocsRouter from './modules/docs/docs.route.js';
import { errorHandler, notFoundHandler } from './utils/error.js';

const app: Express = express();

// 1. Request logging
app.use(
  pinoHttp({
    logger,
    redact: {
      paths: ['req.headers.authorization', 'req.headers.cookie'],
      censor: '[REDACTED]',
    },
  }),
);

// 2. Security headers
app.use(helmet());

// 3. CORS
app.use(
  cors({
    origin: env.CLIENT_URL,
    credentials: true,
  }),
);

// 4. JSON body parsing with sensible limit
app.use(express.json({ limit: '1mb' }));

// 5. Global rate limiter (generous per IP)
const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 1000,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many requests, please try again later.',
    code: 'TOO_MANY_REQUESTS',
  },
});
app.use(globalLimiter);

// 6. Routes
app.use(HealthRouter);
// Future module routers are mounted in app.ts under /api/v1/<name> (e.g. app.use('/api/v1/auth', AuthRouter))
app.use('/api/v1', DocsRouter);

// 7. Not Found handler
app.use(notFoundHandler);

// 8. Central Error handler
app.use(errorHandler);

export { app };
