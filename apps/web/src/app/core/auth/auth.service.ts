import { Injectable, computed, inject, signal } from '@angular/core';
import { OAuthService } from 'angular-oauth2-oidc';
import { APP_CONFIG } from '../config/app-config';
import { ACCESS, AccessKey, ROLES, Role } from './roles';

export interface CurrentUser {
  sub: string;
  username: string;
  name: string;
  email?: string;
  orgId: string | null;
  roles: Role[];
}

function decodeJwtPayload(token: string): Record<string, unknown> {
  const part = token.split('.')[1] ?? '';
  const b64 = part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '=');
  const json = decodeURIComponent(
    atob(b64)
      .split('')
      .map((c) => '%' + c.charCodeAt(0).toString(16).padStart(2, '0'))
      .join(''),
  );
  return JSON.parse(json) as Record<string, unknown>;
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly oauth = inject(OAuthService);
  private readonly config = inject(APP_CONFIG);

  private readonly userSignal = signal<CurrentUser | null>(null);
  readonly user = this.userSignal.asReadonly();
  readonly bootError = signal<string | null>(null);
  readonly roles = computed(() => this.userSignal()?.roles ?? []);

  async init(): Promise<void> {
    this.oauth.configure({
      issuer: this.config.oidcIssuer,
      clientId: this.config.oidcClientId,
      redirectUri: window.location.origin + '/',
      postLogoutRedirectUri: window.location.origin + '/',
      responseType: 'code',
      scope: this.config.oidcScope,
      requireHttps: false,
      showDebugInformation: false,
      useSilentRefresh: false,
      sessionChecksEnabled: false,
      clearHashAfterLogin: true,
    });
    this.oauth.events.subscribe((e) => {
      if (e.type === 'token_received' || e.type === 'token_refreshed') this.refreshUser();
      if (e.type === 'token_refresh_error' || e.type === 'session_terminated') this.login();
    });
    const params = new URLSearchParams(window.location.search);
    const oidcError = params.get('error');
    if (oidcError) {
      window.history.replaceState(null, '', window.location.pathname);
      this.bootError.set(`O provedor de identidade recusou a autenticação: ${params.get('error_description') ?? oidcError}.`);
      return;
    }
    try {
      await this.oauth.loadDiscoveryDocument();
    } catch {
      this.bootError.set(
        `Não foi possível contactar o provedor de identidade (${this.config.oidcIssuer}). Verifique se o Keycloak está em execução.`,
      );
      return;
    }
    try {
      await this.oauth.tryLoginCodeFlow();
    } catch {
      this.bootError.set('Falha ao concluir o login. Tente novamente.');
      return;
    }
    if (!this.oauth.hasValidAccessToken()) {
      if (this.oauth.getRefreshToken()) {
        try {
          await this.oauth.refreshToken();
        } catch {
          this.login();
          return;
        }
      } else {
        this.login();
        return;
      }
    }
    this.oauth.setupAutomaticSilentRefresh();
    this.refreshUser();
    const target = this.oauth.state ? decodeState(this.oauth.state) : null;
    if (target && target.startsWith('/') && !target.startsWith('//') && target !== '/') {
      // Runs inside the app initializer, before the router's initial navigation reads the URL.
      window.history.replaceState(null, '', target);
    }
  }

  login(returnUrl = window.location.pathname + window.location.search): void {
    this.oauth.initCodeFlow(returnUrl);
  }

  logout(): void {
    this.oauth.logOut();
  }

  accessToken(): string | null {
    return this.oauth.hasValidAccessToken() ? this.oauth.getAccessToken() : null;
  }

  hasAnyRole(roles: readonly Role[]): boolean {
    const mine = this.roles();
    return roles.some((r) => mine.includes(r));
  }

  can(key: AccessKey): boolean {
    return this.hasAnyRole(ACCESS[key]);
  }

  private refreshUser(): void {
    const token = this.oauth.getAccessToken();
    if (!token) {
      this.userSignal.set(null);
      return;
    }
    const c = decodeJwtPayload(token);
    const realmRoles = ((c['realm_access'] as { roles?: string[] } | undefined)?.roles ?? []).filter((r): r is Role =>
      (ROLES as readonly string[]).includes(r),
    );
    this.userSignal.set({
      sub: String(c['sub'] ?? ''),
      username: String(c['preferred_username'] ?? ''),
      name: String(c['name'] ?? c['preferred_username'] ?? ''),
      email: c['email'] ? String(c['email']) : undefined,
      orgId: c['org_id'] ? String(c['org_id']) : null,
      roles: realmRoles,
    });
  }
}

/** The library URL-encodes the additional state (possibly more than once along the redirect); decode until stable. */
function decodeState(state: string): string {
  let v = state;
  for (let i = 0; i < 4 && /%[0-9a-f]{2}/i.test(v); i++) {
    try {
      v = decodeURIComponent(v);
    } catch {
      break;
    }
  }
  return v;
}
