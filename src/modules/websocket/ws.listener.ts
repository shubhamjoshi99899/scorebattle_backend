import { Injectable, OnModuleInit } from '@nestjs/common';
import { EVENTS } from '../../common/constants/events';
import { EventBusService } from '../../common/eventbus/eventbus.service';
import type { NormalizedLiveMatchPayload } from '../ingestion/interfaces/live-match-data.interface';
import { WsGateway } from './ws.gateway';

@Injectable()
export class WsListener implements OnModuleInit {
  constructor(
    private readonly eventBusService: EventBusService,
    private readonly wsGateway: WsGateway,
  ) {}

  onModuleInit(): void {
    this.eventBusService.on<NormalizedLiveMatchPayload>(EVENTS.SCORE_UPDATED, (payload) => {
      this.wsGateway.broadcastScoreUpdate(payload);
    });
  }
}
