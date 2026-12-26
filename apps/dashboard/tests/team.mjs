// Run from the repository root. Uses a disposable Auth account and sends no email.
import { chromium, expect } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

const e = parseEnv(readFileSync('.env', 'utf8'));
const url = 'http://127.0.0.1:3000/';
const db = () => createClient(e.SUPABASE_URL, e.SUPABASE_PUBLISHABLE_KEY, {auth:{persistSession:false}});
const owner = db();
const admin = createClient(e.SUPABASE_URL, e.SUPABASE_SECRET_KEY).auth.admin;
async function login(client, email, password) {
  const {data, error} = await client.auth.signInWithPassword({email,password});
  if (error) throw Error('Login failed');
  return data.session;
}
async function status(session, body = {action:'list'}) {
  const res = await fetch(url+'api/team', {method:'POST', headers:{Authorization:'Bearer '+session.access_token,
    'Content-Type':'application/json'},body:JSON.stringify(body)});
  return res.status;
}
const session = await login(owner, e.ADMIN_EMAIL, e.ADMIN_PASSWORD);
expect(await status(session)).toBe(200);
expect(await status(session,{action:'role',id:session.user.id,role:'disabled'})).toBe(403);
expect(await status(await login(db(),e.AGENT_EMAIL,e.AGENT_PASSWORD))).toBe(403);
console.log('Admin, agent and self-change checks passed');
const browser = await chromium.launch({channel:'chrome'});
let target;
try {
  const email = 'team-check-'+randomUUID()+'@example.com';
  const {data,error} = await admin.generateLink({type:'invite',email});
  if (error) throw Error('Cannot create disposable invite');
  target = data.user.id;
  const grant = await owner.rpc('set_staff_role',{target,new_role:'agent'});
  expect(grant.error).toBeNull();
  const temp = db();
  const verified = await temp.auth.verifyOtp({token_hash:data.properties.hashed_token,type:'invite'});
  if (verified.error) throw Error('Invite verification failed');
  const tokens = verified.data.session;
  const invite = await browser.newPage();
  const hash = new URLSearchParams({type:'invite',access_token:tokens.access_token,refresh_token:tokens.refresh_token,
    token_type:'bearer',expires_in:String(tokens.expires_in)});
  await invite.goto(url+'#'+hash).catch(()=>{throw Error('Invite navigation failed')});
  await expect(invite.getByRole('heading',{name:'Join Atlas Home'})).toBeVisible();
  await invite.locator('#password').fill(randomUUID()+'A9!');
  await invite.getByText('Set password and open inbox').click();
  await expect(invite.getByRole('heading',{name:'Inbox'})).toBeVisible();
  await expect(invite.getByRole('button',{name:'Team'})).toHaveCount(0);
  await invite.close();
  console.log('Invite acceptance and password setup passed');

  const page = await browser.newPage();
  page.on('dialog', dialog => dialog.accept());
  await page.goto(url);
  await expect(page.getByRole('button',{name:'Sign in',exact:true})).toBeEnabled();
  await page.locator('#email').fill(e.ADMIN_EMAIL);
  await page.locator('#password').fill(e.ADMIN_PASSWORD);
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await page.getByRole('button',{name:'Team'}).click();
  await expect(page.getByLabel('Access for '+e.ADMIN_EMAIL)).toBeDisabled();
  const select = page.getByLabel('Access for '+email);
  for (const width of [1280,375]) {
    await page.setViewportSize({width,height:800});
    expect(await page.locator('.team').evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
  }
  for(const role of ['admin','agent','disabled','agent']) {
    await select.selectOption(role);
    await expect(select).toHaveValue(role,{timeout:12000});
    await expect(select).toBeEnabled();
    const actual = await temp.rpc('current_staff_role');
    expect(actual.error).toBeNull();
    expect(actual.data).toBe(role==='disabled'?null:role);
  }
  console.log('Team layout, promotion, demotion, disabling and restoring passed');
} finally {
  await browser.close();
  if (target) {
    const removed = await owner.rpc('set_staff_role',{target,new_role:null});
    expect(removed.error).toBeNull();
    expect((await admin.deleteUser(target)).error).toBeNull();
    console.log('Disposable account removed');
  }
}
