import { Module } from '@nestjs/common';
import { WsGateway } from './ws.gateway';
import { WsListener } from './ws.listener';

@Module({
  providers: [WsGateway, WsListener],
  exports: [WsGateway],
})
export class WebsocketModule {}
