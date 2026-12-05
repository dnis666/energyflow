import { AccessKey } from '../auth/roles';

export interface NavItem {
  label: string;
  path: string;
  icon: string;
  access: AccessKey;
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

export const NAVIGATION: NavGroup[] = [
  {
    label: 'Visão geral',
    items: [{ label: 'Executivo', path: '/executivo', icon: 'monitoring', access: 'executive' }],
  },
  {
    label: 'Energia',
    items: [
      { label: 'Dashboard de energia', path: '/energia/dashboard', icon: 'bolt', access: 'energy' },
      { label: 'Contratos', path: '/energia/contratos', icon: 'contract', access: 'energy' },
      { label: 'Consumo', path: '/energia/consumo', icon: 'electric_meter', access: 'energy' },
    ],
  },
  {
    label: 'Financeiro',
    items: [
      { label: 'Dashboard financeiro', path: '/financeiro/dashboard', icon: 'account_balance', access: 'financial' },
      { label: 'Faturamento', path: '/financeiro/faturas', icon: 'receipt_long', access: 'financial' },
      { label: 'Contas a receber', path: '/financeiro/contas-a-receber', icon: 'call_received', access: 'financial' },
      { label: 'Contas a pagar', path: '/financeiro/contas-a-pagar', icon: 'call_made', access: 'financial' },
      { label: 'Fluxo de caixa', path: '/financeiro/fluxo-de-caixa', icon: 'waterfall_chart', access: 'financial' },
      { label: 'Conciliação', path: '/financeiro/conciliacao', icon: 'rule', access: 'financial' },
    ],
  },
  {
    label: 'Comercial',
    items: [
      { label: 'CRM', path: '/comercial/crm', icon: 'groups', access: 'crm' },
      { label: 'Pipeline', path: '/comercial/pipeline', icon: 'view_kanban', access: 'pipeline' },
      { label: 'Growth', path: '/comercial/growth', icon: 'trending_up', access: 'growth' },
      { label: 'Customer Experience', path: '/comercial/customer-experience', icon: 'support_agent', access: 'customerExperience' },
    ],
  },
  {
    label: 'Inteligência',
    items: [
      { label: 'Assistente IA', path: '/inteligencia/assistente', icon: 'forum', access: 'assistant' },
      { label: 'Relatórios', path: '/inteligencia/relatorios', icon: 'summarize', access: 'reports' },
    ],
  },
  {
    label: 'Administração',
    items: [
      { label: 'Auditoria', path: '/admin/auditoria', icon: 'policy', access: 'audit' },
      { label: 'Usuários', path: '/admin/usuarios', icon: 'manage_accounts', access: 'adminRead' },
      { label: 'Organização', path: '/admin/organizacao', icon: 'domain', access: 'adminRead' },
    ],
  },
];
