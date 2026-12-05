import { BreakpointObserver } from '@angular/cdk/layout';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { filter, map } from 'rxjs';
import { AuthService } from '../core/auth/auth.service';
import { ROLE_LABELS } from '../core/auth/roles';
import { NAVIGATION } from '../core/nav/navigation';
import { OrganizationContext } from '../core/api/organization-context';
import { ThemeService } from '../core/theme/theme.service';
import { Icon } from '../shared/ui/icon';

const COLLAPSE_KEY = 'ef-sidebar-collapsed';

@Component({
  selector: 'ef-shell',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, MatMenuModule, MatTooltipModule, Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './shell.html',
  styleUrl: './shell.scss',
  host: { '[class.collapsed]': 'collapsed()', '[class.mobile]': 'mobile()', '[class.mobile-open]': 'mobileOpen()' },
})
export class Shell {
  protected readonly auth = inject(AuthService);
  protected readonly theme = inject(ThemeService);
  protected readonly org = inject(OrganizationContext);
  private readonly router = inject(Router);

  protected readonly mobile = toSignal(
    inject(BreakpointObserver)
      .observe('(max-width: 960px)')
      .pipe(map((s) => s.matches)),
    { initialValue: false },
  );
  private readonly collapsedPref = signal(localStorage.getItem(COLLAPSE_KEY) === '1');
  protected readonly collapsed = computed(() => !this.mobile() && this.collapsedPref());
  protected readonly mobileOpen = signal(false);

  protected readonly groups = computed(() => {
    this.auth.roles();
    return NAVIGATION.map((g) => ({ ...g, items: g.items.filter((i) => this.auth.can(i.access)) })).filter((g) => g.items.length);
  });

  protected readonly initials = computed(() => {
    const n = this.auth.user()?.name ?? '';
    const parts = n.trim().split(/\s+/);
    return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? (parts[parts.length - 1][0] ?? '') : '')).toUpperCase();
  });

  protected readonly roleLabels = computed(() => (this.auth.user()?.roles ?? []).map((r) => ROLE_LABELS[r]).join(', '));

  constructor() {
    this.router.events.pipe(filter((e) => e instanceof NavigationEnd)).subscribe(() => this.mobileOpen.set(false));
  }

  toggleSidebar(): void {
    if (this.mobile()) {
      this.mobileOpen.update((v) => !v);
      return;
    }
    const next = !this.collapsedPref();
    this.collapsedPref.set(next);
    localStorage.setItem(COLLAPSE_KEY, next ? '1' : '0');
  }

  focusMain(event: Event): void {
    event.preventDefault();
    document.getElementById('main')?.focus();
  }
}
