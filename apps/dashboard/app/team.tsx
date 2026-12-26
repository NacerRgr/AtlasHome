import { useCallback, useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { ArrowLeft, Users } from 'lucide-react';

type Member = { id: string; email: string; role: string; pending: boolean };

export function Team({ client, self, close }: { client: SupabaseClient; self: string; close: () => void }) {
  const [members, setMembers] = useState<Member[]>([]);
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const run = useCallback(async (change?: Record<string, string>) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const { data } = await client.auth.getSession();
      async function send(body: Record<string, string>) {
        const response = await fetch('/api/team', {
          method: 'POST', body: JSON.stringify(body),
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + data.session?.access_token },
        });
        if (response.status === 401 || response.status === 403) setMembers([]);
        const result = await response.json();
        if (!response.ok) throw Error(result.error);
        return result;
      }
      if (change) {
        await send(change);
        if (change.action === 'invite') setEmail('');
        setNotice(change.action === 'invite' ? 'Invitation sent to ' + change.email : 'Access updated.');
      }
      setMembers((await send({ action: 'list' })).members);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Refresh and try again.');
    } finally { setBusy(false); }
  }, [client]);

  useEffect(() => { void run(); }, [run]);

  return <section className="team">
    <button className="btn btn-ghost self-start" onClick={close}><ArrowLeft size={16}/> Inbox</button>
    <h1>Team</h1>
    <form className="flex flex-wrap gap-3" onSubmit={event => {
      event.preventDefault();
      void run({ action: 'invite', email });
    }}>
      <input className="input min-w-0 flex-auto" type="email" placeholder="Agent email address"
        aria-label="Agent email address" required value={email} onChange={e => setEmail(e.target.value)} disabled={busy}/>
      <button className="btn btn-primary" disabled={busy}><Users size={16}/> Invite agent</button>
    </form>
    {error && <div role="alert" className="notice warn">{error}
      <button onClick={() => run()} disabled={busy}>Refresh</button></div>}
    {notice && <div role="status" className="notice">{notice}</div>}
    <ul className="divide-y divide-stone-200 rounded-xl border border-stone-200 bg-white">
      {members.map(m => <li key={m.id} className="flex flex-wrap items-center gap-3 p-4">
        <div className="flex-auto wrap-anywhere">{m.email}
          {m.id === self && <span className="badge badge-sm ml-2">You</span>}
          {m.pending && <span className="badge badge-sm ml-2">Invited</span>}
        </div>
        <select className="select select-sm w-32" aria-label={'Access for ' + m.email}
          value={m.role} disabled={busy || m.id === self} onChange={e => {
            const role = e.target.value;
            if (confirm(role === 'disabled' ? 'Disable dashboard access for ' + m.email + '?' :
              'Give ' + m.email + ' ' + role + ' access?')) void run({ action: 'role', id: m.id, role });
          }}>
          <option value="agent">Agent</option>
          <option value="admin" disabled={m.pending}>Admin</option>
          <option value="disabled">Disabled</option>
        </select>
      </li>)}
    </ul>
    <p className="text-sm text-stone-600">Admins manage the team and see all chats. Agents see waiting chats and their own assignments.</p>
    {busy && <span role="status">Updating team…</span>}
  </section>;
}
