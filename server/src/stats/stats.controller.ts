import { Controller, Get, Post, Query } from '@nestjs/common';
import { StatsService } from './stats.service';
import { parseInterval, parseLimit, parsePeriod } from './period.dto';

@Controller('stats')
export class StatsController {
  constructor(private readonly stats: StatsService) {}

  @Get('meta')
  meta() {
    return this.stats.meta();
  }

  @Get('overview')
  overview(@Query('from') from?: string, @Query('to') to?: string) {
    return this.stats.overview(parsePeriod(from, to));
  }

  @Get('products')
  products(@Query('from') from?: string, @Query('to') to?: string, @Query('limit') limit?: string) {
    return this.stats.products(parsePeriod(from, to), parseLimit(limit, 100));
  }

  @Get('stock')
  stock(@Query('from') from?: string, @Query('to') to?: string, @Query('limit') limit?: string) {
    return this.stats.stock(parsePeriod(from, to), parseLimit(limit, 200));
  }

  @Get('customers')
  customers(@Query('from') from?: string, @Query('to') to?: string, @Query('limit') limit?: string) {
    return this.stats.customers(parsePeriod(from, to), parseLimit(limit, 100));
  }

  @Get('trends')
  trends(
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('interval') interval?: string,
  ) {
    return this.stats.trends(parsePeriod(from, to), parseInterval(interval));
  }

  @Post('cache/clear')
  clearCache() {
    return this.stats.clearCache();
  }
}
