import type { getDashboardData, getSqlReportPreview } from '../../server/src/services/analytics';
export type Dashboard = ReturnType<typeof getDashboardData>;
export type Preview = ReturnType<typeof getSqlReportPreview>;
export type Period = Dashboard['period'];
export type Sale = Dashboard['sales_ledger'][number];
export type Product = { id: number; name: string; listings: { marketplace_code: string; external_sku: string }[] };
export type EventRow = { id: number; event_type: string; created_at: string; payload_json: string };
export type Metric = 'revenue_kop' | 'net_profit_kop' | 'total_expenses_kop' | 'stock' | 'cogs_kop';
export const titles: Record<Metric, string> = { revenue_kop: 'Выручка', net_profit_kop: 'Чистая прибыль',
  total_expenses_kop: 'Расходы маркетплейсов', stock: 'Деньги в остатках', cogs_kop: 'Себестоимость (FIFO)' };
export const balanced = (d: Dashboard) => d.reconciliation.balanced && d.reconciliation.revenue_reconciliation_ok;

export async function api<T>(endpoint: string, body?: object): Promise<T> {
  const res = await fetch('/api/' + endpoint, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  const json = await res.json();
  if (!res.ok) throw new Error(json.error?.message || 'Ошибка запроса');
  return json;
}
