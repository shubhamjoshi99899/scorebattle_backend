import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { EVENTS } from '../../common/constants/events';
import { EventBusService } from '../../common/eventbus/eventbus.service';
import type { NormalizedLiveMatchPayload } from '../ingestion/interfaces/live-match-data.interface';

@Injectable()
export class NotificationListener implements OnModuleInit {
  private readonly logger = new Logger(NotificationListener.name);

  constructor(private readonly eventBusService: EventBusService) {}

  onModuleInit(): void {
    this.eventBusService.on<NormalizedLiveMatchPayload>(EVENTS.SCORE_UPDATED, (payload) => {
      if (payload.liveScore.lastEvent.type === 'WICKET') {
        this.logger.log('Send notification');
      }
    });
  }
}
