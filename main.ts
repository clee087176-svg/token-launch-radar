// Token Launch Radar entrypoint (Node 22+, standard library only).
//
// Reads the sealed DefiLlama snapshot, ranks protocols whose record carries
// no token, writes board.json plus the dashboard data, copies the static
// dashboard and screenshots, and finally writes the judge dossier with the
// vendored make.fun library. The same input always produces the same bytes.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && process.argv[at + 1]) return process.argv[at + 1]!;
  const joined = process.argv.find((a) => a.startsWith(`--${name}=`));
  return joined ? joined.slice(name.length + 3) : fallback;
}

function copyDirectory(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from).sort()) {
    if (name.startsWith('.')) continue;
    const source = join(from, name);
    if (!statSync(source).isFile()) continue;
    copyFileSync(source, join(to, name));
    copied.push(name);
  }
  return copied;
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token-radar: snapshot not found at ${inputFile}\n`);
  process.exit(2);
}

const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { board, radar } = buildRadar(snapshot);
const issue = boardIssue(board, snapshot);
if (issue) {
  process.stderr.write(`token-radar: invalid board: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(out, 'data.js'), dataScript(radar));

const dashboardFiles = copyDirectory(join(here, 'dashboard'), join(out, 'dashboard'));
const screenshots = copyDirectory(join(here, 'screenshots'), join(out, 'screenshots'));
if (dashboardFiles.length < 3) {
  process.stderr.write('token-radar: dashboard needs index.html, a stylesheet and a script\n');
  process.exit(1);
}
if (screenshots.length < 3 || screenshots.length > 4) {
  process.stderr.write(`token-radar: expected 3 or 4 screenshots, found ${screenshots.length}\n`);
  process.exit(1);
}

const dossier = buildDossier(out, {
  text_max_bytes: 65_536,
  screenshots: { max: 4, max_bytes: 524_288 },
  dashboard: { max_files: 400, max_bytes: 4_194_304 },
});
writeFileSync(join(out, 'dossier.json'), dossier);

const top = board[0]!;
process.stdout.write(
  `token-radar: ${board.length} rows, ${radar.watchlist_size} watchlist covered, ` +
    `top ${top.name} at $${top.implied_value_usd.toLocaleString('en-US')} implied value\n`,
);
