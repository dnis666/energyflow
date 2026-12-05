import { Module } from '@nestjs/common';
import { CxInsightsService } from './cx-insights.service.js';
import { CxOperationsService } from './cx-operations.service.js';
import { CxController } from './cx.controller.js';

@Module({ providers: [CxInsightsService, CxOperationsService], controllers: [CxController] })
export class CxModule {}
