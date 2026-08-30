import { Controller, Get } from '@nestjs/common';
import { MoySkladService } from '../moysklad/moysklad.service';

/**
 * Unauthenticated liveness probe (see publicPaths in auth.middleware).
 * Reports only whether a token is configured — never the token, and no account data.
 */
@Controller('health')
export class HealthController {
  constructor(private readonly ms: MoySkladService) {}

  @Get()
  health() {
    return {
      status: 'ok',
      tokenConfigured: this.ms.hasToken,
      uptimeSeconds: Math.round(process.uptime()),
    };
  }
}
