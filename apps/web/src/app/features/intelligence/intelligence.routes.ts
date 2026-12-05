import { Routes } from '@angular/router';
import { accessGuard } from '../../core/auth/access.guard';

export const INTELLIGENCE_ROUTES: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'assistente' },
  {
    path: 'assistente',
    title: 'Assistente de IA · EnergyFlow',
    data: { access: 'assistant' },
    canActivate: [accessGuard],
    loadComponent: () => import('./assistant').then((m) => m.AssistantPage),
  },
  {
    path: 'relatorios',
    title: 'Relatórios de IA · EnergyFlow',
    data: { access: 'reports' },
    canActivate: [accessGuard],
    loadComponent: () => import('./reports').then((m) => m.AiReportsPage),
  },
];
