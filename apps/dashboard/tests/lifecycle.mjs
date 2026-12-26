import { chromium, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

const env = parseEnv(readFileSync('.env','utf8'));
const browser = await chromium.launch({channel:'chrome'});
try {
  for (const role of ['ADMIN','AGENT']) {
    const page = await browser.newPage({viewport:{width:role==='ADMIN'?1280:375,height:800}});
    const button = name => page.getByRole('button',{name,exact:true});
    const thread = page.locator('.thread');
    const chat = {id:'fixture',state:'WAITING_FOR_AGENT',version:1,assignee:null,inbound:[],messages:[]};
    let actor;
    page.on('response',async r=>{
      if(r.url().includes('/auth/v1/token')) actor=(await r.json()).user.id;
    });
    await page.route('**/rest/v1/conversations?*',async route=>{
      const response = await route.fetch();
      expect(response.ok()).toBe(true);
      await route.fulfill({json:[chat]});
    });
    await page.route('**/rest/v1/rpc/transition_conversation*',async route=>{
      const {thread_id,expected_version,destination}=route.request().postDataJSON();
      expect(thread_id).toBe(chat.id);
      expect(expected_version).toBe(chat.version);
      chat.state=destination;
      chat.assignee=destination==='HUMAN_ACTIVE'?actor:null;
      await route.fulfill({json:++chat.version});
    });
    async function confirm(name) {
      await button(name).click();
      await page.getByRole('dialog').getByRole('button',{name,exact:true}).click();
    }
    await page.goto('http://127.0.0.1:3000/');
    await expect(button('Sign in')).toBeEnabled();
    await page.locator('#email').fill(env[role+'_EMAIL']);
    await page.locator('#password').fill(env[role+'_PASSWORD']);
    await button('Sign in').click();
    await thread.click({timeout:15000});
    await button('Take over').click();
    await button('Resolve').click();
    await button('Cancel').click();
    expect(chat.version).toBe(2);
    await confirm('Return to queue');
    await expect(thread).toContainText('Waiting');
    await thread.click();
    await button('Take over').click();
    await confirm('Resolve');
    await expect(page.getByText(/Chat resolved/)).toBeVisible();
    await expect(thread).toHaveCount(0);
    if(role==='ADMIN'){
      await button('Resolved').click();
      await thread.click();
      await confirm('Close chat');
      await expect(page.getByText(/Chat archived/)).toBeVisible();
      await button('Closed').click();
      await thread.click();
      await expect(page.locator('.hint')).toContainText('Archived');
      await expect(page.locator('.composer')).toHaveCount(0);
    } else await expect(button('Closed')).toHaveCount(0);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth===innerWidth)).toBe(true);
    console.log(role,'lifecycle passed');
    await page.close();
  }
} finally { await browser.close(); }
