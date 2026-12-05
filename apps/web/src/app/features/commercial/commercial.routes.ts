import { Routes } from '@angular/router';
import { accessGuard } from '../../core/auth/access.guard';

export const COMMERCIAL_ROUTES: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'crm' },
  {
    path: 'crm',
    title: 'CRM · EnergyFlow',
    data: { access: 'crm' },
    canActivate: [accessGuard],
    loadComponent: () => import('./crm').then((m) => m.CrmPage),
  },
  {
    path: 'crm/clientes/:id',
    title: 'Cliente 360 · EnergyFlow',
    data: { access: 'crm' },
    canActivate: [accessGuard],
    loadComponent: () => import('./customer-360').then((m) => m.Customer360Page),
  },
  {
    path: 'pipeline',
    title: 'Pipeline de vendas · EnergyFlow',
    data: { access: 'pipeline' },
    canActivate: [accessGuard],
    loadComponent: () => import('./pipeline').then((m) => m.PipelinePage),
  },
  {
    path: 'growth',
    title: 'Growth · EnergyFlow',
    data: { access: 'growth' },
    canActivate: [accessGuard],
    loadComponent: () => import('./growth').then((m) => m.GrowthPage),
  },
  {
    path: 'customer-experience',
    title: 'Customer Experience · EnergyFlow',
    data: { access: 'customerExperience' },
    canActivate: [accessGuard],
    loadComponent: () => import('./customer-experience').then((m) => m.CustomerExperiencePage),
  },
];
