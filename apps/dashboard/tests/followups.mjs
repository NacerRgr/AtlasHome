import { chromium, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

const env = parseEnv(readFileSync('.env','utf8'));
const browser = await chromium.launch({channel:'chrome'});
try {
  const page = await browser.newPage();
  let actor;
  const posts = [];
  let active = 0, peak = 0;
  page.on('response', async response => {
    if (response.url().includes('/auth/v1/token')) actor = (await response.json()).user.id;
  });
  const source = {id:'fixture',sender:'customer',provider_id:'wamid.test',body:'Hi',created_at:new Date().toISOString()};
  await page.route('**/rest/v1/conversations?*', async route => {
    const real = await route.fetch();
    expect(real.ok()).toBe(true);
    await route.fulfill({json:[{id:'demo-chat',state:'HUMAN_ACTIVE',version:2,assignee:actor,
      inbound:[source], messages:[{...source,sender:'agent',body:'Previous reply'}]}]});
  });
  await page.route('**/api/reply', async route => {
    posts.push(route.request().postDataJSON());
    peak = Math.max(peak, ++active);
    await new Promise(resolve => setTimeout(resolve, 400));
    active--;
    if (posts.length === 4) {
      await route.fulfill({status:202,json:{accepted:true,warning:'Receipt not confirmed. Do not resend.'}});
    } else await route.fulfill({json:{accepted:true}});
  });
  await page.goto('http://127.0.0.1:3000/');
  const login = page.getByRole('button',{name:'Sign in',exact:true});
  await expect(login).toBeEnabled();
  await page.locator('#email').fill(env.AGENT_EMAIL);
  await page.locator('#password').fill(env.AGENT_PASSWORD);
  await login.click();
  await page.locator('.thread').first().click({timeout:12000});
  const box = page.getByLabel('WhatsApp reply');
  await box.fill('First');
  await box.press('Enter');
  await box.fill('Second');
  await box.press('Shift+Enter');
  await box.pressSequentially('line');
  await box.press('Enter');
  await box.fill('First');
  await page.locator('.composer button').dblclick();
  await expect.poll(()=>posts.length).toBe(3);
  await expect(page.getByRole('button',{name:'Resume AI'})).toBeEnabled();
  expect(posts.map(p=>p.body)).toEqual(['First','Second\nline','First']);
  expect(new Set(posts.map(p=>p.requestId)).size).toBe(3);
  expect(peak).toBe(1);
  await expect(box).toBeEditable();
  await box.fill('Already accepted');
  await box.press('Enter');
  await box.fill('Still typing');
  await expect(page.getByText(/Do not resend/)).toBeVisible();
  await expect(box).toHaveValue('Still typing');
  expect(posts.length).toBe(4);
  console.log('Receipt warning preserved only the next draft.');
  console.log('Ordered sends, repeated text, double click, Shift+Enter and composer passed. No Meta calls.');
} finally { await browser.close(); }
