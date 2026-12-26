// Look for exact private values without printing them or reading ignored files.
import { readFileSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { parseEnv } from 'node:util';
import assert from 'node:assert/strict';

const env = parseEnv(readFileSync('.env','utf8'));
const keys = ['SUPABASE_SECRET_KEY','WHATSAPP_ACCESS_TOKEN','META_APP_SECRET',
  'WHATSAPP_VERIFY_TOKEN','N8N_ENCRYPTION_KEY','AGENT_PASSWORD','ADMIN_PASSWORD'];
const git = (...args) => execFileSync('git',args,{encoding:'utf8'});
assert.equal(git('check-ignore','.env').trim(),'.env');
assert.equal(git('ls-files','.env'),'');
assert.equal(statSync('.env').mode & 0o077,0);
const files = git('ls-files','--cached','--others','--exclude-standard','-z').split('\0').filter(Boolean);
const secrets = keys.map(k=>env[k]).filter(Boolean);
assert.ok(secrets.length>0);
for (const path of files) {
  const data = readFileSync(path);
  if (secrets.some(value=>data.includes(value))) throw Error('Private value in '+path);
}
console.log('Local .env permissions, Git exclusions and private-value checks passed.');
