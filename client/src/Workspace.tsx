import { useState } from 'react';
import { Activity, Boxes, ChevronRight, Copy, Database, ListOrdered } from 'lucide-react';
import { balanced, type Dashboard, type EventRow, type Preview, type Sale } from './api';
import { formatRub as rub, formatDateRu as date, formatPct as pct } from './utils/format';

export const expenses = (s: Sale) => `Комиссия ${rub(s.commission_kop)} · Логистика ${rub(s.logistics_kop)} · Реклама ${rub(s.ads_kop)}${s.other_expenses_kop ? ` · Прочие ${rub(s.other_expenses_kop)}` : ''}`;

function Sales({d,open}:{d:Dashboard;open:(s:Sale)=>void}) {
  const k = d.kpis;
  return <div className="scroll"><table className="ledger"><thead><tr>
    {['Дата','Площадка','Товар','Кол-во','Цена','Выручка','FIFO-списание','Расходы','Прибыль','Маржа',''].map(h=><th key={h}>{h}</th>)}
  </tr></thead><tbody>{d.sales_ledger.map(s=><tr key={s.sale_id} onClick={()=>open(s)}>
    <td><button>{date(s.sold_at)}</button></td><td><span className={`badge ${s.marketplace_code}`}>{s.marketplace_code}</span></td>
    <td><b>{s.product_name}</b><small>{s.external_sku ?? s.internal_sku}</small></td><td>{s.qty}</td><td>{rub(s.unit_price_kop)}</td><td>{rub(s.revenue_kop)}</td>
    <td><div className="lots">{s.fifo_allocations.map(l=><span key={l.batch_id}>{l.qty_allocated}×{rub(l.unit_cost_kop)}</span>)}</div></td>
    <td title={expenses(s)}><span className="underline decoration-dotted underline-offset-4">{rub(s.total_expenses_kop)}</span></td>
    <td className={s.net_profit_kop<0?'loss':'gain'}>{rub(s.net_profit_kop)}</td><td>{pct(s.margin_pct)}</td><td><ChevronRight size={15}/></td>
  </tr>)}</tbody><tfoot><tr><td colSpan={3}>Итого</td><td>{k.units_sold}</td><td/><td>{rub(k.revenue_kop)}</td><td>{rub(k.cogs_kop)}</td><td>{rub(k.total_expenses_kop)}</td><td className={k.net_profit_kop<0?'loss':'gain'}>{rub(k.net_profit_kop)}</td><td>{pct(k.margin_pct)}</td><td/></tr></tfoot></table>
  {!k.sales_count && <p className="empty">За выбранный период продаж нет</p>}</div>;
}

function Batches({d,later}:{d:Dashboard;later:number}) {
  const inv = d.inventory;
  return <><p className="p-4 text-slate-600">Общий склад на {date(inv.as_of_date)}. {later>0 && `Более поздние партии (${later}) не включены.`}</p>
    <div className="scroll"><table className="batches"><thead><tr>{['Партия','Дата','Товар','Закуплено','Списано','Остаток','Прогресс списания','Цена','Закупка','В остатке','Комментарий'].map(h=><th key={h}>{h}</th>)}</tr></thead>
    <tbody>{inv.batches.map(b=><tr key={b.batch_id}><td>#{b.batch_id}</td><td>{date(b.received_at)}</td><td>{b.product_name}</td><td>{b.qty_received}</td><td>{b.qty_consumed}</td><td>{b.qty_remaining}</td>
      <td><span className={`badge ${!b.qty_remaining?'slate':b.qty_consumed?'amber':'green'}`}>{!b.qty_remaining?'Списана полностью':b.qty_consumed?'Частично списана':'На складе'}</span>
      <div className="track mt-1"><div style={{width:`${100*b.qty_consumed/b.qty_received}%`}}/></div></td>
      <td>{rub(b.unit_cost_kop)}</td><td>{rub(b.unit_cost_kop*b.qty_received)}</td><td><b>{rub(b.remaining_value_kop)}</b></td><td className="note">{b.note||'—'}</td></tr>)}</tbody>
    <tfoot><tr><td colSpan={3}>Итого</td><td>{inv.batches.reduce((a,b)=>a+b.qty_received,0)}</td><td>{inv.batches.reduce((a,b)=>a+b.qty_consumed,0)}</td><td>{inv.total_qty}</td><td colSpan={2}/><td>{rub(inv.batches.reduce((a,b)=>a+b.unit_cost_kop*b.qty_received,0))}</td><td>{rub(inv.total_value_kop)}</td><td/></tr></tfoot></table></div></>;
}

