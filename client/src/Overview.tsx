import { ArrowUpRight, Boxes, ChartNoAxesCombined, Layers, ReceiptText, Wallet, Lightbulb } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis, PieChart, Pie } from 'recharts';
import { titles, type Dashboard, type Metric, type Period } from './api';
import { formatPct as pct, formatRub as rub, formatDateRu, count } from './utils/format';

export function Metrics({ d, open }: { d: Dashboard; open: (m: Metric) => void }) {
  const { kpis: k, inventory: inv } = d;
  const top = k.top_expense;
  const lots = d.sales_ledger.reduce((a,s) => a+s.fifo_lot_count,0);
  const cards = [
    ['revenue_kop',Wallet,'blue',`${count(k.sales_count,['продажа','продажи','продаж'])} · ${k.units_sold} шт.`, `Ср. чек ${rub(k.avg_sale_revenue_kop)}`],
    ['net_profit_kop',ChartNoAxesCombined,k.net_profit_kop < 0 ? 'red' : 'green',`Маржа ${pct(k.margin_pct)}`,`Валовая прибыль: ${rub(k.gross_profit_kop)}`],
    ['total_expenses_kop',ReceiptText,'amber',`${pct(k.expense_ratio_pct)} от выручки`,top ? `Макс. статья: ${top.label_ru} (${rub(top.amount_kop)} · ${pct(top.share_pct,1)})` : 'Нет расходов'],
    ['stock',Boxes,'violet','Общий склад',`${inv.total_qty} шт. на ${formatDateRu(inv.as_of_date)}`],
    ['cogs_kop',Layers,'slate',`${pct(k.cogs_ratio_pct)} от выручки`,count(lots,['списание партий','списания партий','списаний партий'])],
  ] as const;
  return <section className="metrics">{cards.map(([key,Icon,tone,badge,sub]) =>
    <button key={key} className={`panel metric ${tone}`} onClick={() => open(key)}>
      <span className="flex items-center gap-2"><span className="tile"><Icon size={17}/></span>{titles[key]}</span>
      <strong>{rub(key === 'stock' ? inv.total_value_kop : k[key])}</strong>
      <span className="badge">{badge}</span>
      <small>{sub}{key==='stock' && d.period.marketplace !== 'all' && <span className="block">Не зависит от фильтра МП</span>}</small>
      <span className="hint" aria-hidden="true"><ArrowUpRight size={16}/></span>
    </button>)}</section>;
}

const series = [['revenue_kop','Выручка','#426be2'],['cogs_kop','FIFO','#94a3b8'],
  ['total_expenses_kop','Расходы','#f5a524'],['net_profit_kop','Чистая прибыль','#059669']] as const;

function Products({ d }: { d: Dashboard }) {
  const rows = d.by_product;
  const active = rows.filter(p => p.sales_count);
  const profit = active.sort((a,b) => b.net_profit_kop-a.net_profit_kop)[0];
  const margin = active.filter(p => p.margin_pct !== null).sort((a,b) => b.margin_pct! - a.margin_pct!)[0];
  return <article className="panel insight products">
    <h2>Прибыльность по товарам</h2>
    <div className="legend">{series.map(([key,label,color]) => <span key={key}><i style={{ background:color }}/>{label}</span>)}</div>
    <div className="graph">{profit ? <ResponsiveContainer width="100%" height="100%">
      <BarChart data={rows} barGap={5} margin={{top:5,right:5,bottom:0,left:0}}>
        <CartesianGrid vertical={false} strokeDasharray="3 4" stroke="#e2e8f0"/>
        <XAxis dataKey="product_name" axisLine={false} tickLine={false} tickMargin={7}/>
        <YAxis width={55} axisLine={false} tickLine={false} tickFormatter={v=>rub(v)} tickCount={4}/>
        <Tooltip cursor={{fill:'#f8fafc'}} formatter={v=>rub(Number(v))}/>
        {series.map(([key,label,color]) => <Bar key={key} dataKey={key} name={label} fill={color} radius={[4,4,0,0]} maxBarSize={32} isAnimationActive={false}/>)}
      </BarChart>
    </ResponsiveContainer> : <div className="empty">Нет продаж за период</div>}</div>
    <div className="scroll"><table className="compact"><thead><tr>{['Товар','Продано','Выручка','FIFO','Расходы','Прибыль','Маржа','Остаток'].map(h=><th key={h}>{h}</th>)}</tr></thead>
      <tbody>{rows.map(p=><tr key={p.product_id}><td><b>{p.product_name}</b><small>{p.internal_sku}</small></td><td>{p.units_sold}</td><td>{rub(p.revenue_kop)}</td><td>{rub(p.cogs_kop)}</td><td>{rub(p.total_expenses_kop)}</td><td className={p.net_profit_kop<0?'loss':'gain'}>{rub(p.net_profit_kop)}</td><td>{pct(p.margin_pct)}</td><td>{p.remaining_qty} шт.<small>{rub(p.remaining_value_kop)}</small></td></tr>)}</tbody></table></div>
    <div className="callout"><Lightbulb size={16}/><span>{profit ? `Лидер по прибыли: ${profit.product_name} (${rub(profit.net_profit_kop)})` : 'Остатки рассчитаны на конец периода'}{margin && ` · Лидер по марже: ${margin.product_name} (${pct(margin.margin_pct)})`}</span></div>
  </article>;
}

