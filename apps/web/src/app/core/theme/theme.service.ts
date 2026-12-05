import { DOCUMENT, Injectable, computed, effect, inject, signal } from '@angular/core';
import { ThemeMode, chart, colors } from '@energyflow/design-tokens';

const STORAGE_KEY = 'ef-theme';

@Injectable({ providedIn: 'root' })
export class ThemeService {
  private readonly doc = inject(DOCUMENT);
  private readonly media = this.doc.defaultView?.matchMedia?.('(prefers-color-scheme: dark)') ?? null;
  private readonly explicit = signal<ThemeMode | null>(this.readStored());
  private readonly system = signal<ThemeMode>(this.media?.matches ? 'dark' : 'light');

  readonly mode = computed<ThemeMode>(() => this.explicit() ?? this.system());
  readonly colors = computed(() => colors[this.mode()]);
  readonly chart = computed(() => chart[this.mode()]);

  constructor() {
    this.media?.addEventListener('change', (e) => this.system.set(e.matches ? 'dark' : 'light'));
    effect(() => {
      this.doc.documentElement.setAttribute('data-theme', this.mode());
    });
  }

  toggle(): void {
    const next: ThemeMode = this.mode() === 'dark' ? 'light' : 'dark';
    this.explicit.set(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      /* storage unavailable: keep in-memory choice */
    }
  }

  private readStored(): ThemeMode | null {
    try {
      const v = localStorage.getItem(STORAGE_KEY);
      return v === 'dark' || v === 'light' ? v : null;
    } catch {
      return null;
    }
  }
}
