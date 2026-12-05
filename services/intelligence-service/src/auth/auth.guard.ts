import { CanActivate, ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { forbidden, ProblemException } from '../common/problem.js';
import { IS_PUBLIC, ROLES_KEY } from './decorators.js';
import { InvalidTokenError, JwtVerifier } from './jwt-verifier.js';
import { hasAnyRole, type Role } from './principal.js';

const unauthorized = (detail: string) => new ProblemException(HttpStatus.UNAUTHORIZED, 'unauthorized', 'Unauthorized', detail);

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly verifier: JwtVerifier,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;
    const req = ctx.switchToHttp().getRequest();
    const header: string | undefined = req.headers?.authorization;
    if (!header?.startsWith('Bearer ')) throw unauthorized('Bearer token required');
    try {
      const token = header.slice(7).trim();
      req.principal = await this.verifier.verify(token);
      req.accessToken = token;
    } catch (e) {
      if (e instanceof InvalidTokenError) throw unauthorized('Invalid or expired token');
      throw e;
    }
    const required = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, targets);
    if (required?.length && !hasAnyRole(req.principal, required)) throw forbidden();
    return true;
  }
}
