import { Module } from '@nestjs/common';
import { ActivitiesController, ActivitiesService } from './activities.js';
import { CustomersController } from './customers.controller.js';
import { CustomersService } from './customers.service.js';
import { LeadsController } from './leads.controller.js';
import { LeadsService } from './leads.service.js';
import { SalesRepsController } from './sales-reps.controller.js';

@Module({
  providers: [LeadsService, CustomersService, ActivitiesService],
  controllers: [LeadsController, CustomersController, ActivitiesController, SalesRepsController],
  exports: [CustomersService],
})
export class CrmModule {}
