import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Archive, ArchiveRestore, Pencil, Plus, RefreshCw, X } from 'lucide-react';
import type { SupabaseClient } from '@supabase/supabase-js';
import './store.css';

type Entry = { active: boolean; revision: number };
type Product = Entry & { sku: string; name: string; quantity: number; price_mad: number };
type Article = Entry & { source_id: string; lang: string; question: string; facts: string[]; topic: string };
type Catalog = { products: Product[]; articles: Article[] };
const languages: Record<string,string> = { en:'English', fr:'French', ar:'Arabic' };
const topics: Record<string,string> = { DELIVERY:'Delivery', RETURNS:'Returns', FAQ:'General FAQ' };

export function Store({client}: {client: SupabaseClient}) {
  const [catalog,setCatalog] = useState<Catalog>({products:[],articles:[]});
  const [kind,setKind] = useState('product');
  const [search,setSearch] = useState('');
  const [archived,setArchived] = useState(false);
  const [editing,setEditing] = useState<Product | Article>();
  const [busy,setBusy] = useState(true);
  const [error,setError] = useState('');
  const [notice,setNotice] = useState('');
  const [formKey,setFormKey] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const product = kind === 'product';

  const run = useCallback(async (change?: Record<string,unknown>) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const {data} = await client.auth.getSession();
      if (!data.session) throw Error('Sign in again.');
      async function send(body: Record<string,unknown>) {
        const response = await fetch('/api/store', {
          method:'POST', body:JSON.stringify(body),
          headers:{'Content-Type':'application/json',Authorization:'Bearer '+data.session?.access_token},
        });
        if ([401,403].includes(response.status)) setCatalog({products:[],articles:[]});
        const result = await response.json();
        if (!response.ok) throw Error(result.error);
        return result;
      }
      if (change) {
        await send(change);
        dialog.current?.close();
        setNotice(change.action === 'archive' ? 'Archived. The assistant will skip this entry.' :
          change.action === 'restore' ? 'Restored to the active list.' : 'Changes saved.');
        setSearch('');
      }
      setCatalog(await send({action:'list'}));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Refresh and check the store before retrying.');
    } finally { setBusy(false); }
  },[client]);

  useEffect(() => { void run(); },[run]);

  function edit(row?: Product | Article) {
    setFormKey(k=>k+1);
    setEditing(row);
    setError('');
    setNotice('');
    dialog.current?.showModal();
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    void run({ ...Object.fromEntries(new FormData(event.currentTarget)), kind,
      action:editing ? 'update' : 'create', revision: editing?.revision });
  }

  const items = product ? catalog.products : catalog.articles;
  const rows = items.filter(row => row.active !== archived &&
    ('sku' in row ? [row.name,row.sku] : [row.source_id,row.question,...row.facts,topics[row.topic],languages[row.lang]])
      .join(' ').toLowerCase().includes(search.trim().toLowerCase()));
  const active = items.filter(row=>row.active).length;
  const item = editing && 'sku' in editing ? editing : undefined;
  const article = editing && 'source_id' in editing ? editing : undefined;
  const nextId = Array.from({length:99},(_,i)=>'AH-'+String(i+1).padStart(2,'0'))
    .find(id=>!catalog.articles.some(a=>a.source_id===id));

  return <section className="store">
    <div className="store-bar">
      <h1>Store</h1>
      <button className="btn btn-ghost btn-circle" disabled={busy} aria-label="Refresh store" onClick={()=>run()}><RefreshCw size={16}/></button>
      {!archived && <button className="btn btn-primary" disabled={busy} onClick={()=>edit()}><Plus size={16}/>Add {product?'product':'article'}</button>}
    </div>
    <div className="tabs tabs-border">
      {['product','article'].map(k=><button key={k} className={'tab '+(kind===k?'tab-active':'')}
        aria-pressed={kind===k} disabled={busy} onClick={()=>{setKind(k);setSearch('');setArchived(false);setNotice('');}}>
        {k==='product'?'Products':'Knowledge base'}</button>)}
    </div>
    <div className="store-bar">
      <input className="input" type="search" aria-label="Search store" placeholder={product?'Search names or SKUs':'Search questions, answers or languages'}
        value={search} onChange={e=>setSearch(e.target.value)}/>
      <select className="select w-auto" aria-label="Visibility" value={archived?'archived':'active'}
        onChange={e=>{setArchived(e.target.value==='archived');setSearch('');setNotice('');}}>
        <option value="active">Active ({active})</option><option value="archived">Archived ({items.length-active})</option>
      </select>
    </div>
    <p>{product ? 'Up to 25 active products. Zero stock appears as out of stock.' :
      'Each article answers questions in one language. Use the same code for its translations.'}</p>
    {notice && <div role="status" className="notice">{notice}</div>}
    {error && !dialog.current?.open && <div role="alert" className="notice warn">{error}</div>}
    <ul className="store-list">
      {rows.map(row=>{
        const key = 'sku' in row ? {sku:row.sku} : {source_id:row.source_id,lang:row.lang};
        const code = 'sku' in row ? row.sku : row.source_id+' · '+languages[row.lang];
        return <li key={code}>
          {'sku' in row ? <>
            <div className="entry-copy"><small>{code}</small><h2 dir="auto">{row.name}</h2></div>
            <b>{row.price_mad.toFixed(2)} MAD</b>
            <span className={'pill '+(row.quantity?'HUMAN_ACTIVE':'WAITING_FOR_AGENT')}>{row.quantity?row.quantity+' in stock':'Out of stock'}</span>
          </> : <div className="entry-copy"><small>{code} · {topics[row.topic]}</small>
            <h2 dir="auto">{row.question}</h2><p dir="auto">{row.facts.join(' ')}</p></div>}
          <div className="store-actions">
            <button className="btn btn-sm btn-ghost" disabled={busy} aria-label={'Edit '+code} onClick={()=>edit(row)}><Pencil size={14}/>Edit</button>
            <button className="btn btn-sm btn-ghost" disabled={busy} aria-label={(archived?'Restore ':'Archive ')+code}
              title={archived?'Restore':'Archive'} onClick={()=>{
                if (window.confirm((archived?'Restore ':'Archive ')+code+'?'))
                  void run({...key,kind,revision:row.revision,action:archived?'restore':'archive'});
              }}>{archived?<><ArchiveRestore size={16}/>Restore</>:<Archive size={16}/>}</button>
          </div>
        </li>;
      })}
      {!rows.length && <li>{busy?'Loading…':search?'No matching entries.':archived?'Nothing archived.':'No active entries.'}</li>}
    </ul>
    <dialog className="modal" ref={dialog} aria-labelledby="edit-title" onCancel={e=>{if(busy)e.preventDefault();}}
      onClose={()=>{setEditing(undefined);setError('');}}>
      <form className="modal-box store-form" onSubmit={save} key={formKey}>
        <div className="store-bar"><h2 id="edit-title">{editing?'Edit':'Add'} {product?'product':'article'}</h2>
          <button type="button" className="btn btn-ghost btn-circle btn-sm" aria-label="Cancel" disabled={busy}
            onClick={()=>dialog.current?.close()}><X size={18}/></button></div>
        {product ? <>
          <label>SKU<input className="input" name="sku" required maxLength={32} placeholder="MUG-GREEN" defaultValue={item?.sku} readOnly={!!item}/></label>
          <label>Product name<input className="input" name="name" required maxLength={80} defaultValue={item?.name}/></label>
          <div className="store-pair">
            <label>Price (MAD)<input className="input" type="number" step="0.01" min="0" max="99999999.99" name="price_mad" required defaultValue={item?.price_mad}/></label>
            <label>Stock<input className="input" type="number" min="0" max="999999999" name="quantity" required defaultValue={item?.quantity}/></label>
          </div>
        </> : <>
          <div className="store-pair">
            <label>Article code<input className="input" name="source_id" pattern="AH-[0-9]{2}" required readOnly={!!article} defaultValue={article?.source_id??nextId}/></label>
            <label>Language<select className="select" name="lang" disabled={!!article} defaultValue={article?.lang}>
              {Object.entries(languages).map(([v,l])=><option value={v} key={v}>{l}</option>)}</select></label>
            {article && <input type="hidden" name="lang" value={article.lang}/>}
          </div>
          <label>Topic<select className="select" name="topic" defaultValue={article?.topic??'FAQ'}>
            {Object.entries(topics).map(([v,l])=><option value={v} key={v}>{l}</option>)}</select></label>
          <label>Example question<textarea className="textarea" name="question" dir="auto" required maxLength={500}
            placeholder="Do you offer gift wrapping?" defaultValue={article?.question}/></label>
          <label>Approved answer<textarea className="textarea" name="answer" dir="auto" required maxLength={300} defaultValue={article?.facts[0]}/></label>
          <label>Second fact (optional)<textarea className="textarea" name="extra" dir="auto" maxLength={300} defaultValue={article?.facts[1]}/></label>
          <p>Saving indexes this question with local Ollama. Enter only information customers may see.</p>
        </>}
        {error && <div className="notice warn" role="alert">{error}</div>}
        <button className="btn btn-primary" disabled={busy}>{busy?'Saving…':product?'Save product':'Save and index'}</button>
      </form>
    </dialog>
  </section>;
}
