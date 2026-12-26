import { Health } from './health';
import { Store } from './store';
import { Analytics } from './analytics';
import { Team } from './team';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, Bot, Check, Inbox as Tray, LogOut, MessageCircle, RefreshCw, Send, UserRoundCheck, X } from 'lucide-react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Brand } from './brand';
import { useInbox, type Chat, type Filter } from './use-inbox';
import './inbox.css';

type Outgoing = { threadId: string; sourceId: string; version: number; requestId: string; body: string };
type Props = { client: SupabaseClient; staff: { id: string; role: string; email: string } };
const labels: Record<string, string> = {
  WAITING_FOR_AGENT: 'Waiting', HUMAN_ACTIVE: 'Assigned', AI_ACTIVE: 'AI active',
  NEW: 'New', CLOSED: 'Closed', RESOLVED: 'Resolved',
};
const actions = {
  AI_ACTIVE: ['Resume AI', 'AI will answer new messages only. This chat will leave your assignments.'],
  WAITING_FOR_AGENT: ['Return to queue', 'Another agent can take over. AI will stay paused.'],
  RESOLVED: ['Resolve', 'Mark this issue as solved. A new customer message will return this chat to the queue.'],
  CLOSED: ['Close chat', 'Archive this chat as read-only. The next customer message will start a new conversation.'],
};
type Action = keyof typeof actions;
const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const name = (chat: Chat) => 'Chat #' + chat.id.replaceAll('-', '').slice(-6).toUpperCase();
const waiting = (chat: Chat) => chat.state === 'WAITING_FOR_AGENT';

