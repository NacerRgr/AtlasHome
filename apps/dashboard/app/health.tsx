import { useEffect, useState } from 'react';
import { Activity, CircleCheck, CircleAlert, RefreshCw } from 'lucide-react';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Check } from './api/health/checks';
import './health.css';

type Report = { checkedAt: number; checks: Check[] };
const labels = {ready:'Ready',attention:'Check',down:'Unavailable',unknown:'Not checked'};

export function Health({client}: {client: SupabaseClient}) {
  const [report,setReport] = useState<Report>();
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(true);
  const [revision,refresh] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let running = false;
    async function load() {
      if (running || document.hidden) return;
      running = true;
      setBusy(true);
      try {
        const {data} = await client.auth.getSession();
        if (!data.session) throw Error('Sign in again to check services.');
        const response = await fetch('/api/health',{
          headers:{ Authorization:'Bearer '+data.session.access_token },cache:'no-store',
          signal:AbortSignal.any([controller.signal,AbortSignal.timeout(14000)]),
        });
        if (response.status === 401 || response.status === 403) throw Error('Sign in with an admin account.');
        if (response.status === 503) throw Error('Supabase could not verify access. Service status is unknown.');
        if (!response.ok) throw Error('Health check unavailable. Try again.');
        const snapshot = await response.json();
        if (controller.signal.aborted) return;
        setReport(snapshot);
        setError('');
      } catch (e) {
        if (controller.signal.aborted) return;
        setReport(undefined);
        setError(e instanceof Error && e.name === 'Error' ? e.message : 'Could not refresh service health. Check your connection.');
      } finally {
        running = false;
        if (!controller.signal.aborted) setBusy(false);
      }
    }
    void load();
    const timer = setInterval(load,60000);
    document.addEventListener('visibilitychange',load);
    return () => {
      controller.abort();
      clearInterval(timer);
      document.removeEventListener('visibilitychange',load);
    };
  },[client,revision]);

  const ready = report?.checks.filter(c=>c.state==='ready').length ?? 0;
  const healthy = ready === report?.checks.length;
  return <section className="health">
    <div className="health-title">
      <h1>Service health</h1>
      <button className="btn btn-sm" disabled={busy} onClick={()=>refresh(r=>r+1)}>
        <RefreshCw size={15} className={busy?'animate-spin':''}/>{busy?'Checking':'Refresh'}
      </button>
    </div>
    {error && <p className="notice warn" role="alert">{error}</p>}
    {report && <>
      <div role="status" className={'health-summary '+(healthy?'ready':'attention')}>
        {healthy?<CircleCheck size={20}/>:<CircleAlert size={20}/>}
        <strong>{ready} of {report.checks.length} services ready</strong>
        <span>Checked {new Date(report.checkedAt).toLocaleTimeString()}</span>
      </div>
      <ul className="health-list">
        {report.checks.map(check=><li key={check.name}>
          <div className="health-name">{check.name}</div>
          <div className="health-detail">{check.detail}</div>
          <span className="health-ms">{check.ms !== null ? check.ms+' ms' : '—'}</span>
          <span className={'health-state '+check.state}>{labels[check.state]}</span>
        </li>)}
      </ul>
    </>}
    <p className="health-foot"><Activity size={16}/>Checks every minute while this page is visible. No test messages or AI prompts are sent.</p>
  </section>;
}
