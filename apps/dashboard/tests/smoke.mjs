import { chromium, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { readFileSync } from 'node:fs';

const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', () => errors.push('Page error'));
  page.on('response', r => { if (r.status() >= 400) console.log(r.status(), new URL(r.url()).pathname); });
  await page.goto('http://127.0.0.1:3000/');
  const signIn = page.getByRole('button', {name:'Sign in', exact:true});
  await expect(signIn).toBeEnabled({timeout:15000});
  mkdirSync('.local', {recursive:true});
  for (const [width,height] of [[1440,900],[390,844],[320,670]]) {
    await page.setViewportSize({ width, height });
    await page.waitForLoadState('networkidle');
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all([...document.images].map(img => img.decode()));
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    expect(await page.locator('.art img').evaluate(img => img.naturalWidth)).toBeGreaterThan(300);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await page.screenshot({path:'.local/login-' + width + '.png',fullPage:true,animations:'disabled'});
  }
  await page.getByText('Forgot password?').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByLabel('Show password').click();
  await expect(page.locator('#password')).toHaveAttribute('type','text');
  await page.getByLabel('Hide password').click();
  await page.setViewportSize({width:1280,height:800});
  if (process.argv.includes('--auth')) {
    const { AGENT_EMAIL, AGENT_PASSWORD, SUPABASE_URL } = parseEnv(readFileSync('.env','utf8'));
    if (!AGENT_PASSWORD || !AGENT_EMAIL) throw Error('Missing local test account');
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      return url.origin === SUPABASE_URL || url.origin === 'http://127.0.0.1:3000' ? route.continue() : route.abort();
    });
    await page.locator('#email').fill(AGENT_EMAIL);
    await page.locator('#password').fill(AGENT_PASSWORD);
    await signIn.click();
    await expect(page.getByRole('heading',{name:'Inbox'})).toBeVisible({timeout:12000});
    if (process.argv.includes('--live')) {
      await expect(page.locator('.connection')).toHaveText('Live', { timeout: 20000 });
      console.log('Supabase confirmed the live inbox subscription');
    }
    await page.reload();
    await expect(page.getByRole('button',{name:'Refresh'})).toBeEnabled({timeout:10000});
    await expect(page.locator('.alert-error')).toHaveCount(0);
    await page.getByRole('button',{name:'Sign out'}).click();
    await expect(signIn).toBeEnabled({timeout:10000});
    await page.reload();
    await expect(signIn).toBeEnabled({timeout:10000});
    console.log('Staff login, inbox, session restore and sign-out passed');
  }
  expect(errors).toEqual([]);
  console.log('Layout, password visibility and help passed');
} finally { await browser.close(); }
