import { Global, Module } from '@nestjs/common';
import { MoySkladService } from './moysklad.service';

@Global()
@Module({
  providers: [MoySkladService],
  exports: [MoySkladService],
})
export class MoySkladModule {}
