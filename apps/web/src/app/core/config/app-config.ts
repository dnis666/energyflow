import { InjectionToken } from '@angular/core';

export interface AppConfig {
  oidcIssuer: string;
  oidcClientId: string;
  oidcScope: string;
  apiBase: string;
  timeZone: string;
}

declare global {
  interface Window {
    __EF_CONFIG__?: Partial<AppConfig>;
  }
}

const defaults: AppConfig = {
  oidcIssuer: 'http://localhost:8180/realms/energyflow',
  oidcClientId: 'energyflow-web',
  oidcScope: 'openid',
  apiBase: '/api/v1',
  timeZone: 'America/Sao_Paulo',
};

export const APP_CONFIG = new InjectionToken<AppConfig>('APP_CONFIG', {
  providedIn: 'root',
  factory: () => ({ ...defaults, ...(typeof window !== 'undefined' ? window.__EF_CONFIG__ : {}) }),
});
