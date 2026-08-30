import 'reflect-metadata';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { ApiExceptionFilter } from './common/api-exception.filter';
import {
  createBasicAuth,
  createMcpAuth,
  MCP_PATH,
  resolveAuthConfig,
  resolveMcpToken,
} from './common/auth.middleware';
import { createOAuth, isAccessToken } from './oauth/oauth.middleware';

interface Expressish {
  method: string;
  path: string;
}

interface Responseish {
  sendFile: (path: string) => void;
}

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: ['error', 'warn', 'log'],
  });
  const logger = new Logger('bootstrap');

  // Auth is installed before anything else so no route — API or static asset —
  // can be reached without credentials. Order matters: the OAuth endpoints are
  // public by design (they ARE the login), the MCP guard fully owns its path
  // (admit or 401), and Basic auth takes everything that remains. Without an
  // MCP_TOKEN the first two are absent and /api/mcp falls under Basic auth
  // like any other route.
  const auth = resolveAuthConfig(logger);
  const mcpToken = resolveMcpToken(logger);
  if (mcpToken) {
    app.use(
      createOAuth({
        secret: mcpToken,
        user: auth?.user ?? null,
        password: auth?.password ?? null,
        publicUrl: process.env.PUBLIC_URL?.trim() || undefined,
        resourcePath: MCP_PATH,
      }),
    );
    app.use(createMcpAuth(mcpToken, { alsoAccept: (v) => isAccessToken(v, mcpToken) }));
    logger.log('OAuth login enabled for MCP (authorize/token/register under /oauth)');
  }
  if (auth) {
    if (mcpToken) auth.publicPaths = [...(auth.publicPaths ?? []), MCP_PATH];
    app.use(createBasicAuth(auth));
    logger.log(`Basic auth enabled for user "${auth.user}"`);
  }

  app.setGlobalPrefix('api');
  app.useGlobalFilters(new ApiExceptionFilter());
  // Query params are validated explicitly in period.dto.ts, so no ValidationPipe
  // (and no class-validator/class-transformer dependency) is needed.

  // Only the Vite dev server is a separate origin. In the built image the SPA is
  // served from here, so no cross-origin request exists to allow.
  if (process.env.NODE_ENV !== 'production') {
    app.enableCors({ origin: ['http://localhost:5173', 'http://127.0.0.1:5173'] });
  }

  // Serve the built SPA from the same origin, so the deployment is one container
  // and one Caddy route rather than two.
  const staticRoot = process.env.STATIC_ROOT ?? join(__dirname, '..', 'public');
  if (existsSync(staticRoot)) {
    app.useStaticAssets(staticRoot, { index: false });
    const indexHtml = join(staticRoot, 'index.html');

    // Registered as middleware rather than a wildcard route: Express 5 changed
    // path-pattern parsing, and an explicit path check is immune to that.
    // Anything unmatched and not under /api falls through to the SPA shell.
    const expressApp = app.getHttpAdapter().getInstance() as {
      use: (fn: (req: Expressish, res: Responseish, next: () => void) => void) => void;
    };
    expressApp.use((req, res, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/api/')) return next();
      res.sendFile(indexHtml);
    });

    logger.log(`Serving dashboard from ${staticRoot}`);
  } else {
    logger.log(`No static bundle at ${staticRoot} — API only (use the Vite dev server)`);
  }

  const port = Number(process.env.PORT ?? 8787);
  const host = process.env.HOST ?? '0.0.0.0';
  await app.listen(port, host);
  logger.log(`Listening on http://${host}:${port} (API under /api)`);
}

void bootstrap();
