import { Global, Module } from '@nestjs/common';
import { EventBusService } from './eventbus.service';

@Global()
@Module({
  providers: [EventBusService],
  exports: [EventBusService],
})
export class EventBusModule {}
