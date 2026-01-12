import Fastify from 'fastify';
import rateLimit from '@fastify/rate-limit';
import { registerApiKeyAuth } from './auth.js';
import { registerHealthRoutes } from './routes/health.js';
import { registerConfigRoutes } from './routes/config.js';
import { registerWorkItemRoutes } from './routes/workItems.js';
import { registerIntakeRoutes } from './routes/intake.js';
import { registerArtifactRoutes } from './routes/artifacts.js';
import { registerWebhookRoutes } from './routes/webhooks.js';
import { registerJobRoutes } from './routes/jobs.js';
import { registerAiRoutes } from './routes/ai.js';
import { registerOpsLogRoutes } from './routes/opsLog.js';

export function buildServer(apiKey: string) {
  const app = Fastify({ logger: true });

  app.register(rateLimit, {
    global: false,
  });

  registerApiKeyAuth(app, apiKey);
  app.register(registerHealthRoutes);
  app.register(registerConfigRoutes);
  app.register(registerWorkItemRoutes);
  app.register(registerIntakeRoutes);
  app.register(registerArtifactRoutes);
  app.register(registerWebhookRoutes);
  app.register(registerJobRoutes);
  app.register(registerAiRoutes);
  app.register(registerOpsLogRoutes);

  return app;
}
