import fastify from 'fastify';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { registerWorkspaceRoutes } from './routes/workspaces.js';
import { getEnv } from '../core/config.js';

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

  const isTest = process.env.NODE_ENV === 'test' || process.env.VITEST === 'true' || options.demo === true;
  
  const server = fastify({
    logger: isTest ? false : {
      level: 'info',
      transport: {
        target: 'pino-pretty',
        options: { colorize: true, translateTime: 'HH:MM:ss Z', ignore: 'pid,hostname' },
      },
    },
  });

  // Register plugins
  await server.register(cors, { origin: true });
  await server.register(fastifyStatic, {
    root: WEB_DIST,
    prefix: '/',
    decorateReply: false,
  });

  // Health check
  server.get('/health', async () => ({ status: 'ok', timestamp: Date.now() }));

  // API routes
  await server.register(registerWorkspaceRoutes, { prefix: '' });

  // Serve web dashboard for non-API routes (SPA fallback)
  server.setNotFoundHandler((request, reply) => {
    if (request.url.startsWith('/api/')) {
      reply.code(404);
      return { error: 'Not found' };
    }
    return reply.sendFile('index.html');
  });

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