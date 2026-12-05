import { Routes } from '@angular/router';
import { accessGuard } from '../../core/auth/access.guard';

export const ADMIN_ROUTES: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'auditoria' },
  {
    path: 'auditoria',
    title: 'Auditoria de dados pessoais · EnergyFlow',
    data: { access: 'audit' },
    canActivate: [accessGuard],
    loadComponent: () => import('./audit-log').then((m) => m.AuditLogPage),
  },
  {
    path: 'usuarios',
    title: 'Usuários · EnergyFlow',
    data: { access: 'adminRead' },
    canActivate: [accessGuard],
    loadComponent: () => import('./users').then((m) => m.UsersPage),
  },
  {
    path: 'organizacao',
    title: 'Organização · EnergyFlow',
    data: { access: 'adminRead' },
    canActivate: [accessGuard],
    loadComponent: () => import('./organization').then((m) => m.OrganizationPage),
  },
];
