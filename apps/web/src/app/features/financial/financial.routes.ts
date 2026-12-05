import { Routes } from '@angular/router';

export const FINANCIAL_ROUTES: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'dashboard' },
  {
    path: 'dashboard',
    title: 'Dashboard financeiro · EnergyFlow',
    loadComponent: () => import('./financial-dashboard').then((m) => m.FinancialDashboardPage),
  },
  { path: 'faturas', title: 'Faturamento · EnergyFlow', loadComponent: () => import('./invoices-list').then((m) => m.InvoicesList) },
  { path: 'faturas/:id', title: 'Fatura · EnergyFlow', loadComponent: () => import('./invoice-detail').then((m) => m.InvoiceDetailPage) },
  { path: 'contas-a-receber', title: 'Contas a receber · EnergyFlow', loadComponent: () => import('./receivables').then((m) => m.ReceivablesPage) },
  { path: 'contas-a-pagar', title: 'Contas a pagar · EnergyFlow', loadComponent: () => import('./payables').then((m) => m.PayablesPage) },
  { path: 'fluxo-de-caixa', title: 'Fluxo de caixa · EnergyFlow', loadComponent: () => import('./cash-flow').then((m) => m.CashFlowPage) },
  { path: 'conciliacao', title: 'Conciliação · EnergyFlow', loadComponent: () => import('./reconciliation').then((m) => m.ReconciliationPage) },
];
