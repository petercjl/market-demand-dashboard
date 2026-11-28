import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadAdminConfig, readVerificationKey } from './config.mjs';

if (process.platform !== 'darwin') throw new Error('The admin login LaunchAgent requires macOS.');
if (Number(process.versions.node.split('.')[0]) < 22) throw new Error('Node.js 22 or newer is required.');
const config = await loadAdminConfig();
await readVerificationKey(config.verificationKeyFile);
const label = 'local.market-admin-login';
const directory = resolve(process.env.MARKET_ADMIN_LAUNCH_AGENTS_DIR || join(homedir(), 'Library', 'LaunchAgents'));
const target = join(directory, label + '.plist');
const xml = value => value.replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;',
})[character]);
const args = [process.execPath, fileURLToPath(new URL('./server.mjs', import.meta.url))];
const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${label}</string>
  <key>ProgramArguments</key><array>${args.map(arg => '<string>' + xml(arg) + '</string>').join('')}</array>
  <key>EnvironmentVariables</key><dict>
    <key>MARKET_ADMIN_CONFIG</key><string>${xml(config.configPath)}</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>5</integer>
</dict></plist>
`;

await mkdir(directory, { recursive: true });
execFileSync('/usr/bin/plutil', ['-lint', '-'], { input: plist, stdio: ['pipe', 'inherit', 'inherit'] });
await writeFile(target, plist, { flag: 'wx', mode: 0o600 });
console.log('Installed ' + target);
