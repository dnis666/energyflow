import { Global, Module } from '@nestjs/common';
import { APP_CONFIG, loadConfig } from '../config/app-config.js';
import { Clock } from './clock.js';

@Global()
@Module({ providers: [{ provide: APP_CONFIG, useFactory: () => loadConfig() }, Clock], exports: [APP_CONFIG, Clock] })
export class CommonModule {}
