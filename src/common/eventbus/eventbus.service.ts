import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { EventEmitter } from 'node:events';
import type { AppEvent } from '../constants/events';

type EventHandler<TPayload> = (payload: TPayload) => void;

@Injectable()
export class EventBusService implements OnModuleDestroy {
  private readonly emitter = new EventEmitter();

  emit<TPayload>(event: AppEvent | string, payload: TPayload): void {
    this.emitter.emit(event, payload);
  }

  on<TPayload>(event: AppEvent | string, handler: EventHandler<TPayload>): void {
    this.emitter.on(event, handler as EventHandler<unknown>);
  }

  onModuleDestroy(): void {
    this.emitter.removeAllListeners();
  }
}
