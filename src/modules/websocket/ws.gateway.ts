import { Logger } from '@nestjs/common';
import { WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { Server } from 'socket.io';
import type { NormalizedLiveMatchPayload } from '../ingestion/interfaces/live-match-data.interface';

@WebSocketGateway({
  cors: {
    origin: '*',
  },
})
export class WsGateway {
  private readonly logger = new Logger(WsGateway.name);

  @WebSocketServer()
  server: Server;

  broadcastScoreUpdate(payload: NormalizedLiveMatchPayload): void {
    this.server.emit('score_update', payload);
    this.logger.log(`Broadcasted score_update for ${payload.match.matchId}`);
  }
}
