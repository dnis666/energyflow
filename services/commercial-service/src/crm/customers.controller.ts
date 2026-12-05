import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, Roles } from '../auth/decorators.js';
import { Perm } from '../auth/permissions.js';
import type { Principal } from '../auth/principal.js';
import { UuidPipe } from '../common/uuid.pipe.js';
import { ContactDto, CreateCustomerDto, CustomerQueryDto, ReassignCustomerDto, TimelineQueryDto, UpdateContactDto, UpdateCustomerDto } from './customers.dto.js';
import { CustomersService } from './customers.service.js';

@ApiTags('CRM - Customers')
@ApiBearerAuth()
@Controller('customers')
export class CustomersController {
  constructor(private readonly customers: CustomersService) {}

  @Get()
  @Roles(...Perm.CUSTOMER_READ)
  list(@CurrentUser() user: Principal, @Query() q: CustomerQueryDto) {
    return this.customers.list(user, q);
  }

  @Get('segmentation')
  @Roles(...Perm.CUSTOMER_READ)
  segmentation(@CurrentUser() user: Principal) {
    return this.customers.segmentation(user);
  }

  @Get(':id')
  @Roles(...Perm.CUSTOMER_READ)
  get(@CurrentUser() user: Principal, @Param('id', UuidPipe) id: string) {
    return this.customers.get(user, id);
  }

  @Post()
  @Roles(...Perm.CUSTOMER_WRITE)
  create(@CurrentUser() user: Principal, @Body() dto: CreateCustomerDto) {
    return this.customers.create(user, dto);
  }

  @Patch(':id')
  @Roles(...Perm.CUSTOMER_WRITE)
  update(@CurrentUser() user: Principal, @Param('id', UuidPipe) id: string, @Body() dto: UpdateCustomerDto) {
    return this.customers.update(user, id, dto);
  }

  @Post(':id/reassign')
  @HttpCode(200)
  @Roles(...Perm.PIPELINE_MANAGE)
  reassign(@CurrentUser() user: Principal, @Param('id', UuidPipe) id: string, @Body() dto: ReassignCustomerDto) {
    return this.customers.reassign(user, id, dto.accountManagerId);
  }

  @Get(':id/contacts')
  @Roles(...Perm.CUSTOMER_READ)
  contacts(@CurrentUser() user: Principal, @Param('id', UuidPipe) id: string) {
    return this.customers.contacts(user, id);
  }

  @Post(':id/contacts')
  @Roles(...Perm.CUSTOMER_WRITE)
  addContact(@CurrentUser() user: Principal, @Param('id', UuidPipe) id: string, @Body() dto: ContactDto) {
    return this.customers.addContact(user, id, dto);
  }

  @Patch(':id/contacts/:contactId')
  @Roles(...Perm.CUSTOMER_WRITE)
  updateContact(@CurrentUser() user: Principal, @Param('id', UuidPipe) id: string, @Param('contactId', UuidPipe) contactId: string, @Body() dto: UpdateContactDto) {
    return this.customers.updateContact(user, id, contactId, dto);
  }

  @Get(':id/contracts')
  @Roles(...Perm.CUSTOMER_READ)
  contracts(@CurrentUser() user: Principal, @Param('id', UuidPipe) id: string) {
    return this.customers.contracts(user, id);
  }

  @Get(':id/timeline')
  @Roles(...Perm.CUSTOMER_READ)
  timeline(@CurrentUser() user: Principal, @Param('id', UuidPipe) id: string, @Query() q: TimelineQueryDto) {
    return this.customers.timeline(user, id, q);
  }
}
