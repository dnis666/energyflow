import { AsyncState, ChartPanel, CompetenceRange, DataTable, Drawer, EmptyState, ErrorState, Icon, KpiTile, PageHeader, ReadyTemplate, Skeleton, StatusBadge } from './ui';
import { FORMAT_PIPES } from './pipes/format.pipes';

/** Common standalone imports for feature pages. */
export const SHARED = [
  AsyncState,
  ReadyTemplate,
  ChartPanel,
  CompetenceRange,
  DataTable,
  Drawer,
  EmptyState,
  ErrorState,
  Icon,
  KpiTile,
  PageHeader,
  Skeleton,
  StatusBadge,
  ...FORMAT_PIPES,
] as const;
