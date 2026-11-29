import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { cp, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { CliError } from './query.mjs';

const exec = promisify(execFile);
const root = fileURLToPath(new URL('../', import.meta.url));
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
export const manifest = JSON.parse(readFileSync(join(root, 'capabilities.json'), 'utf8'));
export const identity = { name: 'market-demand', package: pkg.name, version: pkg.version };
const sourcePath = join(root, 'skills', identity.name);
const runtimeEntry = join(root, 'bin', 'market-demand.mjs');
const receiptName = '.market-demand-install.json';
const packageEntries = ['package.json', 'capabilities.json', 'adapters', 'bin', 'lib', 'skills', 'INSTALL.md', 'UPDATE.md'];
const registry = 'https://registry.npmjs.org/' + encodeURIComponent(pkg.name) + '/latest';

function invalid(code, message) {
  throw new CliError(code, message);
}

export function source(options) {
  if (options.name && options.name !== identity.name) invalid('UNKNOWN_SKILL', '找不到指定的伴生 Skill。');
  if (options.all && options.name) invalid('INVALID_INPUT', '请使用 --all 或 --name。');
  const item = { ...identity, path: sourcePath, runtimeEntry };
  return options.all ? { items: [{ ok: true, ...item }], complete: true } : item;
}

function targetOptions({ 'target-dir': path, agent, name }) {
  source({ name });
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(agent ?? '') || !path || !isAbsolute(path) || basename(resolve(path)) !== identity.name) {
    invalid('TARGET_REQUIRED', '请提供 Agent 名称和以 market-demand 结尾的绝对 Skill 目录。');
  }
  return { path: resolve(path), agent };
}

async function info(path) {
  return lstat(path).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
}

async function inventory(path) {
  const result = {};
  const unsafe = [];
  async function visit(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const full = join(directory, entry.name);
      const key = relative(path, full).split(sep).join('/');
      if (key === receiptName) continue;
      if (entry.isDirectory()) {
        result[key + '/'] = 'directory';
        await visit(full);
      } else if (entry.isFile() && (await lstat(full)).nlink === 1) {
        result[key] = createHash('sha256').update(await readFile(full)).digest('hex');
      } else unsafe.push(key);
    }
  }
  await visit(path);
  return { files: result, unsafe };
}

async function status(target) {
  const stat = await info(target.path);
  const result = { ...identity, target: target.path, agent: target.agent,
    installed: Boolean(stat), managed: false, current: false, edited: false,
    verification: { algorithm: 'sha256', verified: false }, recovery: { required: false } };
  if (!stat?.isDirectory()) return result;
  const receiptFile = join(target.path, receiptName);
  const receiptStat = await info(receiptFile);
  if (!receiptStat?.isFile() || receiptStat.nlink !== 1) return result;
  let receipt;
  try { receipt = JSON.parse(await readFile(receiptFile, 'utf8')); } catch { return result; }
  if (receipt?.package !== pkg.name || receipt.agent !== target.agent || typeof receipt.version !== 'string' ||
      !receipt.files || typeof receipt.files !== 'object') return result;
  const { files, unsafe } = await inventory(target.path);
  const edited = unsafe.length > 0 || Object.entries(files).some(([path, hash]) => receipt.files[path] !== hash);
  const verified = !edited && Object.keys(files).length === Object.keys(receipt.files).length;
  return { ...result, managed: true, edited, current: verified && receipt.version === pkg.version,
    installedVersion: receipt.version, verification: { algorithm: 'sha256', verified },
    runtimeEntry: join(target.path, '.runtime', 'bin', 'market-demand.mjs') };
}

