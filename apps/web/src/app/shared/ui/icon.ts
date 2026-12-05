import { ChangeDetectionStrategy, Component, ElementRef, Renderer2, effect, inject, input } from '@angular/core';
import {
  Activity,
  ArrowDown,
  ArrowDownLeft,
  ArrowUp,
  ArrowUpDown,
  ArrowUpRight,
  Ban,
  Building2,
  Calendar,
  CalendarClock,
  ChartColumn,
  ChartLine,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CircleAlert,
  CircleCheck,
  Clock,
  Copy,
  Database,
  Download,
  ExternalLink,
  FileChartColumn,
  FileClock,
  FileSignature,
  FileText,
  Funnel,
  Gauge,
  Headset,
  History,
  IconNode,
  Inbox,
  Info,
  Landmark,
  LayoutDashboard,
  Link2,
  ListChecks,
  Lock,
  LogOut,
  Menu,
  MessageSquareText,
  MessagesSquare,
  Minus,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Receipt,
  RefreshCw,
  Scale,
  Search,
  Send,
  ShieldCheck,
  SquareKanban,
  Sun,
  TrendingUp,
  TriangleAlert,
  Unplug,
  User,
  UserCog,
  Users,
  Wallet,
  X,
  Zap,
} from 'lucide';

const ICONS: Record<string, IconNode> = {
  monitoring: LayoutDashboard,
  bolt: Zap,
  contract: FileSignature,
  electric_meter: Gauge,
  account_balance: Landmark,
  receipt_long: Receipt,
  call_received: ArrowDownLeft,
  call_made: ArrowUpRight,
  waterfall_chart: ChartColumn,
  rule: ListChecks,
  groups: Users,
  view_kanban: SquareKanban,
  trending_up: TrendingUp,
  support_agent: Headset,
  forum: MessagesSquare,
  summarize: FileChartColumn,
  policy: ShieldCheck,
  manage_accounts: UserCog,
  domain: Building2,
  'chevron-left': ChevronLeft,
  'chevron-right': ChevronRight,
  'chevron-down': ChevronDown,
  'chevron-up': ChevronUp,
  menu: Menu,
  'panel-close': PanelLeftClose,
  'panel-open': PanelLeftOpen,
  sun: Sun,
  moon: Moon,
  logout: LogOut,
  user: User,
  search: Search,
  close: X,
  refresh: RefreshCw,
  warning: TriangleAlert,
  error: CircleAlert,
  info: Info,
  success: CircleCheck,
  empty: Inbox,
  'arrow-up': ArrowUp,
  'arrow-down': ArrowDown,
  sort: ArrowUpDown,
  filter: Funnel,
  plus: Plus,
  send: Send,
  message: MessageSquareText,
  calendar: Calendar,
  download: Download,
  external: ExternalLink,
  clock: Clock,
  copy: Copy,
  database: Database,
  ban: Ban,
  history: History,
  minus: Minus,
  unplug: Unplug,
  line: ChartLine,
  activity: Activity,
  wallet: Wallet,
  scale: Scale,
  link: Link2,
  'calendar-clock': CalendarClock,
  lock: Lock,
  'file-clock': FileClock,
  file: FileText,
};

const SVG_NS = 'http://www.w3.org/2000/svg';

@Component({
  selector: 'ef-icon',
  template: '',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'aria-hidden': 'true', class: 'ef-icon', '[style.--ef-icon-size.px]': 'size()' },
  styles: `
    :host {
      display: inline-flex;
      width: var(--ef-icon-size, 16px);
      height: var(--ef-icon-size, 16px);
      flex: none;
      line-height: 0;
    }
    :host ::ng-deep svg {
      width: 100%;
      height: 100%;
    }
  `,
})
export class Icon {
  readonly name = input.required<string>();
  readonly size = input(16);
  readonly strokeWidth = input(1.75);

  private readonly host = inject(ElementRef<HTMLElement>);
  private readonly r = inject(Renderer2);

  constructor() {
    effect(() => {
      const el = this.host.nativeElement as HTMLElement;
      el.replaceChildren();
      const node = ICONS[this.name()];
      if (!node) return;
      const svg = this.r.createElement('svg', 'svg') as SVGElement;
      const attrs: Record<string, string> = {
        xmlns: SVG_NS,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        'stroke-width': String(this.strokeWidth()),
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        focusable: 'false',
      };
      for (const [k, v] of Object.entries(attrs)) this.r.setAttribute(svg, k, v);
      for (const [tag, a] of node) {
        const child = this.r.createElement(tag, 'svg') as SVGElement;
        for (const [k, v] of Object.entries(a)) this.r.setAttribute(child, k, String(v));
        this.r.appendChild(svg, child);
      }
      this.r.appendChild(el, svg);
    });
  }
}
