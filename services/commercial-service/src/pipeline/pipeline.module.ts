import { Module } from '@nestjs/common';
import { PipelineController } from './pipeline.controller.js';
import { PipelineService } from './pipeline.service.js';

@Module({ providers: [PipelineService], controllers: [PipelineController], exports: [PipelineService] })
export class PipelineModule {}
