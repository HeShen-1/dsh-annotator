import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
const hash = s => createHash('sha256').update(s).digest('hex');
const root = new URL('../', import.meta.url);
const pins = JSON.parse(await readFile(new URL('config/host-pins.json', root), 'utf8'));
// Line endings must not change BUILD_ID: a Windows checkout has CRLF and the Linux
// CI checkout has LF, and CI asserts `git diff --exit-code -- lib/` after rebuilding.
const normalize = s => s.replace(/\r\n/g, '\n');
const inputs = [];
for (const name of ['capture', 'adapter', 'live', 'composer', 'panel']) inputs.push(normalize(await readFile(new URL(`src/client/${name}.mjs`, root), 'utf8')));
const devScript = normalize(await readFile(new URL('dev/annotator.js', root), 'utf8'));
const buildId = hash(inputs.join('\n') + devScript + JSON.stringify(pins));
const body = inputs.map(s => s.replace(/^export /gm, '')).join('\n');
const bundle = `window.__ModuleLoader__.load({id:"dsh-annotator",factory:(require)=>{\n"use strict";\nconst React=require("react");\nconst ORIGINAL=require("@deepseek-ai/cordis").symbols.original;\nconst BUILD_ID=${JSON.stringify(buildId)};\nconst PINS=${JSON.stringify(pins)};\n${body}\nreturn {apply,inject};\n}});\n`;
await mkdir(new URL('lib/', root), { recursive: true });
await writeFile(new URL('lib/client.js', root), bundle);
await writeFile(new URL('lib/compatibility.json', root), JSON.stringify({ ...pins, buildId, clientSha256: hash(bundle) }, null, 2) + '\n');
console.log(JSON.stringify({ buildId, clientSha256: hash(bundle) }));
