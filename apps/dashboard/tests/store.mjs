import { chromium, expect } from '@playwright/test';
import { readFileSync, mkdirSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { createClient } from '@supabase/supabase-js';

const e = parseEnv(readFileSync('.env','utf8'));
const url = 'http://127.0.0.1:3000/';
const db = createClient(e.SUPABASE_URL,e.SUPABASE_PUBLISHABLE_KEY);
const { data } = await db.auth.signInWithPassword({email:e.AGENT_EMAIL,password:e.AGENT_PASSWORD});
async function post(token,body) {
  return fetch(url+'api/store',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});
}
expect((await post(data.session.access_token,{action:'list'})).status).toBe(403);
expect((await post(data.session.access_token,{action:'create',kind:'product'})).status).toBe(403);
const browser = await chromium.launch({channel:'chrome'});
try {
  const page = await browser.newPage();
  const button = name => page.getByRole('button',{name,exact:true});
  await page.goto(url);
  await expect(button('Sign in')).toBeEnabled();
  await page.locator('#email').fill(e.ADMIN_EMAIL);
  await page.locator('#password').fill(e.ADMIN_PASSWORD);
  await button('Sign in').click();
  await button('Store').click({timeout:15000});
  mkdirSync('.local',{recursive:true});
  for (const [tab,add] of [['Products','Add product'],['Knowledge base','Add article']]) {
    await button(tab).click();
    await expect(button(add)).toBeEnabled();
    await expect(page.locator('.store [role=alert]')).toHaveCount(0);
    for(const width of [1280,390,320]) {
      await page.setViewportSize({width,height:820});
      await page.evaluate(()=>document.fonts.ready);
      expect(await page.evaluate(()=>[document.documentElement,...document.querySelectorAll('.store,.store-list')].every(el=>el.scrollWidth<=el.clientWidth+1))).toBe(true);
      await page.screenshot({path:'.local/store-'+tab+'-'+width+'.png',mask:[page.locator('.account')]});
      await button(add).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      expect(await page.locator('.store-form').evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
      await button('Cancel').click();
    }
  }
  console.log('Agent denied, admin catalog loaded, desktop and mobile forms passed');
  await page.setViewportSize({width:1280,height:850});
  if(process.argv.includes('--fixtures')) {
    // Opt-in writes to an isolated test store. Never update an existing fixture.
    page.on('dialog',d=>d.accept());
    const fill = (name,value)=>page.locator('.store-form [name="'+name+'"]').fill(value);
    async function save(label) {
      const pending=page.waitForResponse(r=>r.url()===url+'api/store' && r.request().postDataJSON().action!=='list');
      await button(label).click();
      const response=await pending;
      if(!response.ok()) throw Error((await response.json()).error);
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(button('Refresh store')).toBeEnabled();
    }
    await button('Products').click();
    await button('Add product').click();
    await fill('sku','CHECK-4CF701');
    await fill('name','Fixture ceramic vase');
    await fill('price_mad','75.50');
    await fill('quantity','3');
    await save('Save product');
    await button('Edit CHECK-4CF701').click();
    await fill('quantity','0');
    await save('Save product');
    await expect(page.locator('.store-list li').filter({hasText:'CHECK-4CF701'})).toContainText('Out of stock');
    await button('Archive CHECK-4CF701').click();
    await expect(button('Archive CHECK-4CF701')).toHaveCount(0);
    await page.getByLabel('Visibility').selectOption('archived');
    await button('Restore CHECK-4CF701').click();
    await expect(button('Restore CHECK-4CF701')).toHaveCount(0);
    console.log('Product create, edit, archive and restore passed');
    await button('Knowledge base').click();
    await button('Add article').click();
    await fill('source_id','AH-99');
    await fill('question','Do you offer gift wrapping?');
    await fill('answer','Gift wrapping costs 5 MAD.');
    await save('Save and index');
    await button('Edit AH-99 · English').click();
    await fill('answer','Gift wrapping costs 8 MAD.');
    await save('Save and index');
    await expect(page.getByText('Gift wrapping costs 8 MAD.')).toBeVisible();
    console.log('Knowledge creation and reindexing passed');
  }
} finally { await browser.close(); }
