import { Routes } from '@angular/router';

export const ENERGY_ROUTES: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'dashboard' },
  {
    path: 'dashboard',
    title: 'Dashboard de energia · EnergyFlow',
    loadComponent: () => import('./energy-dashboard').then((m) => m.EnergyDashboardPage),
  },
  {
    path: 'contratos',
    title: 'Contratos de energia · EnergyFlow',
    loadComponent: () => import('./contracts-list').then((m) => m.ContractsList),
  },
  {
    path: 'contratos/:id',
    title: 'Contrato · EnergyFlow',
    loadComponent: () => import('./contract-detail').then((m) => m.ContractDetail),
  },
  {
    path: 'consumo',
    title: 'Consumo de energia · EnergyFlow',
    loadComponent: () => import('./consumption').then((m) => m.ConsumptionPage),
  },
];