function Channels({ d, choose }: { d: Dashboard; choose: (m: Period['marketplace'])=>void }) {
  const list = d.by_marketplace;
  const max = Math.max(1,...list.map(m=>m.revenue_kop));
  const cost = [...list].sort((a,b)=>b.total_expenses_kop-a.total_expenses_kop)[0];
  const share = [...list].sort((a,b)=>(b.expense_ratio_pct??0)-(a.expense_ratio_pct??0))[0];
  return <article className="panel insight channels"><h2>Сравнение маркетплейсов</h2>
    <div className="channelGrid">{list.map(m=>{
      const code = m.marketplace_code === 'WB' ? 'WB' : 'Ozon';
      return <button key={code} aria-pressed={d.period.marketplace===code} className={`channel ${code}`} onClick={()=>choose(d.period.marketplace===code?'all':code)}>
        <b className="flex justify-between items-center">{code}<ArrowUpRight size={15}/></b>
        <small>Выручка</small><strong>{rub(m.revenue_kop)}</strong>
        <div className="track"><div style={{width:`${100*m.revenue_kop/max}%`}}/></div>
        <div className="pair">FIFO <b>{rub(m.cogs_kop)}</b></div><div className="pair">Расходы <b>{rub(m.total_expenses_kop)}</b></div>
        <small className="border-t border-slate-200 pt-2">Чистая прибыль</small><strong className={m.net_profit_kop<0?'loss':'gain'}>{rub(m.net_profit_kop)}</strong>
        <div className="pair">Маржа <b>{pct(m.margin_pct)}</b></div>
        <small>Доля расходов в выручке</small><b>{pct(m.expense_ratio_pct)}</b>
      </button>;
    })}</div>
    <div className="callout">{d.period.marketplace !== 'all' ? <button onClick={()=>choose('all')}>Показать обе площадки →</button> : cost && share && d.kpis.total_expenses_kop ? `Больше расходов: ${cost.marketplace_code} (${rub(cost.total_expenses_kop)}). Выше доля в выручке: ${share.marketplace_code} (${pct(share.expense_ratio_pct)}).` : 'Нет расходов за период'}</div>
  </article>;
}

function Expenses({ d }: { d: Dashboard }) {
  const colors = { commission:'#f59e0b', logistics:'#5b80ed', ads:'#8b5cf6', other:'#94a3b8' };
  const rows = d.expenses_breakdown.map(e=>({...e,fill:colors[e.category]}));
  const revenue = d.kpis.revenue_kop;
  return <article className="panel insight"><h2>Структура расходов МП</h2>
    <div className="donut"><PieChart width={168} height={168}><Pie data={d.kpis.total_expenses_kop ? rows : [{amount_kop:1,fill:'#e2e8f0'}]} dataKey="amount_kop" nameKey="label_ru" innerRadius={61} outerRadius={80} startAngle={90} endAngle={-270} paddingAngle={2} isAnimationActive={false}/></PieChart>
      <div className="center"><small>Всего</small><strong>{rub(d.kpis.total_expenses_kop)}</strong></div></div>
    <div className="expenses"><small className="expense"><span>Статья</span><span>Сумма</span><span>Доля</span><span>От выр.</span></small>
      {rows.map(e=><div key={e.category} className="expense"><span><i style={{background:e.fill}}/>{e.label_ru}</span><b>{rub(e.amount_kop)}</b><span>{pct(e.share_pct,1)}</span><span>{pct(revenue?100*e.amount_kop/revenue:null,1)}</span></div>)}</div>
    <div className="callout amber">{d.kpis.top_expense ? `Крупнейшая статья: ${d.kpis.top_expense.label_ru}` : 'Расходов нет'}</div>
  </article>;
}

export function Insights({d,choose}:{ d: Dashboard; choose: (m:Period['marketplace'])=>void }) {
  return <section className="insights"><Products d={d}/><Channels d={d} choose={choose}/><Expenses d={d}/></section>;
}
