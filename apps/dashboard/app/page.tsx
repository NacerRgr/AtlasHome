'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import Image from 'next/image';
import { ArrowRight, Eye, EyeOff, LockKeyhole, Mail, ShieldCheck, X } from 'lucide-react';
import { Brand } from './brand';
import { watchSession } from './session';
import { Inbox } from './inbox';

type Staff = { id: string; role: 'agent' | 'admin'; email: string };

export default function Dashboard() {
  const [client, setClient] = useState<SupabaseClient>();
  const [staff, setStaff] = useState<Staff>();
  const [invited, setInvited] = useState(false);
  const [checking, setChecking] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [show, setShow] = useState(false);
  const [email, setEmail] = useState('');
  const [remember, setRemember] = useState(false);
  const help = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const saved = localStorage.getItem('atlas-email');
    if (saved) { setEmail(saved); setRemember(true); }
    const invite = new URLSearchParams(location.hash.slice(1)).get('type') === 'invite';
    setInvited(invite);
    const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
      auth: { storage: sessionStorage, detectSessionInUrl: invite },
    });
    setClient(db);
    let revision = 0;
    const { data } = db.auth.onAuthStateChange((_event, session) => {
      const current = ++revision;
      if (!session) {
        sessionStorage.removeItem('atlas-activity');
        setStaff(undefined);
        setChecking(false);
        return;
      }
      // Defer database work until the auth callback releases its session lock.
      setTimeout(async () => {
        if (revision !== current) return;
        const { data: role, error } = await db.rpc('current_staff_role');
        if (revision !== current) return;
        if (error || (role !== 'admin' && role !== 'agent')) {
          setStaff(undefined);
          setError(error ? 'Could not verify access. Try again.' : 'This account needs staff access. Contact your administrator.');
          await db.auth.signOut({ scope: 'local' });
        } else {
          setStaff({ id: session.user.id, email: session.user.email ?? '', role });
        }
        setBusy(false);
        setChecking(false);
      }, 0);
    });
    return () => { revision++; data.subscription.unsubscribe(); db.auth.stopAutoRefresh(); };
  }, []);

  useEffect(() => {
    if (!client || !staff) return;
    return watchSession(client, staff.role, reason => {
      setStaff(undefined);
      setError(reason);
      setInvited(false);
      void client.auth.signOut({ scope: 'local' });
    });
  }, [client, staff]);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!client || busy) return;
    const password = String(new FormData(event.currentTarget).get('password'));
    setBusy(true);
    setError('');
    sessionStorage.removeItem('atlas-activity');
    try {
      if (remember) localStorage.setItem('atlas-email', email.trim());
      else localStorage.removeItem('atlas-email');
      const { error } = await client.auth.signInWithPassword({ email: email.trim(), password });
      if (!error) { setShow(false); return; }
      setError(error.status === 429 ? 'Too many attempts. Please wait a minute and try again.'
        : error.status === 400 ? 'Check your email and password and try again.' : 'Sign-in unavailable. Please try again.');
    } catch { setError('Could not connect. Check your connection and try again.'); }
    setBusy(false);
  }

  if (staff && client && invited) return <main className="grid min-h-screen place-items-center p-6">
    <form className="signin" onSubmit={async event => {
      event.preventDefault();
      const password = String(new FormData(event.currentTarget).get('password'));
      setBusy(true);
      const result = await client.auth.updateUser({ password });
      setBusy(false);
      if (result.error) setError('Could not set your password. Try a stronger password.');
      else { setError(''); setInvited(false); }
    }}>
      <h1>Join Atlas Home</h1>
      <p>{staff.email}</p>
      <label htmlFor="password">Create a password (12+ characters)</label>
      <input id="password" className="input field" name="password" autoComplete="new-password" type="password" minLength={12} required/>
      {error && <div role="alert">{error}</div>}
      <button disabled={busy} className="btn btn-primary mt-5 w-full">Set password and open inbox</button>
    </form>
  </main>;

  if (staff && client) return <Inbox key={staff.id} client={client} staff={staff} />;

  return <main className="entry">
    <section className="access">
      <Brand />
      <form className="signin" onSubmit={signIn}>
        <h1>Welcome back</h1>
        <p>Sign in to your support workspace.</p>
        <label htmlFor="email">Email address</label>
        <div className="input field">
          <Mail />
          <input id="email" name="email" type="email" autoComplete="username" placeholder="you@atlashome.com"
            required value={email} onChange={e => setEmail(e.target.value)} />
        </div>
        <label htmlFor="password">Password</label>
        <div className="input field">
          <LockKeyhole />
          <input id="password" name="password" type={show ? 'text' : 'password'} required
            autoComplete="current-password" placeholder="Enter your password" />
          <button type="button" className="eye btn btn-ghost btn-circle" aria-label={show ? 'Hide password' : 'Show password'}
            onClick={() => setShow(!show)}>{show ? <EyeOff /> : <Eye />}</button>
        </div>
        <div className="options">
          <label><input className="checkbox checkbox-sm" type="checkbox" checked={remember} onChange={e => {
            setRemember(e.target.checked);
            if (!e.target.checked) localStorage.removeItem('atlas-email');
          }} />Remember email</label>
          <button type="button" className="help" onClick={() => help.current?.showModal()}>Forgot password?</button>
        </div>
        {error && <div role="alert" className="alert alert-error alert-soft">{error}</div>}
        <button className="btn btn-primary submit" disabled={checking || busy}>
          {busy ? <><span className="loading loading-spinner loading-sm"/>Signing in…</> : <>Sign in <ArrowRight size={19}/></>}
        </button>
      </form>
      <footer><ShieldCheck size={17}/> Staff access only</footer>
    </section>
    <div className="art"><Image src="/atlas.png" alt="" fill sizes="(max-width: 800px) 100vw, 50vw" priority /></div>
    <dialog ref={help} className="modal">
      <div className="modal-box">
        <button className="btn btn-sm btn-circle btn-ghost absolute right-4 top-4" aria-label="Close" onClick={() => help.current?.close()}><X size={18}/></button>
        <h2 className="text-xl font-semibold">Password help</h2>
        <p className="mt-3">Ask your Atlas Home administrator to reset your staff password. Never share your password in chat.</p>
      </div>
      <form method="dialog" className="modal-backdrop"><button>Close dialog</button></form>
    </dialog>
  </main>;
}
