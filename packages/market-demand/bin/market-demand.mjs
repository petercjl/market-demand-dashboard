#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { apiConfig, apiClient, CliError, query } from '../lib/query.mjs';
import { manifest, identity, source, manageSkill, checkUpdate, installUpdate, notifyUpdate } from '../lib/maintenance.mjs';

function usage(command) {
  if (!command) return { ...manifest, usage: 'market-demand <command> [options]' };
  return { usage: 'market-demand ' + command + ' [options]', ...manifest.commandContracts[command] };
}

async function main(args) {
  if (!args.length || args[0] === '--help') return { command: 'help', ...usage() };
  const first = args.shift();
  const command = first === '--version' ? 'version' : ['skill', 'update'].includes(first) ? first + ' ' + args.shift() : first;
  const contract = manifest.commandContracts[command];
  if (!contract) throw new CliError('INVALID_COMMAND', '未知命令。使用 --help 查看帮助。');
  let options;
  try {
    options = parseArgs({ args, options: Object.fromEntries(Object.entries(contract.options).map(([flag, spec]) =>
      [flag.slice(2), { type: spec.type, multiple: Boolean(spec.repeatable) }])), allowPositionals: false }).values;
  } catch {
    throw new CliError('INVALID_INPUT', '命令参数无效。使用命令的 --help 查看参数。');
  }
  if (options.help) return { command, data: usage(command) };
  if (command === 'version') return { command, ...identity };
  if (command === 'capabilities') return { command, ...manifest };
  if (command === 'install-notice') return { command, message: '安装需包含 CLI 与伴生 Skill。请参阅随包提供的 INSTALL.md。' };
  if (command === 'doctor') {
    const { minDate, maxDate } = (await query('dates', {}, apiClient(apiConfig()))).data;
    return { command, ...identity, node: process.version, source: 'ready', minDate, maxDate };
  }
  if (command === 'skill source') return { command, ...source(options) };
  if (first === 'skill') return { command, ...await manageSkill(command.split(' ')[1], options) };
  if (command === 'update check') return { command, ...await checkUpdate() };
  if (command === 'update install') return { command, ...await installUpdate(options) };
  const result = await query(command, options, apiClient(apiConfig()));
  return { command, ...result, updateNotice: await notifyUpdate() };
}

const args = process.argv.slice(2);
try {
  const { updateNotice, ...result } = await main([...args]);
  if (updateNotice) console.error(updateNotice);
  if (result.message && !args.includes('--json')) console.log(result.message);
  else if (args[0] === '--version' && !args.includes('--json')) console.log(result.version);
  else console.log(JSON.stringify({ schemaVersion: 1, ok: true, ...result }, null, 2));
} catch (error) {
  const issue = { code: error instanceof CliError ? error.code : 'INTERNAL_ERROR',
    message: error instanceof CliError ? error.message : '命令执行失败。请检查本机配置及目标目录权限。' };
  if (args.includes('--json')) console.log(JSON.stringify({ schemaVersion: 1, ok: false, error: issue }));
  else console.error(issue.code + ' ' + issue.message);
  process.exitCode = 1;
}