function Sql({d,sql}:{d:Dashboard;sql:Preview}) {
  const [inventory,setInventory] = useState(false);
  const [copy,setCopy] = useState('Копировать');
  const r=d.reconciliation, k=d.kpis;
  const text=inventory?sql.inventory_as_of_sql:sql.management_report_sql;
  const rows=inventory?sql.inventory_rows:sql.management_rows;
  const params=inventory?{as_of_date:d.period.to}:sql.params;
  const status=(ok:boolean)=><span className={`badge ${ok?'green':'red'}`}>{ok?'СХОДИТСЯ':'ОШИБКА'}</span>;
  async function copySql() {
    try { await navigator.clipboard.writeText(text); setCopy('Скопировано'); }
    catch { setCopy('Выделите код вручную'); }
    setTimeout(()=>setCopy('Копировать'),1600);
  }
  return <div className="p-5 space-y-4"><h2>Контроль сходимости (Инварианты учёта)</h2>
    <div className="equation"><b>Общий склад</b> · Остаток на начало ({rub(r.opening_inventory_kop)}) + Закупки за период ({rub(r.period_purchases_kop)}) = COGS ({rub(r.period_cogs_kop)}) + Остаток на конец ({rub(r.ending_inventory_kop)}) · Расхождение: {rub(r.difference_kop)} {status(r.balanced)}</div>
    <div className="equation">Выручка ({rub(k.revenue_kop)}) = COGS ({rub(k.cogs_kop)}) + Расходы ({rub(k.total_expenses_kop)}) + Прибыль ({rub(k.net_profit_kop)}) {status(r.revenue_reconciliation_ok)}</div>
    <div className="flex gap-2 flex-wrap"><button className="btn" aria-pressed={!inventory} onClick={()=>setInventory(false)}>management_report.sql</button><button className="btn" aria-pressed={inventory} onClick={()=>setInventory(true)}>inventory_as_of.sql</button><button className="btn ml-auto" onClick={copySql}><Copy size={15}/>{copy}</button></div>
    <code className="flex gap-4 flex-wrap">{Object.entries(params).map(([name,value])=><span key={name}>:{name} = {value??'NULL'}</span>)}</code>
    <pre>{text}</pre><h3>Результат SQLite · {rows.length}</h3>
    {rows.length ? <div className="scroll"><table><thead><tr>{Object.keys(rows[0]!).map(key=><th key={key}>{key}</th>)}</tr></thead><tbody>{rows.map((row,i)=><tr key={i}>{Object.entries(row).map(([key,value])=><td key={key}>{String(value??'NULL')}</td>)}</tr>)}</tbody></table></div> : <p>Запрос не вернул строк</p>}
  </div>;
}

export function Workspace({d,full,events,sql,open,tab,select}:{d:Dashboard;full:Dashboard;events:EventRow[];sql:Preview;open:(s:Sale)=>void;tab:number;select:(n:number)=>void}) {
  const tabs = [['Продажи и расчёт FIFO',ListOrdered,d.sales_ledger.length],['Поступления и остатки по партиям',Boxes,d.inventory.batches.length],['SQL-отчёт и сверка',Database,balanced(d)?'OK':'!'],['Журнал событий Outbox',Activity,events.length]] as const;
  return <section className="panel workspace" id="workspace"><nav>{tabs.map(([name,Icon,num],i)=><button key={name} aria-pressed={tab===i} onClick={()=>select(i)}><Icon size={16}/>{name}<span className={`badge ${i===2?(balanced(d)?'green':'red'):'slate'}`}>{num}</span></button>)}</nav>
    {tab===0 && <Sales d={d} open={open}/>}
    {tab===1 && <Batches d={d} later={full.inventory.batches.length-d.inventory.batches.length}/>}
    {tab===2 && <Sql d={d} sql={sql}/>}
    {tab===3 && <div className="p-5"><h3>domain_events · последние 30 записей</h3>{events.map(e=><div className="event" key={e.id}><time>{e.created_at} UTC</time><b>{e.event_type}</b><code>{e.payload_json}</code></div>)}</div>}
  </section>;
}
