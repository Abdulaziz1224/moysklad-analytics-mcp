import { Module } from '@nestjs/common';
import { StatsModule } from '../stats/stats.module';
import { McpController } from './mcp.controller';
import { McpService } from './mcp.service';

@Module({
  imports: [StatsModule],
  controllers: [McpController],
  providers: [McpService],
})
export class McpModule {}
