import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../config/app-config.js';

/** Current time; `REFERENCE_DATE` pins "today" for deterministic demos/tests against the synthetic dataset. */
@Injectable()
export class Clock {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  now(): Date {
    if (!this.config.referenceDate) return new Date();
    const real = new Date();
    return new Date(`${this.config.referenceDate}T${real.toISOString().slice(11)}`);
  }
}
