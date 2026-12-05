import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { CallerContext, Principal, Role } from './principal.js';

export const IS_PUBLIC = 'auth:public';
export const ROLES_KEY = 'auth:roles';

export const Public = () => SetMetadata(IS_PUBLIC, true);
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);

export const CurrentUser = createParamDecorator((_data: unknown, ctx: ExecutionContext): Principal => {
  return ctx.switchToHttp().getRequest().principal as Principal;
});

export const Caller = createParamDecorator((_data: unknown, ctx: ExecutionContext): CallerContext => {
  const req = ctx.switchToHttp().getRequest();
  return {
    principal: req.principal as Principal,
    token: req.accessToken as string,
    correlationId: (req.headers?.['x-correlation-id'] as string | undefined) ?? randomUUID(),
  };
});