export async function manageSkill(action, options) {
  const target = targetOptions(options);
  const parent = dirname(target.path);
  const lockPath = join(parent, '.market-demand-lock');
  if (action === 'status') {
    const result = await status(target);
    if (await info(lockPath)) result.recovery = { required: true, path: lockPath };
    return result;
  }
  await mkdir(parent, { recursive: true });
  const actual = join(await realpath(parent), basename(target.path));
  const actualRoot = await realpath(root);
  if (actual === actualRoot || actual.startsWith(actualRoot + sep) || actualRoot.startsWith(actual + sep)) {
    invalid('UNSAFE_TARGET', '请选择包目录之外的 Agent Skill 目录。');
  }
  await mkdir(lockPath).catch(error => {
    if (error.code === 'EEXIST') invalid('TARGET_BUSY', '已有安装在进行，或前次安装需要恢复。请查看 skill status。');
    throw error;
  });
  let staged;
  try {
    const previous = await status(target);
    if (previous.installed && (!previous.managed || previous.edited)) {
      invalid('TARGET_CONFLICT', '目标目录包含未托管或已编辑的文件。请保留原目录并检查安装状态。');
    }
    if (previous.installedVersion && newer(previous.installedVersion)) {
      invalid('NEWER_INSTALLATION', '目标已有更新版本，请使用该版本的运行时。');
    }
    if (previous.current) return previous;
    staged = await mkdtemp(join(parent, '.market-demand-stage-'));
    const candidate = join(staged, identity.name);
    await cp(sourcePath, candidate, { recursive: true, errorOnExist: true, force: false });
    const runtime = join(candidate, '.runtime');
    await mkdir(runtime);
    for (const entry of packageEntries) {
      await cp(join(root, entry), join(runtime, entry), { recursive: true, errorOnExist: true, force: false });
    }
    const { files, unsafe } = await inventory(candidate);
    if (unsafe.length) invalid('UNSAFE_PACKAGE', '包中存在无法校验的 Skill 文件。');
    await writeFile(join(candidate, receiptName), JSON.stringify({ ...identity, agent: target.agent, files }, null, 2) + '\n',
      { flag: 'wx' });
    let backup;
    if (previous.installed) {
      backup = await mkdtemp(join(parent, '.market-demand-backup-'));
      await rename(target.path, join(backup, identity.name));
    }
    try {
      await rename(candidate, target.path);
    } catch (error) {
      if (backup) await rename(join(backup, identity.name), target.path);
      throw error;
    }
    return { ...await status(target), ...(backup && { backup }) };
  } finally {
    if (staged) await rm(staged, { recursive: true, force: true });
    await rmdir(lockPath);
  }
}

async function latest(timeout) {
  try {
    const response = await fetch(registry, { signal: AbortSignal.timeout(timeout), redirect: 'error' });
    if (response.status === 404) return { state: 'unpublished' };
    if (response.ok) {
      const { name, version } = await response.json();
      if (name === pkg.name && /^\d+\.\d+\.\d+$/.test(version)) return { state: 'available', latestVersion: version };
    }
  } catch {
    return { state: 'unavailable' };
  }
  return { state: 'unavailable' };
}

function newer(version) {
  const current = pkg.version.split(/[.-]/);
  for (const [index, component] of version.split('.').entries()) {
    const delta = Number(component) - Number(current[index]);
    if (delta) return delta > 0;
  }
  return current.length > 3;
}

export async function checkUpdate(timeout = 3000) {
  const result = await latest(timeout);
  return { ...identity, ...result, updateAvailable: Boolean(result.latestVersion && newer(result.latestVersion)) };
}

export async function installUpdate(options) {
  const target = targetOptions(options);
  const previous = await status(target);
  if (previous.installed && (!previous.managed || previous.edited)) {
    invalid('TARGET_CONFLICT', '目标目录包含未托管或已编辑的文件。');
  }
  const result = await checkUpdate();
  if (result.state !== 'available') {
    invalid('UPDATE_UNAVAILABLE', '暂无可从 npm 安装的版本，请检查发布或网络状态。');
  }
  if (!result.updateAvailable) return manageSkill('update', options);
  const staged = await mkdtemp(join(tmpdir(), 'market-demand-update-'));
  try {
    const npm = process.env.npm_execpath
      ? [process.execPath, [process.env.npm_execpath]]
      : ['npm', []];
    await exec(npm[0], [...npm[1], 'install', '--ignore-scripts', '--no-audit', '--no-fund',
      '--registry=https://registry.npmjs.org', '--prefix', staged, pkg.name + '@' + result.latestVersion], { timeout: 60_000 });
    const entry = join(staged, 'node_modules', pkg.name, 'bin', 'market-demand.mjs');
    const { stdout } = await exec(process.execPath, [entry, 'skill', 'update', '--agent', target.agent,
      '--target-dir', target.path, '--json'], { timeout: 30_000 });
    const installed = JSON.parse(stdout);
    if (!installed.current || installed.installedVersion !== result.latestVersion) throw Error('version verification');
    return installed;
  } catch {
    invalid('UPDATE_FAILED', '无法安装或校验 npm 更新，请查看目标 Skill 的状态。');
  } finally {
    await rm(staged, { recursive: true, force: true });
  }
}

export async function notifyUpdate() {
  if (process.env.MARKET_DEMAND_UPDATE_CHECK === '0') return;
  try {
    const directory = join(process.env.XDG_STATE_HOME || join(homedir(), '.local', 'state'), 'market-demand');
    await mkdir(directory, { recursive: true });
    const epoch = Math.floor(Date.now() / 86_400_000);
    const marker = join(directory, 'update-check-' + epoch);
    await writeFile(marker, '', { flag: 'wx', mode: 0o600 });
    const result = await checkUpdate(1000);
    if (result.updateAvailable) return 'market-demand ' + result.latestVersion + ' 可更新。请参阅 UPDATE.md。';
  } catch {
    // Advisory checks do not affect query results.
  }
}
