import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';

/** Rate limit per authenticated user (falls back to client IP). */
@Injectable()
export class UserThrottlerGuard extends ThrottlerGuard {
  protected override async getTracker(req: Record<string, any>): Promise<string> {
    return req.principal?.userId ? `user:${req.principal.userId}` : `ip:${req.ips?.length ? req.ips[0] : req.ip}`;
  }
}
