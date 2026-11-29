import { readFile } from 'node:fs/promises';
import { identity, manifest, source } from './maintenance.mjs';
import { join } from 'node:path';

const skill = source({});
const metadata = JSON.parse(await readFile(join(skill.path, 'package.json'), 'utf8'));
const instructions = await readFile(join(skill.path, 'SKILL.md'), 'utf8');
if (metadata.owner !== identity.package || metadata.version !== identity.version || manifest.version !== identity.version ||
    manifest.package !== identity.package || !manifest.skills.includes(metadata.name) ||
    !instructions.startsWith('---\nname: ' + metadata.name + '\n')) {
  throw Error('Package, manifest and bundled Skill identity must match.');
}
