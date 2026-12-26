import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { SupabaseClient } from '@supabase/supabase-js';
import './analytics.css';

type Day = { day: string; received: number; replies: number };
type Report = {
  total: number; waiting: number; resolved: number;
  received: number; ai: number; agent: number; seconds: number | null; daily: Day[];
};

function duration(seconds: number | null) {
  if (seconds === null) return '—';
  if (seconds < 60) return seconds + 's';
  if (seconds < 3600) return Math.floor(seconds / 60) + 'm ' + seconds % 60 + 's';
  return Math.floor(seconds / 3600) + 'h ' + Math.floor(seconds % 3600 / 60) + 'm';
}

function Activity({ daily }: { daily: Day[] }) {
  const max = Math.max(1, ...daily.map(d => d.received + d.replies));
  const [focus, setFocus] = useState<Day>();
  const date = (d: Day) => new Date(d.day + 'T12:00:00').toLocaleDateString('en-GB', { day:'numeric', month:'short' });
  const describe = (d: Day) => date(d) + ' · ' + d.received + ' received · ' + d.replies + ' replies';
  return <article className="report-card">
    <h2>Daily messages</h2>
    <div className="legend"><span>Received</span><span>Replies</span></div>
    <div className="plot" onMouseLeave={() => setFocus(undefined)}>
      {daily.map((d,i) => <button key={d.day} aria-label={describe(d)}
        onMouseEnter={() => setFocus(d)} onFocus={() => setFocus(d)} onClick={() => setFocus(d)}>
        <span className="bars">
          <i style={{ height: d.replies / max * 100 + '%' }}/>
          <i style={{ height: d.received / max * 100 + '%' }}/>
        </span>
        <small>{daily.length === 7 ? date(d).split(' ')[0] : i % 7 === 0 ? date(d).split(' ')[0] : ''}</small>
      </button>)}
    </div>
    <p className="chart-detail" aria-live="polite">{focus ? describe(focus) : max === 1 && !daily.some(d=>d.received+d.replies)
      ? 'No messages in this period.' : date(daily[0]) + ' – ' + date(daily[daily.length-1]) + ' · Select a day for counts'}</p>
  </article>;
}

export function Analytics({client}: {client: SupabaseClient}) {
  const [days, setDays] = useState(7);
  const [report, setReport] = useState<Report>();
  const [failed, setFailed] = useState(false);
  const [revision, refresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      const {data,error} = await client.rpc('support_analytics',{days}).abortSignal(controller.signal);
      if (controller.signal.aborted) return;
      setFailed(!!error);
      setReport(error ? undefined : data);
    }
    void load();
    const timer = setInterval(() => { if (!document.hidden) void load(); }, 30000);
    return () => { controller.abort(); clearInterval(timer); };
  },[client,days,revision]);

  const replies = report ? report.agent + report.ai : 0;
  const share = report && replies ? Math.round(100 * report.ai / replies) : 0;
  return <section className="analytics">
    <div className="report-title">
      <h1>Analytics</h1>
      <select className="select select-sm w-auto" aria-label="Reporting period" value={days}
        onChange={e => { setReport(undefined); setDays(Number(e.target.value)); }}>
        <option value="7">Last 7 days</option><option value="30">Last 30 days</option>
      </select>
      <button className="btn btn-ghost btn-circle btn-sm" aria-label="Refresh analytics"
        onClick={() => {setFailed(false);refresh(r=>r+1);}}><RefreshCw size={16}/></button>
    </div>
    {failed ? <p role="alert" className="notice warn">Could not load analytics. Refresh or check your admin access.</p> :
      !report ? <div role="status" className="loading loading-spinner mx-auto"/> : <>
      <div className="report-stats">
        <div><span>Received</span><strong>{report.received}</strong></div>
        <div><span>Replies</span><strong>{replies}</strong></div>
        <div><span>Avg. response time</span><strong>{duration(report.seconds)}</strong></div>
      </div>
      <div className="report-charts">
        <Activity key={days} daily={report.daily}/>
        <article className="report-card breakdown">
          <h2>Who replied</h2>
          <div className="ring-chart" style={{background: replies ?
            'conic-gradient(var(--rust) '+ share +'%,var(--pine) 0)' : 'var(--line)'}}>
            <div><strong>{replies ? share+'%' : '—'}</strong>AI replies</div>
          </div>
          <div className="legend"><span>AI & automation <b>{report.ai}</b></span><span>Agents <b>{report.agent}</b></span></div>
        </article>
      </div>
      <article className="report-card snapshot">
        <h2>Conversations now</h2>
        <div className="report-stats">
          <div><span>Total, all time</span><strong>{report.total}</strong></div>
          <div><span>Waiting for agent</span><strong>{report.waiting}</strong></div>
          <div><span>Resolved</span><strong>{report.resolved}</strong></div>
        </div>
      </article>
      <p className="report-foot">WhatsApp only · Casablanca time · Updates every 30 seconds. Response time starts with the first unanswered customer message and ends at the first reply. Unanswered requests are excluded.</p>
    </>}
  </section>;
}
