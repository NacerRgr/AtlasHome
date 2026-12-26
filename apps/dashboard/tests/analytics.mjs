import { chromium, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

const env = parseEnv(readFileSync('.env','utf8'));
const browser = await chromium.launch({channel:'chrome'});
try {
  for (const role of ['ADMIN','AGENT']) {
    const page = await browser.newPage();
    await page.goto('http://127.0.0.1:3000/');
    const login = page.getByRole('button',{name:'Sign in',exact:true});
    await expect(login).toBeEnabled();
    await page.locator('#email').fill(env[role+'_EMAIL']);
    await page.locator('#password').fill(env[role+'_PASSWORD']);
    await login.click();
    await expect(page.getByRole('heading',{name:'Inbox'})).toBeVisible({timeout:15000});
    const analytics = page.getByRole('button',{name:'Analytics',exact:true});
    if (role === 'AGENT') {
      await expect(analytics).toHaveCount(0);
      console.log('Agent access hidden');
      continue;
    }
    await analytics.click();
    for (const period of [7,30]) {
      await page.getByLabel('Reporting period').selectOption(String(period));
      const bars = page.locator('.plot button');
      await expect(bars).toHaveCount(period,{timeout:10000});
      const stats = await page.locator('.analytics strong').allTextContents();
      console.log(period,stats);
      for (const width of [1280,390,320]) {
        await page.setViewportSize({width,height:900});
        await page.evaluate(()=>document.fonts.ready);
        expect(await page.evaluate(()=>[document.documentElement,...document.querySelectorAll('.analytics,.report-card')].every(el=>el.scrollWidth<=el.clientWidth+1))).toBe(true);
        if(period===7) await page.screenshot({path:'.local/analytics-'+width+'.png',mask:[page.locator('.account')]});
      }
      await bars.last().click();
      await expect(page.locator('.chart-detail')).toContainText('received');
    }
    await page.getByRole('button',{name:'Inbox',exact:true}).click();
    await expect(page.getByRole('heading',{name:'Inbox'})).toBeVisible();
    await page.close();
  }
} finally { await browser.close(); }
