import { Module } from '@nestjs/common';
import { StatsController } from './stats.controller';
import { StatsService } from './stats.service';
import { HealthController } from './health.controller';

@Module({
  controllers: [StatsController, HealthController],
  providers: [StatsService],
  exports: [StatsService],
})
export class StatsModule {}
