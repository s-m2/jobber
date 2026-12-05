import fastify from 'fastify';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { registerWorkspaceRoutes } from './routes/workspaces.js';
import { registerReviewQueueRoutes } from './routes/review-queue.js';
import { WorkspaceManager } from '../core/workspace.js';
import { getEnv } from '../core/config.js';
import { seedDemoData } from './demo.js';

const __dirname = resolve(fileURLToPath(import.meta.url), '..');
const PROJECT_ROOT = resolve(__dirname, '../..');
const WEB_DIST = resolve(PROJECT_ROOT, 'web/dist');

export interface ServerOptions {
  port?: number;
  host?: string;
  demo?: boolean;
}

export async function createServer(options: ServerOptions = {}): Promise<{ server: ReturnType<typeof fastify>; close: () => Promise<void> }> {
  const env = getEnv();
  const port = options.port ?? env.SERVER_PORT;
  const host = options.host ?? env.SERVER_HOST;

  const isTest = process.env.NODE_ENV === 'test' || process.env.VITEST === 'true';

  const server = fastify({
    logger: isTest ? false : { level: 'info' },
  });

  // Register plugins
  await server.register(cors, { origin: true });

  // Serve static web dashboard assets if built
  if (existsSync(WEB_DIST)) {
    await server.register(fastifyStatic, {
      root: WEB_DIST,
      prefix: '/',
    });
  }

  // Health check
  server.get('/health', async () => ({ status: 'ok', timestamp: Date.now() }));

  // A single WorkspaceManager shared across all server routes (and closed on shutdown).
  const manager = new WorkspaceManager({ includeExamples: true });
  server.addHook('onClose', async () => {
    manager.closeAll();
  });

  // API routes (pass demo flag + shared manager to workspace routes)
  await server.register(registerWorkspaceRoutes, {
    prefix: '',
    demo: Boolean(options.demo),
    manager,
  });

  // Review queue routes (human review of needs_review applications)
  await server.register(registerReviewQueueRoutes, { prefix: '', manager });

  // Serve web dashboard for non-API routes (SPA fallback)
  server.setNotFoundHandler((request, reply) => {
    if (request.url.startsWith('/api/')) {
      reply.code(404);
      return { error: 'Not found' };
    }
    if (existsSync(WEB_DIST)) {
      return reply.sendFile('index.html');
    }
    reply.code(404);
    return { error: 'Dashboard not built. Run npm run web:build' };
  });

  // Seed demo data before starting to listen (if demo mode)
  if (options.demo) {
    await seedDemoData();
  }

  // Start server
  await server.listen({ port, host });

  server.log.info(`🚀 Jobber API server running at http://${host}:${port}`);
  server.log.info(`📊 Dashboard available at http://${host}:${port}`);
  server.log.info(`🔗 API endpoints at http://${host}:${port}/api/*`);

  if (options.demo) {
    server.log.info(`🎭 Demo mode enabled - example workspaces will be available`);
  }

  return {
    server,
    close: async () => {
      await server.close();
    },
  };
}

export async function serve(options: ServerOptions = {}): Promise<void> {
  const { close } = await createServer(options);

  // Handle graceful shutdown
  const shutdown = async (signal: string) => {
    console.log(`\nReceived ${signal}, shutting down gracefully...`);
    await close();
    process.exit(0);
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}