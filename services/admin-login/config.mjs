import { lstat, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

function resolvePath(value, from) {
  if (typeof value !== 'string' || !value.trim() || value.includes('\0') || /[\r\n]/.test(value)) {
    throw new Error('Invalid path in the admin login configuration.');
  }
  return value.startsWith('~/') ? join(homedir(), value.slice(2)) : resolve(from, value);
}

function port(value, name) {
  if (!Number.isInteger(value) || value < 1024 || value > 65535) throw new Error(name + ' must be a port from 1024 to 65535.');
  return value;
}

export async function loadAdminConfig() {
  const home = process.env.XDG_CONFIG_HOME || join(homedir(), '.config');
  const configPath = resolvePath(process.env.MARKET_ADMIN_CONFIG || join(home, 'market-insights', 'admin-login.json'), process.cwd());
  const config = JSON.parse(await readFile(configPath, 'utf8'));
  if (typeof config.sshTarget !== 'string' || !/^[A-Za-z0-9_][A-Za-z0-9_.@-]*$/.test(config.sshTarget)) {
    throw new Error('sshTarget must be an SSH host alias or user@host.');
  }
  if (typeof config.remoteApiSocket !== 'string' || !/^\/[^:\r\n\0]+$/.test(config.remoteApiSocket)) {
    throw new Error('remoteApiSocket must be an absolute path on the server.');
  }
  return {
    configPath,
    sshTarget: config.sshTarget,
    sshConfigFile: config.sshConfigFile && resolvePath(config.sshConfigFile, dirname(configPath)),
    remoteApiSocket: config.remoteApiSocket,
    remoteVerificationPort: port(config.remoteVerificationPort ?? 15972, 'remoteVerificationPort'),
    localPort: port(config.localPort ?? 8765, 'localPort'),
    verificationKeyFile: resolvePath(config.verificationKeyFile || 'login-key', dirname(configPath)),
  };
}

export async function readVerificationKey(path) {
  const details = await lstat(path);
  if (!details.isFile() || details.uid !== process.getuid() || (details.mode & 0o077)) {
    throw new Error('The verification key must be an owner-only file.');
  }
  const key = (await readFile(path, 'utf8')).trim();
  if (!/^[A-Za-z0-9_-]{32,128}$/.test(key)) throw new Error('Invalid verification key format.');
  return key;
}
