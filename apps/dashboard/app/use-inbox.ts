import { useCallback, useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';

export type Message = { id: string; sender: string; body: string; created_at: string; provider_id: string | null };
export type Chat = {
  id: string; version: number; state: string; assignee: string | null; inbound: Omit<Message, 'body'>[]; messages: Message[];
};

export type Filter = 'Open' | 'Waiting' | 'Mine' | 'Resolved' | 'Closed';

export function useInbox(client: SupabaseClient, filter: Filter, staffId: string) {
  const [chats, setChats] = useState<Chat[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [live, setLive] = useState(false);
  const [revision, bump] = useState(0);
  const refresh = useCallback(() => bump(n => n + 1), []);

  useEffect(() => {
    let closed = false;
    let timer: ReturnType<typeof setTimeout>;
    function schedule() {
      if (closed) return;
      clearTimeout(timer);
      timer = setTimeout(refresh, 120);
    }
    // A notification invalidates the list. Re-read through the user's current row policies.
    const channel = client.channel('staff-inbox', {
      config: { postgres_changes_options: { wait: true } },
    })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, schedule)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'conversations' }, schedule)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'conversations' }, schedule)
      .subscribe(status => {
        if (closed) return;
        setLive(status === 'SUBSCRIBED');
        if (status === 'SUBSCRIBED') schedule();
      });
    window.addEventListener('focus', schedule);
    return () => {
      closed = true;
      clearTimeout(timer);
      window.removeEventListener('focus', schedule);
      void client.removeChannel(channel);
    };
  }, [client, refresh]);

  useEffect(() => {
    // An assignment can revoke visibility of its own update. Reconcile even while live.
    const timer = setInterval(() => { if (!document.hidden) refresh(); }, live ? 30000 : 5000);
    return () => clearInterval(timer);
  }, [live, refresh]);

  useEffect(() => {
    const cancel = new AbortController();
    async function load() {
      setLoading(true);
      const query = client.from('conversations')
        .select('id,state,version,assignee,inbound:messages(id,sender,created_at,provider_id),messages(id,sender,body,created_at,provider_id)')
        .eq('inbound.sender', 'customer')
        .order('created_at', { referencedTable: 'inbound', ascending: false })
        .limit(1, { referencedTable: 'inbound' })
        .order('created_at', { ascending: false }).limit(50)
        .order('created_at', { referencedTable: 'messages', ascending: false })
        .limit(30, { referencedTable: 'messages' });
      // Apply the inbox filter before the limit, so archived chats never displace active ones.
      if (filter === 'Mine') query.eq('assignee', staffId);
      else if (filter === 'Waiting') query.eq('state', 'WAITING_FOR_AGENT');
      else if (filter === 'Open') query.not('state', 'in', '(RESOLVED,CLOSED)');
      else query.eq('state', filter.toUpperCase());
      const { data, error } = await query.abortSignal(cancel.signal);
      if (cancel.signal.aborted) return;
      setError(error ? 'Could not load conversations. Try refreshing.' : '');
      setChats((data ?? []).sort((a,b) => (b.messages[0]?.created_at ?? '').localeCompare(a.messages[0]?.created_at ?? '')));
      setLoading(false);
    }
    void load();
    return () => cancel.abort();
  }, [client, revision, filter, staffId]);

  return { chats, loading, error, refresh, live };
}
