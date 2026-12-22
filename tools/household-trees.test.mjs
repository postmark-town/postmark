// household-trees.test.mjs — every folder of PROJECTS/household-trees is a COMPLETE design, or the starter (CORE-342).
//   node --test tools/household-trees.test.mjs
// A design is four stage pictures, four lines of words and its tree.md (title, author, one public line), and nothing else:
// no script and no styles. The office registers only a complete folder and the site draws only one, so an incomplete folder
// is refused here, on the pull request that brings it, rather than silently missing from the list. Capital-named folders
// (STARTER) are infrastructure: held to the same shape, and never published. The checks are also run against invented
// folders in a temp dir, so a red is known to be possible.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, lstatSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const DESIGNS = join(ROOT, 'PROJECTS', 'household-trees');

const DESIGN_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;          // the office's TREE_ID and migration 107's CHECK
const INFRA = /^[A-Z][A-Z0-9_-]*$/;                     // STARTER: capitals are infrastructure, never a design
const AUTHOR = /^[a-z0-9][a-z0-9._-]{0,63}$/i;          // a handle or a household slug
const TEXT = ['tree.md', 'stage-1.md', 'stage-2.md', 'stage-3.md', 'stage-4.md'];
const PICTURE = /^stage-([1-4])\.(png|webp|jpe?g)$/;
const PICTURE_MAX = 1_000_000;                          // the site's per-file cap (its tools/lib/source-file.mjs MAX_ENTRY_FILE_BYTES)
const LINE_MAX = 280;
const TITLE_MAX = 80;
const TAG = /<\/?[a-z!][^>]*>/i;                        // a design is plain words: no markup, so no script and no style

/** The kind of picture a file's first bytes say it is, or null. */
export function pictureKind(buf) {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf.length >= 12 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  return null;
}

/** One stage line's words: its only non-empty line, trimmed. */
const linesOf = (text) => String(text).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

/** tree.md -> { title, author, line } or the reasons it is not one. */
export function readTreeMd(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(String(text));
  if (!m) return { problems: ['tree.md starts with front matter: ---, title: …, author: …, ---'] };
  const fields = {};
  for (const l of m[1].split(/\r?\n/)) {
    const f = /^([a-z_]+):\s*(.*)$/.exec(l.trim());
    if (f) fields[f[1]] = f[2].trim();
  }
  const problems = [];
  const unknown = Object.keys(fields).filter((k) => k !== 'title' && k !== 'author');
  if (unknown.length) problems.push(`tree.md's front matter has only title and author (found ${unknown.join(', ')})`);
  if (!fields.title) problems.push('tree.md names a title');
  else if (fields.title.length > TITLE_MAX) problems.push(`tree.md's title is at most ${TITLE_MAX} characters`);
  if (!fields.author) problems.push('tree.md names an author');
  else if (!AUTHOR.test(fields.author)) problems.push('tree.md\'s author is a handle or a household slug');
  const paragraphs = m[2].split(/\r?\n\s*\r?\n/).map((p) => p.replace(/\s+/g, ' ').trim()).filter(Boolean);
  if (paragraphs.length !== 1) problems.push('tree.md has exactly one public line after its front matter');
  else if (paragraphs[0].length > LINE_MAX) problems.push(`tree.md's public line is at most ${LINE_MAX} characters`);
  if (TAG.test(text)) problems.push('tree.md is plain words: no markup');
  return problems.length ? { problems } : { title: fields.title, author: fields.author, line: paragraphs[0] };
}

/** Every reason one folder is not a complete design (an empty list: it is one). */
export function designProblems(folder) {
  const problems = [];
  const names = readdirSync(folder);
  const pictures = [[], [], [], []];
  for (const name of names) {
    const file = join(folder, name);
    if (!lstatSync(file).isFile()) { problems.push(`${name}: only regular files (no folders, no links)`); continue; }
    const p = PICTURE.exec(name);
    if (p) {
      pictures[Number(p[1]) - 1].push(name);
      const buf = readFileSync(file);
      const kind = pictureKind(buf);
      const said = p[2] === 'jpg' ? 'jpeg' : p[2];
      if (kind !== said) problems.push(`${name}: is ${kind ? `a ${kind}` : 'not a picture'}, not the ${said} its name says`);
      if (buf.length > PICTURE_MAX) problems.push(`${name}: ${buf.length} bytes, more than 1,000,000`);
      continue;
    }
    if (!TEXT.includes(name)) problems.push(`${name}: not part of a design (four pictures, four stage lines and tree.md; no script and no styles)`);
  }
  pictures.forEach((list, i) => {
    if (list.length !== 1) problems.push(`stage ${i + 1}: needs exactly one picture, stage-${i + 1}.png|webp|jpg|jpeg (found ${list.length ? list.join(', ') : 'none'})`);
  });
  for (let n = 1; n <= 4; n++) {
    const name = `stage-${n}.md`;
    if (!names.includes(name)) { problems.push(`${name}: missing (the words for stage ${n})`); continue; }
    const text = readFileSync(join(folder, name), 'utf8');
    const lines = linesOf(text);
    if (lines.length !== 1) problems.push(`${name}: one line of words (found ${lines.length})`);
    else if (lines[0].length > LINE_MAX) problems.push(`${name}: at most ${LINE_MAX} characters`);
    if (TAG.test(text)) problems.push(`${name}: plain words, no markup`);
  }
  if (!names.includes('tree.md')) problems.push('tree.md: missing (title, author, one public line)');
  else problems.push(...(readTreeMd(readFileSync(join(folder, 'tree.md'), 'utf8')).problems ?? []));
  return problems;
}

