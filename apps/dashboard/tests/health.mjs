import { chromium, expect } from '@playwright/test';
import { mkdirSync,readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { createClient } from '@supabase/supabase-js';

const e=parseEnv(readFileSync('.env','utf8'));
const url='http://127.0.0.1:3000/';
const db=createClient(e.SUPABASE_URL,e.SUPABASE_PUBLISHABLE_KEY);
const {data}=await db.auth.signInWithPassword({email:e.AGENT_EMAIL,password:e.AGENT_PASSWORD});
expect((await fetch(url+'api/health')).status).toBe(401);
expect((await fetch(url+'api/health',{headers:{Authorization:'Bearer '+data.session.access_token}})).status).toBe(403);
const browser=await chromium.launch({channel:'chrome'});
try {
  const page=await browser.newPage();
  const button=name=>page.getByRole('button',{name,exact:true});
  await page.goto(url);
  await expect(button('Sign in')).toBeEnabled();
  await page.locator('#email').fill(e.ADMIN_EMAIL);
  await page.locator('#password').fill(e.ADMIN_PASSWORD);
  await button('Sign in').click();
  const response=page.waitForResponse(url+'api/health');
  await button('Health').click({timeout:15000});
  const result=await response;
  expect(result.status()).toBe(200);
  const snapshot=await result.json();
  if ([e.SUPABASE_SECRET_KEY,e.WHATSAPP_ACCESS_TOKEN].some(v=>v&&JSON.stringify(snapshot).includes(v))) throw Error('Secret in health output');
  console.log(snapshot.checks.map(c=>[c.name,c.state,c.ms]));
  await expect(page.locator('.health-list li')).toHaveCount(7);
  mkdirSync('.local',{recursive:true});
  for (const width of [1280,390,320]) {
    await page.setViewportSize({width,height:900});
    await page.evaluate(()=>document.fonts.ready);
    expect(await page.evaluate(()=>[document.documentElement,...document.querySelectorAll('.health,header,header nav')].every(el=>el.scrollWidth<=el.clientWidth+1))).toBe(true);
    await page.screenshot({path:'.local/health-'+width+'.png',mask:[page.locator('.account')]});
  }
  await page.route('**/api/health',r=>r.fulfill({status:503,json:{}}),{times:1});
  await button('Refresh').click();
  await expect(page.locator('.health [role=alert]')).toBeVisible();
  await expect(page.locator('.health-list')).toHaveCount(0);
  await button('Refresh').click();
  await expect(page.locator('.health-list li')).toHaveCount(7,{timeout:15000});
  console.log('Access, responsive layouts, stale result removal and recovery passed');
} finally { await browser.close(); }
