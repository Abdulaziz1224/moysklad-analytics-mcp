import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { MoySkladModule } from './moysklad/moysklad.module';
import { StatsModule } from './stats/stats.module';
import { AssistantModule } from './assistant/assistant.module';
import { McpModule } from './mcp/mcp.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['../.env', '.env'],
    }),
    MoySkladModule,
    StatsModule,
    AssistantModule,
    McpModule,
  ],
})
export class AppModule {}
