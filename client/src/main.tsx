import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { CalendarDays, CheckCircle2, CircleAlert, Plus, RotateCcw, ShieldCheck } from 'lucide-react';
import '@fontsource-variable/inter/index.css';
import './styles.css';
import { api, balanced, type Dashboard, type EventRow, type Metric, type Period, type Preview, type Product, type Sale } from './api';
import { formatDateRu, shortDate } from './utils/format';
import { Insights, Metrics } from './Overview';
import { Workspace } from './Workspace';
import { Drawer, Editor, type Action, type Saved } from './Dialogs';

function Filters({period,range,change}:{period:Period;range:Period;change:(p:Period)=>void}) {
  const [draft,setDraft]=useState(period);
  useEffect(()=>setDraft(period),[period]);
  const presets: [string,Period][] = [
    [`Весь период (${range.from.slice(0,7)===range.to.slice(0,7)?`${range.from.slice(8)}–${shortDate(range.to)}`:`${shortDate(range.from)}–${shortDate(range.to)}`})`,range],
    ['06–07.12 · Проверка FIFO',{from:'2026-12-06',to:'2026-12-07',marketplace:'all'}],
    ['06.12 · Только WB',{from:'2026-12-06',to:'2026-12-06',marketplace:'WB'}],
    ['01–05.12 · Остатки на дату',{from:'2026-12-01',to:'2026-12-05',marketplace:'all'}],
    ['01–04.12 · Без продаж',{from:'2026-12-01',to:'2026-12-04',marketplace:'all'}],
  ];
  function update(p:Period){
    setDraft(p);
    if(p.from && p.to && p.from<=p.to)change(p);
  }
  return <div className="filters"><div className="wrap">
    <div className="flex items-center justify-between flex-wrap gap-3">
      <div className="dates">{(['from','to'] as const).map((key,i)=><label key={key}>{i?'По':'С'}
        <span><CalendarDays size={15}/>{draft[key]?formatDateRu(draft[key]):'дд.мм.гггг'}<input aria-label={i?'По':'С'} type="date" value={draft[key]} onChange={e=>update({...draft,[key]:e.target.value})}/></span>
      </label>)}{(!draft.from||!draft.to||draft.from>draft.to)&&<span className="loss">Проверьте даты</span>}</div>
      <div className="segments">{(['all','Ozon','WB'] as const).map(m=><button key={m} className={m} aria-pressed={period.marketplace===m} onClick={()=>change({...period,marketplace:m})}>{m==='all'?'Все площадки':<><i/>{m}</>}</button>)}</div>
    </div>
    <div className="presets">{presets.map(([text,p])=><button key={text} aria-pressed={p.from===period.from&&p.to===period.to&&p.marketplace===period.marketplace} onClick={()=>change(p)}>{text}</button>)}</div>
  </div></div>;
}

type Data={d:Dashboard;full:Dashboard;sql:Preview;events:EventRow[];products:Product[]};
function App(){
  const [data,setData]=useState<Data>();
  const [action,setAction]=useState<Action>();
  const [detail,setDetail]=useState<Metric|Sale>();
  const [tab,setTab]=useState(0);
  const [error,setError]=useState(''),[toast,setToast]=useState('');
  const seq=useRef(0);
  async function refresh(period?:Period, cached?:Data){
    const current=++seq.current;
    const search=period?'?'+new URLSearchParams(period).toString():'';
    try {
      const dashboard=api<Dashboard>('dashboard'+search);
      const [d,full,sql,events,products]=await Promise.all([dashboard,period?cached?.full??api<Dashboard>('dashboard'):dashboard,
        api<Preview>('sql-report'+search),api<EventRow[]>('events'),cached?.products??api<Product[]>('products')]);
      if(current===seq.current){setData({d,full,sql,events,products});setError('');}
    }catch(err){if(current===seq.current)setError((err as Error).message);}
  }
  useEffect(()=>{void refresh();},[]);
  useEffect(()=>{if(toast){const timer=setTimeout(()=>setToast(''),4200);return ()=>clearTimeout(timer);}},[toast]);
  if(!data)return <div className="empty">{error||'Загружаем отчёт…'}{error&&<button className="btn" onClick={()=>refresh()}>Повторить</button>}</div>;
  const {d,full,products}=data;
  const ok=balanced(d);
  const change=(p:Period)=>refresh(p,data);
  const saved:Saved=(message,day,channel)=>{
    setAction(undefined);setTab(action==='receipt'?1:0);setToast(message);
    if(!day){void refresh();return;}
    const {from,to,marketplace}=d.period;
    void refresh({from:from>day?day:from,to:to<day?day:to,marketplace:channel&&channel!==marketplace?'all':marketplace});
  };
  function reconcile(){setTab(2);requestAnimationFrame(()=>document.getElementById('workspace')?.scrollIntoView({behavior:'smooth'}));}
  return <>
    <header><div className="wrap flex justify-between items-center gap-3 flex-wrap">
      <div className="brand"><img src="/mark.svg" width="34" alt=""/>EXPIM<h1>Управленческая аналитика</h1>
        <button className={`badge ${ok?'green':'red'}`} onClick={reconcile}>{ok?<ShieldCheck size={15}/>:<CircleAlert size={15}/>}Сверка баланса: {ok?'OK':'Ошибка'}</button></div>
      <div className="actions"><button className="btn" onClick={()=>setAction('receipt')}><Plus/>Поступление</button><button className="btn primary" onClick={()=>setAction('sale')}><Plus/>Продажа</button><button className="btn ghost" onClick={()=>setAction('reset')}><RotateCcw/>Сбросить</button></div>
    </div></header>
    <Filters period={d.period} range={full.period} change={change}/>
    <main className="wrap tabular-nums">
      {error&&<div role="alert" className="notice red">{error} <button onClick={()=>refresh()}>Обновить</button></div>}
      <Metrics d={d} open={setDetail}/>
      <Insights d={d} choose={marketplace=>change({...d.period,marketplace})}/>
      <Workspace {...data} tab={tab} select={setTab} open={setDetail}/>
    </main>
    {detail&&<Drawer d={d} detail={detail} close={()=>setDetail(undefined)} open={setDetail}/>}
    {action&&<Editor action={action} full={full} products={products} saved={saved} close={()=>setAction(undefined)}/>}
    {toast&&<div className="toast" role="status"><CheckCircle2 size={19}/>{toast}</div>}
  </>;
}
createRoot(document.getElementById('root')!).render(<App/>);
