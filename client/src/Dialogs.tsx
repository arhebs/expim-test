import { useEffect, useRef, useState, type ReactNode, type FormEvent } from 'react';
import { X } from 'lucide-react';
import { api, titles, type Dashboard, type Metric, type Product, type Sale } from './api';
import { formatRub as rub, formatDateRu as date, formatPct, parseRub } from './utils/format';
import { expenses } from './Workspace';

export type Action = 'receipt'|'sale'|'reset';
export type Saved = (message:string, day?:string, channel?:string)=>void;

function Dialog({close,title,drawer,children}:{close:()=>void;title:string;drawer?:boolean;children:ReactNode}) {
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const el=ref.current!; el.showModal();return ()=>el.close();},[]);
  function dismiss(){
    if(!drawer || matchMedia('(prefers-reduced-motion: reduce)').matches) return close();
    const animation=ref.current?.animate([{transform:'translateX(0)'},{transform:'translateX(100%)'}],{duration:160,easing:'ease-in',fill:'forwards'});
    if(animation) animation.onfinish=close;
  }
  return <dialog aria-label={title} ref={ref} className={drawer?'drawer':''} onCancel={e=>{e.preventDefault();dismiss();}} onClick={e=>{if(e.target===ref.current)dismiss();}}>
    <div className="dialogBody"><div className="flex justify-between items-center mb-5"><h2>{title}</h2><button aria-label="Закрыть" onClick={dismiss}><X size={20}/></button></div>{children}</div>
  </dialog>;
}