export function Inbox({ client, staff }: Props) {
  const admin = staff.role === 'admin';
  const filters: Filter[] = admin ? ['Open','Waiting','Mine','Resolved','Closed'] : ['Open','Waiting','Mine'];
  const [filter, setFilter] = useState<Filter>('Open');
  const { chats, error, loading, live, refresh } = useInbox(client, filter, staff.id);
  const [view, setView] = useState('Inbox');
  const [action, setAction] = useState<Action>('RESOLVED');
  const [selected, select] = useState('');
  const [note, setNote] = useState('');
  const [warning, setWarning] = useState('');
  const [busy, setBusy] = useState(false);
  const queue = useRef<Outgoing[]>([]);
  const [pending, setPending] = useState(0);
  const [drafts, setDrafts] = useState<Record<string,string>>({});
  const confirm = useRef<HTMLDialogElement>(null);
  const feed = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const visible = chats.filter(c => filter === 'Open' ? !['RESOLVED','CLOSED'].includes(c.state)
    : filter === 'Waiting' ? waiting(c) : filter === 'Mine' ? c.assignee === staff.id : c.state === filter.toUpperCase());
  const chat = visible.find(c => c.id === selected);
  const owned = chat?.state === 'HUMAN_ACTIVE' && chat.assignee === staff.id;
  const source = chat?.inbound[0];
  const draft = chat ? drafts[chat.id] ?? '' : '';
  const expired = source && Date.now() - Date.parse(source.created_at) >= 86340000;
  const canReply = owned && source?.provider_id?.startsWith('wamid.') && !expired;
  const latest = chat?.messages[0]?.id;

  useEffect(() => {
    if (following.current && feed.current) feed.current.scrollTop = feed.current.scrollHeight;
  }, [chat?.id, latest]);

  function open(id: string) {
    following.current = true;
    setWarning('');
    setNote('');
    select(id);
  }

  function ask(next: Action) {
    setAction(next);
    confirm.current?.showModal();
  }

  async function transition(destination: 'HUMAN_ACTIVE' | Action) {
    if (!chat || busy) return;
    setBusy(true);
    setWarning('');
    setNote('');
    const { error } = await client.rpc('transition_conversation', {
      thread_id: chat.id, expected_version: chat.version, destination,
    });
    if (error) setWarning('This chat may have changed. Check its current status before trying again.');
    else {
      const leaving = owned || destination === 'CLOSED';
      if (leaving) {
        setDrafts(d => ({ ...d, [chat.id]: '' }));
        select('');
      }
      if (destination === 'HUMAN_ACTIVE') setFilter('Open');
      if (destination === 'WAITING_FOR_AGENT') setFilter('Waiting');
      const notices = {
        HUMAN_ACTIVE: 'You’re handling this chat. AI is paused.',
        AI_ACTIVE: 'AI resumed. It will answer new messages only.',
        WAITING_FOR_AGENT: 'Chat moved to Waiting. AI is paused.',
        RESOLVED: 'Chat resolved. A new message will return it to Waiting.',
        CLOSED: 'Chat archived. View its history under Closed.',
      };
      setNote(notices[destination]);
    }
    refresh();
    setBusy(false);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!chat || !source || !canReply || !draft.trim() || draft.length > 4096 || (busy && !queue.current.length)) return;
    const sends = queue.current;
    sends.push({ threadId: chat.id, sourceId: source.id, version: chat.version,
      requestId: crypto.randomUUID(), body: draft.trim() });
    setDrafts(d => ({ ...d, [chat.id]: '' }));
    setPending(sends.length);
    if (sends.length > 1) return; // The first submit drains the queue in order.

    setBusy(true);
    setWarning('');
    setNote('');
    try {
      while (sends.length) {
        const { data } = await client.auth.getSession();
        if (!data.session) { setWarning('Sign in again before sending.'); break; }
        const response = await fetch('/api/reply', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + data.session.access_token },
          body: JSON.stringify(sends[0]),
        });
        const result = await response.json();
        if (!response.ok || !result.accepted) {
          setWarning(result.error || 'Check delivery before trying again.');
          break;
        }
        sends.shift();
        setPending(sends.length);
        following.current = true;
        refresh();
        if (result.warning) {
          setWarning(result.warning);
          break;
        }
      }
    } catch { setWarning('Delivery unconfirmed. Check WhatsApp before trying again.'); }
    finally {
      if (sends.length) {
        // Stop on uncertainty. Never retry a WhatsApp POST automatically.
        const unsent = sends.splice(0).map(item => item.body);
        setDrafts(d => ({ ...d, [chat.id]: [...unsent, d[chat.id]].filter(Boolean).join('\n') }));
        setPending(0);
        refresh();
      }
      setBusy(false);
    }
  }

  function state(c: Chat) {
    return c.assignee === staff.id ? 'Mine' : labels[c.state] ?? c.state;
  }

  return <main className="workspace">
    <header><Brand/><span className="account">{staff.email}</span>
      {staff.role === 'admin' && <nav aria-label="Workspace">
        {['Inbox', 'Store', 'Analytics', 'Team', 'Health'].map(label => <button key={label} disabled={busy}
          className="btn btn-ghost" aria-current={view === label ? 'page' : undefined}
          onClick={() => setView(label)}>{label}</button>)}
      </nav>}
      <button className="btn btn-ghost" disabled={busy} onClick={async () => {
        const { error } = await client.auth.signOut({ scope: 'local' });
        if (error) setWarning('Sign out failed. Please try again.');
      }}><LogOut size={17}/> Sign out</button>
    </header>
    {admin && view === 'Health' ? <Health client={client}/> :
      admin && view === 'Store' ? <Store client={client}/> :
      staff.role === 'admin' && view === 'Analytics' ? <Analytics client={client}/> :
      staff.role === 'admin' && view === 'Team' ? <Team client={client} self={staff.id} close={() => setView('Inbox')}/> : <section>
      <div className="inbox-title">
        <h1>Inbox</h1>
        <span className={'connection ' + (live ? 'online' : '')}><i/>{live ? 'Live' : 'Auto-refresh'}</span>
        <button className="btn btn-ghost btn-circle" aria-label="Refresh" title="Refresh" disabled={loading} onClick={refresh}>
          <RefreshCw size={17} className={loading ? 'animate-spin' : ''}/>
        </button>
      </div>
      {(error || warning || note) && <div role={error || warning ? 'alert' : 'status'} className={'notice ' + (error || warning ? 'warn' : '')}>
        {!error && !warning && <Check size={17}/>}{error || warning || note}
        {!error && <button aria-label="Dismiss" onClick={() => {setNote('');setWarning('');}}><X size={16}/></button>}
      </div>}
      <div className={'inbox ' + (chat ? 'opened' : '')}>
        <nav aria-label="Conversations">
          <div className="filters">
            {filters.map(f => <button key={f} className="btn btn-sm" aria-pressed={filter === f}
              disabled={busy} onClick={() => {setFilter(f);open('');}}>{f}</button>)}
          </div>
          {!visible.length && <div className="empty">{loading ? <span className="loading loading-spinner"/> :
            <><Tray/><h2>No {filter === 'Open' ? 'open ' : filter === 'Mine' ? 'assigned ' : filter.toLowerCase() + ' '}chats</h2><p>{filter === 'Mine' ? 'Take over a waiting chat to see it here.' : filter === 'Closed' ? 'Archived conversations appear here.' : filter === 'Resolved' ? 'Solved conversations appear here.' : 'New requests will appear here.'}</p></>}</div>}
          {visible.map(c => <button className="thread" key={c.id} aria-current={c.id === selected} disabled={busy} onClick={() => open(c.id)}>
            <span className="thread-name">{name(c)} <small>{c.messages[0] && clock.format(new Date(c.messages[0].created_at))}</small></span>
            <span className="preview truncate" dir="auto">{c.messages[0]?.body ?? 'New chat'}</span>
            <span className={'pill ' + c.state}>{state(c)}</span>
          </button>)}
        </nav>
        <article>
          {!chat ? <div className="empty"><MessageCircle/><h2>Select a conversation</h2><p>Choose a chat to read the messages or take over.</p></div> : <>
            <div className="thread-header">
              <button onClick={() => open('')} disabled={busy} className="btn btn-ghost btn-sm back" aria-label="Back to inbox"><ArrowLeft size={17}/></button>
              <div><h2>{name(chat)}</h2><small>{state(chat)}{(waiting(chat) || owned) && ' · AI paused'}</small></div>
              {waiting(chat) && <button className="btn btn-primary" disabled={busy} onClick={() => transition('HUMAN_ACTIVE')}>
                <UserRoundCheck size={17}/>Take over</button>}
              {owned && <div className="chat-actions">
                <button className="btn btn-sm" disabled={busy} onClick={() => ask('WAITING_FOR_AGENT')}>Return to queue</button>
                <button className="btn btn-sm" disabled={busy} onClick={() => ask('AI_ACTIVE')}><Bot size={16}/>Resume AI</button>
                <button className="btn btn-sm btn-primary" disabled={busy} onClick={() => ask('RESOLVED')}><Check size={16}/>Resolve</button>
              </div>}
              {admin && chat.state === 'RESOLVED' &&
                <button className="btn btn-sm" disabled={busy} onClick={() => ask('CLOSED')}>Close chat</button>}
              {staff.role === 'admin' && ['NEW','AI_ACTIVE'].includes(chat.state) &&
                <button className="btn" disabled={busy} onClick={() => transition('WAITING_FOR_AGENT')}>Pause AI</button>}
            </div>
            <div className="feed" ref={feed} role="log" aria-label="Messages" onScroll={e => {
              const box = e.currentTarget;
              following.current = box.scrollHeight - box.scrollTop - box.clientHeight < 60;
            }}>
              {chat.messages.slice().reverse().map(m => <div key={m.id} className={'chat ' + (m.sender === 'customer' ? 'chat-start' : 'chat-end')}>
                <div className="chat-header">{m.sender === 'ai' ? 'AI' : m.sender === 'agent' ? 'Agent' : 'Customer'}
                  <time dateTime={m.created_at}>{new Date(m.created_at).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'})}</time></div>
                <div className="chat-bubble" dir="auto">{m.body}</div>
              </div>)}
            </div>
            {canReply ? <form className="composer" onSubmit={submit}>
              <textarea aria-label="WhatsApp reply" className="textarea" rows={2} placeholder="Write a reply…" dir="auto"
                onKeyDown={e => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    if (!e.repeat) e.currentTarget.form?.requestSubmit();
                  }
                }}
                maxLength={4096} value={draft} disabled={busy && !pending} onChange={e => setDrafts({...drafts,[chat.id]:e.target.value})}/>
              <button type="submit" className="btn btn-primary" disabled={(busy && !pending) || !draft.trim() || draft.length > 4096}><Send size={16}/> Send{pending > 0 && <span role="status"> ({pending})</span>}</button>
            </form> : <p className="hint">{waiting(chat) ? 'Take over to reply. AI will stay paused.' :
              chat.state === 'CLOSED' ? 'Archived · New messages start a new conversation.' :
              chat.state === 'RESOLVED' ? 'Resolved · A new message will return this chat to Waiting.' :
              !owned ? 'Read only' :
              expired ? 'The WhatsApp reply window has closed.' : 'This message has no WhatsApp recipient.'}</p>}
            {(owned || (admin && chat.state === 'RESOLVED')) && <dialog key={chat.id + ':' + chat.version + ':' + latest} ref={confirm} className="modal" aria-labelledby="confirm-title">
              <div className="modal-box">
                <h2 id="confirm-title">{actions[action][0]}?</h2>
                <p className="mt-3">{actions[action][1]}{draft.trim() && ' Your unsent draft will be discarded.'}</p>
                <div className="modal-action">
                  <button className="btn" onClick={() => confirm.current?.close()}>Cancel</button>
                  <button className="btn btn-primary" onClick={() => {confirm.current?.close();void transition(action);}}>{actions[action][0]}</button>
                </div>
              </div>
            </dialog>}
          </>}
        </article>
      </div>
    </section>}
  </main>;
}
