// town-seal-io.test.mjs — POS-995: the town's seal reads only the four files the box's
// sandbox sends it, and writes only the two it hands back.
//   node --test tools/town-seal-io.test.mjs
//
// The other half of this contract is the office's tools/town-seal-sandbox.mjs, its
// INPUTS and OUTPUTS (POS-988). At every crossing the box sends the sandbox exactly
// these four files, runs `node PROJECTS/the-town-seal/seal.mjs` and then
// `node PROJECTS/the-town-seal/verify.mjs` in a scratch tree holding only them (cwd at
// its root, PATH alone in the environment), and takes back exactly these two:
//
//   LAW (office tools/town-seal-sandbox.mjs, POS-988): "Each side refuses a file set
//   that is not exactly its own list, so neither can be made to read or write any
//   other path."
//
// So a town change that makes the seal read or write anything else passes town CI and
// then fails every crossing's seal stage on the box (Truey's review of office #1007,
// 2026-11-10: "town CI cannot see it"). This test is where town CI sees it. Changing
// either list means changing both halves: this file and the office's INPUTS/OUTPUTS.
//
// How: the real seal.mjs and verify.mjs are copied into a scratch town laid out as the
// sandbox lays it out, beside an invented ledger and an invented stale seal.json, and
// run under node's permission model (`--permission`, node >= 22.13; CI runs 24): reads
// allowed on the four INPUTS only, writes on the two OUTPUTS only. Any other read or
// write anywhere on the machine, inside the scratch town or outside it, throws
// ERR_ACCESS_DENIED and the step exits non-zero. Then the scratch town must hold
// exactly the four inputs and the two outputs, and nothing else.
//
// What it cannot see: a read the seal wraps in try/catch and swallows. That read is
// refused here as it would come back empty on the box, and nothing goes red.

import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');

// The office's lists, word for word (tools/town-seal-sandbox.mjs).
const SEAL = 'PROJECTS/the-town-seal/seal.mjs';
const VERIFY = 'PROJECTS/the-town-seal/verify.mjs';
const INPUTS = [SEAL, VERIFY, 'PROJECTS/the-town-seal/seal.json', 'WHITE_PAGES/mail-ledger.md'];
const OUTPUTS = ['PROJECTS/the-town-seal/seal.json', 'PROJECTS/the-town-seal/the-town-seal.html'];

const LEDGER = '# Mail ledger\n\n- 2026-11-01 · a-2026-11-01-hi · a → b · thread: t1\n' +
  '- 2026-11-02 · BOUNCE · WHITE_PAGES/b/outbox/x.md (from b): no such handle\n' +
  '- 2026-11-03 · b-2026-11-03-re · b → a · thread: t1\n';
const STALE_SEAL = '{"townSeal":"invented-stale"}\n';

/** A scratch town holding exactly the four INPUTS; `seal` overrides seal.mjs's text. */
function sandbox(t, { seal } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'town-seal-io-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const rel of INPUTS) mkdirSync(dirname(join(root, rel)), { recursive: true });
  if (seal === undefined) copyFileSync(join(REPO, SEAL), join(root, SEAL));
  else writeFileSync(join(root, SEAL), seal);
  copyFileSync(join(REPO, VERIFY), join(root, VERIFY));
  writeFileSync(join(root, INPUTS[2]), STALE_SEAL);
  writeFileSync(join(root, INPUTS[3]), LEDGER);
  return root;
}

/** Run one step as the sandbox does, under the permission model unless `gate` is false. */
function step(root, rel, { gate = true } = {}) {
  const flags = gate
    ? ['--permission', ...INPUTS.map((r) => `--allow-fs-read=${join(root, r)}`), ...OUTPUTS.map((r) => `--allow-fs-write=${join(root, r)}`)]
    : [];
  return spawnSync(process.execPath, [...flags, rel], { cwd: root, env: { PATH: process.env.PATH }, encoding: 'utf8' });
}

/** Every file under `dir`, as sorted forward-slash paths. */
function files(dir, at = '') {
  return readdirSync(join(dir, at)).flatMap((n) => {
    const rel = at ? `${at}/${n}` : n;
    return statSync(join(dir, rel)).isDirectory() ? files(dir, rel) : [rel];
  }).sort();
}

test('the seal pair runs on the four INPUTS alone and leaves exactly the inputs and the two OUTPUTS', (t) => {
  const root = sandbox(t);
  for (const rel of [SEAL, VERIFY]) {
    const r = step(root, rel);
    assert.equal(r.status, 0,
      `${rel} must read only ${INPUTS.join(', ')} and write only ${OUTPUTS.join(', ')} ` +
      `(office tools/town-seal-sandbox.mjs: "neither can be made to read or write any other path"); exit ${r.status}:\n${r.stdout}\n${r.stderr}`);
  }
  // the step really ran: seal.mjs rewrote the stale seal and wrote the page, and verify.mjs read them back
  const sealed = JSON.parse(readFileSync(join(root, OUTPUTS[0]), 'utf8'));
  assert.equal(sealed.count, 3, 'seal.json holds the three invented entries');
  assert.notEqual(sealed.townSeal, 'invented-stale', 'seal.json was rewritten, not left as the stale input');
  assert.match(readFileSync(join(root, OUTPUTS[1]), 'utf8'), new RegExp(sealed.townSeal.slice(0, 12)), 'the page shows the new seal');
  assert.match(step(root, VERIFY).stdout, /MATCH/, 'verify.mjs read the ledger and the new seal.json');
  assert.deepEqual(files(root), [...new Set([...INPUTS, ...OUTPUTS])].sort(),
    'the scratch town holds the four inputs and the two outputs, and nothing else');
});

test('the gate is live: one more read, or one more write, turns the step red', (t) => {
  // the real seal.mjs with two lines added after its #! line (which must stay first)
  const real = readFileSync(join(REPO, SEAL), 'utf8');
  const cut = real.startsWith('#!') ? real.indexOf('\n') + 1 : 0;
  const plus = (lines) => real.slice(0, cut) + lines + real.slice(cut);
  const mutants = {
    // a fifth input that exists, so only the gate can refuse it
    read: plus(`import { readFileSync as fifth } from "node:fs";\nfifth(new URL("../../TOWN-RULES.md", import.meta.url));\n`),
    // a third output beside the two
    write: plus(`import { writeFileSync as third } from "node:fs";\nthird(new URL("./extra.json", import.meta.url), "{}");\n`),
  };
  for (const [kind, seal] of Object.entries(mutants)) {
    const root = sandbox(t, { seal });
    writeFileSync(join(root, 'TOWN-RULES.md'), '# invented\n');
    const ungated = step(root, SEAL, { gate: false });
    assert.equal(ungated.status, 0, `control: the ${kind} mutant is otherwise a working seal:\n${ungated.stderr}`);
    const gated = step(root, SEAL);
    assert.notEqual(gated.status, 0, `the ${kind} mutant must fail under the contract`);
    assert.match(gated.stderr, /ERR_ACCESS_DENIED/, `the ${kind} mutant is refused by the gate, not by something else:\n${gated.stderr}`);
  }
});