function Trace({s}:{s:Sale}) {
  return <div className="scroll"><table><thead><tr><th>Партия</th><th>Поступление</th><th>Списано</th><th>Закупка</th><th>COGS</th></tr></thead>
    <tbody>{s.fifo_allocations.map(l=><tr key={l.batch_id}><td>#{l.batch_id}</td><td>{date(l.received_at)}</td><td>{l.qty_allocated} шт.</td><td>{rub(l.unit_cost_kop)}</td><td>{rub(l.allocated_cost_kop)}</td></tr>)}</tbody></table></div>;
}

function SaleDetail({s}:{s:Sale}) {
  return <div className="space-y-4"><h3>{date(s.sold_at)} · {s.product_name} · {s.marketplace_code}</h3>
    <p>Внешний артикул: {s.external_sku??'—'}</p>{s.note && <p className="note">Комментарий: {s.note}</p>}
    <div className="equation">Выручка: {s.qty} × {rub(s.unit_price_kop)} = <b>{rub(s.revenue_kop)}</b></div>
    <h3>Списание по FIFO</h3><Trace s={s}/>
    <div className="equation">Выручка ({rub(s.revenue_kop)}) − FIFO ({rub(s.cogs_kop)}) = Валовая прибыль ({rub(s.gross_profit_kop)})</div>
    <div className="equation">Валовая прибыль ({rub(s.gross_profit_kop)}) − Комиссия ({rub(s.commission_kop)}) − Логистика ({rub(s.logistics_kop)}) − Реклама ({rub(s.ads_kop)}) {s.other_expenses_kop!==0&&`− Прочие (${rub(s.other_expenses_kop)}) `}= <b>Чистая прибыль ({rub(s.net_profit_kop)})</b></div>
    <h3>Маржа: {formatPct(s.margin_pct)}</h3></div>;
}

export function Drawer({d,detail,close,open}:{d:Dashboard;detail:Sale|Metric;close:()=>void;open:(s:Sale)=>void}) {
  if (typeof detail!=='string') return <Dialog drawer title={`Продажа #${detail.sale_id}`} close={close}><SaleDetail s={detail}/></Dialog>;
  const k=d.kpis;
  const formulas={stock:'Σ (Остаток партии × Цена закупки)',revenue_kop:'Σ (Количество × Цена продажи)',
    net_profit_kop:`Выручка ${rub(k.revenue_kop)} − FIFO ${rub(k.cogs_kop)} − Расходы ${rub(k.total_expenses_kop)}`,
    total_expenses_kop:`Комиссия ${rub(k.commission_kop)} + Логистика ${rub(k.logistics_kop)} + Реклама ${rub(k.ads_kop)} + Прочие ${rub(k.other_expenses_kop)}`,
    cogs_kop:'Σ (Списано из партии × Цена закупки)'};
  return <Dialog drawer title={titles[detail]} close={close}>
    <div className="equation mb-5">{formulas[detail]} = <b>{rub(detail==='stock'?d.inventory.total_value_kop:k[detail])}</b></div>
    {detail==='stock'? <><h3>Общий склад на {date(d.period.to)}</h3><div className="scroll"><table><thead><tr><th>Партия</th><th>Поступление</th><th>Товар</th><th>Остаток × Цена</th><th>Сумма</th></tr></thead><tbody>
      {d.inventory.batches.map(b=><tr key={b.batch_id}><td>#{b.batch_id}</td><td>{date(b.received_at)}</td><td>{b.product_name}</td><td>{b.qty_remaining} × {rub(b.unit_cost_kop)}</td><td>{rub(b.remaining_value_kop)}</td></tr>)}
    </tbody></table></div></>: <><h3>Операции · {d.sales_ledger.length}</h3>
      {d.sales_ledger.map(s=><div key={s.sale_id} className="py-4 border-b border-slate-200"><button className="flex justify-between gap-2 w-full text-left" onClick={()=>open(s)}><span>#{s.sale_id} · {date(s.sold_at)} · {s.product_name} · {s.marketplace_code}</span><b>{rub(s[detail])} →</b></button>
        {detail==='cogs_kop'?<Trace s={s}/>: <small>{detail==='total_expenses_kop'?expenses(s):detail==='net_profit_kop'?`${rub(s.revenue_kop)} − ${rub(s.cogs_kop)} − ${rub(s.total_expenses_kop)}`:`${s.qty} × ${rub(s.unit_price_kop)}`}</small>}</div>)}
    </>}
  </Dialog>;
}

export function Editor({action,full,products,close,saved}:{action:Action;full:Dashboard;products:Product[];close:()=>void;saved:Saved}) {
  const sale=action==='sale', reset=action==='reset';
  const [product,setProduct]=useState(products[0]!.id);
  const [channel,setChannel]=useState('Ozon');
  const [day,setDay]=useState('2026-12-08');
  const [qty,setQty]=useState('1');
  const [values,setValues]=useState({price:'',commission:'0',logistics:'0',ads:'0'});
  const [busy,setBusy]=useState(false), [error,setError]=useState('');
  const price=parseRub(values.price), commission=parseRub(values.commission), logistics=parseRub(values.logistics), ads=parseRub(values.ads);
  const cost=commission+logistics+ads, total=price*Number(qty);
  const listing=products.find(p=>p.id===product)?.listings.find(l=>l.marketplace_code===channel);
  const prior=full.sales_ledger.some(s=>s.product_id===product && s.sold_at>day);
  const available=full.inventory.batches.filter(b=>b.product_id===product&&b.received_at<=day).reduce((a,b)=>a+b.qty_received,0)-full.sales_ledger.filter(s=>s.product_id===product&&s.sold_at<=day).reduce((a,s)=>a+s.qty,0);
  const field=(key:keyof typeof values,label:string)=><label>{label} (₽)<input required inputMode="decimal" placeholder="0,00" value={values[key]} onChange={e=>setValues({...values,[key]:e.target.value})}/></label>;
  async function submit(e:FormEvent<HTMLFormElement>) {
    e.preventDefault();if(busy)return;
    setBusy(true);setError('');
    try {
      if(reset){await api('reset',{}); saved('Исходные данные восстановлены');return;}
      if(!Number.isSafeInteger(total)||!Number.isSafeInteger(cost))throw new Error('Укажите суммы в рублях с точностью до двух знаков после запятой.');
      const common={product_id:product,note:new FormData(e.currentTarget).get('note')};
      if(sale){
        const {sale:s}=await api<{sale:Sale}>('sales',{...common,marketplace_code:channel,sold_at:day,qty:Number(qty),unit_price_kop:price,commission_kop:commission,logistics_kop:logistics,ads_kop:ads});
        saved(`Продажа сохранена · FIFO ${rub(s.cogs_kop)} · Прибыль ${rub(s.net_profit_kop)}`,day,channel);
      } else {
        await api('receipts',{...common,received_at:day,qty_received:Number(qty),unit_cost_kop:price});
        saved('Поступление добавлено · FIFO пересчитан',day);
      }
    }catch(err){setError((err as Error).message);setBusy(false);}
  }
  return <Dialog title={reset?'Сбросить данные?':sale?'Новая продажа':'Новое поступление'} close={()=>{if(!busy)close();}}>
    <form onSubmit={submit} className="space-y-4">{reset?<p>Добавленные операции будут удалены. Продажи, остатки и расходы вернутся к исходным значениям.</p>:<>
      <label>Товар<select value={product} onChange={e=>setProduct(Number(e.target.value))}>{products.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      {sale&&<label>Площадка<select value={channel} onChange={e=>setChannel(e.target.value)}><option>Ozon</option><option>WB</option></select><small>Внешний артикул: {listing?.external_sku??'—'}</small></label>}
      <label>Дата {sale?'продажи':'поступления'}<input type="date" required value={day} onChange={e=>setDay(e.target.value)}/></label>
      {!sale&&<button type="button" className="link" onClick={()=>setDay('2026-12-02')}>Вставить задним числом: 02.12 (пересчёт FIFO)</button>}
      {prior&&<div className="notice blue">Дата раньше существующих продаж — система автоматически пересчитает FIFO по этому товару</div>}
      <div className="grid grid-cols-2 gap-3"><label>Количество<input type="number" min="1" step="1" required value={qty} onChange={e=>setQty(e.target.value)}/></label>{field('price',sale?'Цена за единицу':'Цена закупки')}</div>
      {sale&&<div className="grid grid-cols-3 gap-2">{field('commission','Комиссия')}{field('logistics','Логистика')}{field('ads','Реклама')}</div>}
      <label>Комментарий<input name="note" maxLength={1000} placeholder="Необязательно"/></label>
      <div className="equation"><b>{sale?'Выручка':'Сумма партии'}: {rub(Number.isSafeInteger(total)?total:null)}</b>{sale&&<> · Расходы МП: {rub(Number.isSafeInteger(cost)?cost:null)}<small>На дату продажи доступно: {available} шт. · FIFO рассчитает сервер при сохранении</small></>}</div>
    </>}
    {error&&<div role="alert" className="notice red">{error}</div>}
    <div className="flex gap-2 justify-end"><button disabled={busy} type="button" className="btn" onClick={close}>Отмена</button><button disabled={busy} className="btn primary">{reset?'Сбросить':sale?'Добавить продажу':'Добавить поступление'}</button></div></form>
  </Dialog>;
}
