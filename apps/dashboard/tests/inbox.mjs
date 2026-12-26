import { chromium, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

const browser = await chromium.launch({channel:'chrome'});
try {
  const page = await browser.newPage({ viewport: {width:1366,height:850} });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const user = { id:randomUUID(),email:'lina@example.com',role:'authenticated' };
  const makeMessage = (sender,body,ago) => ({
    id:randomUUID(),sender,body,provider_id:'wamid.test',created_at:new Date(Date.now()-ago*60000).toISOString(),
  });
  const thread = messages => ({
    id:randomUUID(), state:'WAITING_FOR_AGENT', version:1, assignee:null, messages,
  });
  const active = thread([
    makeMessage('customer','Is the blue mug available in a set of four?',2),
    makeMessage('ai','Your request is in the support queue. Automatic replies are paused.',4),
    makeMessage('customer','Could I speak to a person?',5),
    makeMessage('ai','Blue ceramic mug · 95 MAD · In stock',7),
    makeMessage('customer','Hi, how much is the blue mug?',8),
  ]);
  let chats = [active, thread([makeMessage('customer','Bonjour, je voudrais parler à un conseiller.',15)])];
  let sends=0;
  let fail=true;
  const token = ['{}', JSON.stringify({sub:user.id,role:'authenticated',exp:Math.floor(Date.now()/1000)+3600}), 'fake']
    .map(x=>Buffer.from(x).toString('base64url')).join('.');
  let pushMessage;
  await page.routeWebSocket(/realtime/, ws => {
    ws.onMessage(raw => {
      const [join, ref, topic, event, payload] = JSON.parse(raw.toString());
      if (event !== 'phx_join') return;
      const bindings = payload.config.postgres_changes.map((binding, i) => ({...binding, id:i+1}));
      ws.send(JSON.stringify([join,ref,topic,'phx_reply',{status:'ok',response:{postgres_changes:bindings}}]));
      pushMessage = () => ws.send(JSON.stringify([join,null,topic,'postgres_changes',{
        ids:[1],data:{type:'INSERT',schema:'public',table:'messages',columns:[],record:{},old_record:{}},
      }]));
    });
  });
  await page.route('**/*',async route=>{
    const req=route.request();
    const url=new URL(req.url());
    const path=url.pathname;
    const json=data=>route.fulfill({json:data});
    if (path==='/api/reply') {
      const payload=req.postDataJSON();
      expect(payload.sourceId).toBe(active.messages[0].id);
      expect(payload.body).toBe('Yes, we have four available.');
      if(fail){fail=false;return route.fulfill({status:409,json:{error:'Please check ownership.'}});}
      sends++;
      active.messages.unshift(makeMessage('agent',payload.body,0));
      return json({accepted:true});
    }
    if(url.origin==='http://127.0.0.1:3000') return route.continue();
    if(path==='/auth/v1/token') return json({access_token:token,expires_in:3600,refresh_token:'fake',token_type:'bearer',user});
    if(path.endsWith('current_staff_role'))return json('agent');
    if(path.endsWith('/conversations'))return json(chats);
    if(path.endsWith('transition_conversation')){
      const {destination,expected_version,thread_id}=req.postDataJSON();
      expect(thread_id).toBe(active.id);
      expect(expected_version).toBe(active.version);
      active.version++;
      active.state=destination;
      active.assignee=destination==='HUMAN_ACTIVE'?user.id:null;
      if(destination==='AI_ACTIVE') chats=chats.slice(1);
      return json(active.version);
    }
    return route.abort();
  });
  await page.goto('http://127.0.0.1:3000/');
  await page.locator('#email').fill(user.email);
  await page.locator('#password').fill('fake');
  const button=name=>page.getByRole('button',{name,exact:true});
  await button('Sign in').click();
  await expect(page.getByText('Live',{exact:true})).toBeVisible();
  await expect(page.locator('.thread')).toHaveCount(2);
  const incoming = active.messages.shift();
  pushMessage();
  await expect(page.locator('.thread').first()).not.toContainText(incoming.body, {timeout:2500});
  active.messages.unshift(incoming);
  pushMessage();
  await expect(page.locator('.thread').first()).toContainText(incoming.body, {timeout:2500});
  await page.locator('.thread').first().click({timeout:10000});
  await expect(page.getByRole('textbox')).toHaveCount(0);
  await button('Take over').click();
  const box=page.getByRole('textbox',{name:'WhatsApp reply'});
  await expect(box).toBeVisible();
  await button('Mine').click();
  await expect(page.locator('.thread')).toHaveCount(1);
  await button('All').click();
  await page.locator('.thread').first().click();
  await box.fill('Yes, we have four available.');
  mkdirSync('.local',{recursive:true});
  for (const [width,height] of [[1366,850],[390,844],[320,680]]) {
    await page.setViewportSize({width,height});
    await page.screenshot({path:'.local/inbox-'+width+'.png',animations:'disabled'});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
    await expect(button('Send')).toBeInViewport();
  }
  await button('Send').click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(box).toHaveValue('Yes, we have four available.');
  await button('Send').click();
  await expect(page.getByText('Waiting for the next customer message.')).toBeVisible();
  await page.locator('.thread-header').getByRole('button',{name:'Resume AI'}).click();
  await button('Cancel').click();
  expect(active.state).toBe('HUMAN_ACTIVE');
  await page.locator('.thread-header').getByRole('button',{name:'Resume AI'}).click();
  await page.getByRole('dialog').getByText('Resume AI',{exact:true}).click();
  await expect(page.getByText(/AI resumed/)).toBeVisible();
  await expect(page.locator('.thread')).toHaveCount(1);
  expect(active.state).toBe('AI_ACTIVE');
  expect(sends).toBe(1);
  expect(errors).toEqual([]);
  console.log('Mock browser checks passed: filters, claim, draft recovery, send, resume and mobile layout.');
} finally { await browser.close(); }
