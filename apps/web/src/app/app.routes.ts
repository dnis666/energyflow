import { Routes } from '@angular/router';
import { accessGuard } from './core/auth/access.guard';
import { Shell } from './layout/shell';

export const routes: Routes = [
  {
    path: '',
    component: Shell,
    children: [
      { path: '', pathMatch: 'full', loadComponent: () => import('./layout/home-redirect').then((m) => m.HomeRedirect) },
      {
        path: 'executivo',
        title: 'Executivo · EnergyFlow',
        data: { access: 'executive' },
        canActivate: [accessGuard],
        loadComponent: () => import('./features/executive/executive-dashboard').then((m) => m.ExecutiveDashboard),
      },
      {
        path: 'energia',
        data: { access: 'energy' },
        canActivate: [accessGuard],
        loadChildren: () => import('./features/energy/energy.routes').then((m) => m.ENERGY_ROUTES),
      },
      {
        path: 'financeiro',
        data: { access: 'financial' },
        canActivate: [accessGuard],
        loadChildren: () => import('./features/financial/financial.routes').then((m) => m.FINANCIAL_ROUTES),
      },
      {
        path: 'comercial',
        loadChildren: () => import('./features/commercial/commercial.routes').then((m) => m.COMMERCIAL_ROUTES),
      },
      {
        path: 'inteligencia',
        loadChildren: () => import('./features/intelligence/intelligence.routes').then((m) => m.INTELLIGENCE_ROUTES),
      },
      {
        path: 'admin',
        loadChildren: () => import('./features/admin/admin.routes').then((m) => m.ADMIN_ROUTES),
      },
      {
        path: 'acesso-negado',
        title: 'Acesso negado · EnergyFlow',
        loadComponent: () => import('./layout/status-pages').then((m) => m.AccessDenied),
      },
      {
        path: '**',
        title: 'Página não encontrada · EnergyFlow',
        loadComponent: () => import('./layout/status-pages').then((m) => m.NotFound),
      },
    ],
  },
];