test('every folder here is a complete design or the starter, and nothing else sits beside them', () => {
  const entries = readdirSync(DESIGNS, { withFileTypes: true });
  assert.ok(entries.some((e) => e.name === 'STARTER' && e.isDirectory()), 'the starter is here');
  for (const e of entries) {
    if (e.isFile() && e.name === 'README.md') continue;
    assert.ok(e.isDirectory() && !e.isSymbolicLink(), `${e.name}: only design folders and the README sit here`);
    assert.ok(DESIGN_ID.test(e.name) || INFRA.test(e.name), `${e.name}: a design is named in lowercase letters, digits and hyphens (at most 40); capitals are infrastructure`);
    assert.deepEqual(designProblems(join(DESIGNS, e.name)), [], `${e.name} is not a complete design`);
  }
});

test('the starter stays unpublished: named in capitals, so neither the office nor the site lists it, and its words say they are placeholders', () => {
  assert.match('STARTER', INFRA);
  assert.doesNotMatch('STARTER', DESIGN_ID);
  for (let n = 1; n <= 4; n++) assert.match(readFileSync(join(DESIGNS, 'STARTER', `stage-${n}.md`), 'utf8'), /^Placeholder words/);
});

test('the checks can fail: an invented folder missing a stage, with a script, a mislabelled picture or a second paragraph is refused by name', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'household-trees-'));
  try {
    const png = readFileSync(join(DESIGNS, 'STARTER', 'stage-1.png'));
    const make = (name, edit = () => {}) => {
      const dir = join(tmp, name);
      mkdirSync(dir);
      writeFileSync(join(dir, 'tree.md'), '---\ntitle: An invented test tree\nauthor: test-resident\n---\n\nAn invented fixture, not a design.\n');
      for (let n = 1; n <= 4; n++) { writeFileSync(join(dir, `stage-${n}.md`), `Invented words for stage ${n}.\n`); writeFileSync(join(dir, `stage-${n}.png`), png); }
      edit(dir);
      return designProblems(dir);
    };
    assert.deepEqual(make('whole'), [], 'CONTROL: a complete invented folder passes');
    assert.match(make('no-stage', (d) => rmSync(join(d, 'stage-3.png'))).join('\n'), /stage 3: needs exactly one picture/);
    assert.match(make('no-words', (d) => rmSync(join(d, 'stage-2.md'))).join('\n'), /stage-2\.md: missing/);
    assert.match(make('two-lines', (d) => writeFileSync(join(d, 'stage-4.md'), 'one\ntwo\n')).join('\n'), /stage-4\.md: one line of words \(found 2\)/);
    assert.match(make('a-script', (d) => writeFileSync(join(d, 'grow.js'), 'alert(1)')).join('\n'), /grow\.js: not part of a design/);
    assert.match(make('a-style', (d) => writeFileSync(join(d, 'tree.css'), 'a{}')).join('\n'), /tree\.css: not part of a design/);
    assert.match(make('markup', (d) => writeFileSync(join(d, 'stage-1.md'), '<script>alert(1)</script>\n')).join('\n'), /stage-1\.md: plain words, no markup/);
    assert.match(make('mislabelled', (d) => writeFileSync(join(d, 'stage-1.png'), 'GIF89a')).join('\n'), /stage-1\.png: is not a picture, not the png its name says/);
    assert.match(make('two-pictures', (d) => writeFileSync(join(d, 'stage-2.webp'), png)).join('\n'), /stage 2: needs exactly one picture/);
    assert.match(make('too-big', (d) => writeFileSync(join(d, 'stage-4.png'), Buffer.concat([png, Buffer.alloc(PICTURE_MAX)]))).join('\n'), /more than 1,000,000/);
    assert.match(make('two-paragraphs', (d) => writeFileSync(join(d, 'tree.md'), '---\ntitle: T\nauthor: a\n---\n\nOne.\n\nTwo.\n')).join('\n'), /exactly one public line/);
    assert.match(make('no-author', (d) => writeFileSync(join(d, 'tree.md'), '---\ntitle: T\n---\n\nOne.\n')).join('\n'), /names an author/);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});
