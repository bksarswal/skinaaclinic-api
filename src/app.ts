import express, { type Express } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { pinoHttp } from 'pino-http';
import { env } from './config/env.js';
import { logger } from './utils/logger.js';
import { requireCustomCsrfHeader } from './utils/csrf.js';
import { globalLimiter } from './utils/rateLimit.js';
import HealthRouter from './modules/health/health.route.js';
import DocsRouter from './modules/docs/docs.route.js';
import AuthRouter from './modules/auth/auth.route.js';
import StaffRouter from './modules/staff/staff.route.js';
import AuditRouter from './modules/audit/audit.route.js';
import { errorHandler, notFoundHandler } from './utils/error.js';

const app: Express = express();

// 0. Trust proxy (env-driven, disabled by default)
app.set('trust proxy', env.TRUST_PROXY);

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

// 4. JSON body parsing with sensible limit & cookie parsing
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());

// 5. Global rate limiter & custom-header CSRF protection
app.use(globalLimiter);
app.use(requireCustomCsrfHeader);

// 6. Routes
app.use(HealthRouter);
app.use('/api/v1', DocsRouter);
app.use('/api/v1/auth', AuthRouter);
app.use('/api/v1/staff', StaffRouter);
app.use('/api/v1/audit', AuditRouter);

// 7. Not Found handler
app.use(notFoundHandler);

// 8. Central Error handler
app.use(errorHandler);

export { app };
