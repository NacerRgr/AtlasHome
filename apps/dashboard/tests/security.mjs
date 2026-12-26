import { chromium, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

const env = parseEnv(readFileSync('.env','utf8'));
const base = 'http://127.0.0.1:3000';
const browser = await chromium.launch({channel:'chrome'});
try {
  const page = await browser.newPage();
  const response = await page.goto(base);
  const headers = response.headers();
  expect(headers['x-frame-options']).toBe('DENY');
  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(headers['referrer-policy']).toBe('no-referrer');
  expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
  const login = page.getByRole('button',{name:'Sign in',exact:true});
  await expect(login).toBeEnabled();
  await page.locator('#email').fill(env.AGENT_EMAIL);
  await page.locator('#password').fill(env.AGENT_PASSWORD);
  await login.click();
  await expect(page.getByRole('heading',{name:'Inbox'})).toBeVisible({timeout:15000});
  await page.evaluate(()=>sessionStorage.setItem('atlas-activity',String(Date.now()-31*60000)));
  await page.reload();
  await expect(page.getByText('Signed out after 30 minutes of inactivity.')).toBeVisible({timeout:12000});
  await expect(page.locator('.inbox')).toHaveCount(0);
  await expect(login).toBeEnabled();
  console.log('Response headers and idle sign-out passed.');
} finally { await browser.close(); }
