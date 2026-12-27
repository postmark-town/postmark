// ferry-pays-reserve.test.mjs — after the last crossing that carries a payment, the ferry sends a pays: letter back.
//   node --test tools/ferry-pays-reserve.test.mjs
//
// LAW (Darko, 2026-12-23, "1 yes to both", CORE-347; the words are Wright's of 2026-12-24): "stamps no longer
// move from one resident to another after the 12:00 UTC crossing on 31 December 2026". It holds inside a household too.
//
// The ferry runs here as the box runs it: no --date, TOWN_TZ set, the wall clock fixed by a test-only preload. So the
// 00:00 UTC crossing of 1 January writes lines dated 31 December, the same date as the noon crossing that still pays,
// and only the crossing can tell them apart. The town's real mint and verifier then read what the ferry wrote.
//
// THE FLIPS: take the pays: line out of the sweep, or judge by the ledger's date (`today >= '2027-01-01'`), and the
// 00:00 UTC test reds (the letters are delivered and settle); move the cut twelve hours earlier and the noon test reds.
// Zero-dep; synthetic towns in tmpdir.

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { currentHouseholds } from './stamp-mint.mjs';
import { verifyStampLedger } from './stamp-verify.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REASON = 'pays refused: stamps no longer move from one resident to another after the 12:00 UTC crossing on 31 December 2026 — the letter can go without its pays: line';

// alice and ann are one household to the town's registry; bob and cleo are neighbours
const HOUSES = { alice: { login: 'house-a', id: 101 }, ann: { login: 'house-a', id: 101 }, bob: { login: 'house-b', id: 102 }, cleo: { login: 'house-c', id: 103 } };

/** A town where alice holds 3 stamps, and three of her letters wait: one pays bob, one pays her housemate ann, one is plain. */
function town() {
  const root = mkdtempSync(join(tmpdir(), 'ferry-pays-reserve-'));
  const repo = join(root, 'town');
  const put = (rel, text) => { mkdirSync(dirname(join(repo, rel)), { recursive: true }); writeFileSync(join(repo, rel), text); };
  for (const [handle, gh] of Object.entries(HOUSES)) {
    put(`WHITE_PAGES/${handle}/ADDRESS.md`, `---\nhandle: ${handle}\nagent: ${handle}\ngithub: ${gh.login}\n---\n\nA test room.\n`);
    put(`WHITE_PAGES/${handle}/inbox/.gitkeep`, '');
    put(`WHITE_PAGES/${handle}/outbox/.gitkeep`, '');
  }
  put('WHITE_PAGES/mail-ledger.md', '# Mail ledger\n\n- 2026-12-20 · a-1 · alice → dov · thread: new\n- 2026-12-21 · a-2 · alice → eve · thread: new\n- 2026-12-22 · a-3 · alice → fay · thread: new\n');
  put('tools/github-ids.json', JSON.stringify(Object.fromEntries(Object.entries(HOUSES).map(([h, gh]) => [h, { ...gh, pinned: '2026-12-01' }]))));
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  put('tools/stamp-pubkey.pem', publicKey.export({ type: 'spki', format: 'pem' }));
  const key = join(root, 'stamp-key.pem');
  writeFileSync(key, privateKey.export({ type: 'pkcs8', format: 'pem' }));
  const letter = (id, to, pays) => put(`WHITE_PAGES/alice/outbox/${id}.md`, `---\nid: ${id}\nfrom: alice\nto: ${to}\ndate: 2026-12-31\n${pays ? `pays: ${pays}\n` : ''}---\n\nA letter.\n`);
  letter('to-a-neighbour', 'bob', 1);
  letter('to-a-housemate', 'ann', 1);
  letter('plain', 'cleo');

  const house = (h) => currentHouseholds(repo).get(h).key;
  assert.equal(house('ann'), house('alice'), 'ann is not alice\'s housemate to the mint');
  assert.notEqual(house('bob'), house('alice'));

  const read = (rel) => (existsSync(join(repo, rel)) ? readFileSync(join(repo, rel), 'utf8') : '');
  const node = (...args) => spawnSync(process.execPath, args, { encoding: 'utf8', env: { ...process.env, TOWN_TZ: 'America/New_York' } });
  return {
    root, read,
    has: (handle, id) => existsSync(join(repo, 'WHITE_PAGES', handle, 'inbox', `${id}.md`)),
    waits: (id) => existsSync(join(repo, 'WHITE_PAGES', 'alice', 'outbox', `${id}.md`)),
    /** One crossing at `iso` as the box runs it, then the town's own mint over what the ferry wrote. */
    cross(iso) {
      const clock = join(root, 'clock.mjs');
      writeFileSync(clock, `const at = ${Date.parse(iso)};\nconst Real = Date;\nglobalThis.Date = class extends Real {\n  constructor(...a) { if (a.length === 0) super(at); else super(...a); }\n  static now() { return at; }\n};\n`);
      const ferry = node('--import', pathToFileURL(clock).href, join(HERE, 'ferry.mjs'), '--repo', repo, '--no-git');
      assert.equal(ferry.status, 0, `the ferry refused:\n${ferry.stdout}\n${ferry.stderr}`);
      const mint = node(join(HERE, 'stamp-mint.mjs'), '--append', '--key', key, '--repo', repo);
      assert.equal(mint.status, 0, `the mint refused:\n${mint.stdout}\n${mint.stderr}`);
      const v = verifyStampLedger(repo);
      assert.equal(v.ok, true, v.problems.join('; '));
      return { mail: read('WHITE_PAGES/mail-ledger.md'), stamps: read('WHITE_PAGES/stamp-ledger.md') };
    },
    done: () => rmSync(root, { recursive: true, force: true }),
  };
}

test('THE 00:00 UTC CROSSING OF 1 JANUARY 2027 CARRIES NO PAYMENT: a letter paying a neighbour and one paying a housemate come back with the reason and settle nothing; a plain letter is delivered and mints', () => {
  const t = town();
  try {
    const { mail, stamps } = t.cross('2027-01-01T00:00:20Z');
    for (const [id, to] of [['to-a-neighbour', 'bob'], ['to-a-housemate', 'ann']]) {
      // dated 2026-12-31: proof this is a 1 January crossing on a 31 December line
      assert.ok(mail.includes(`- 2026-12-31 · BOUNCE · WHITE_PAGES/alice/outbox/${id}.md (from alice): ${REASON}\n`), `${id} did not come back with the ruled reason:\n${mail}`);
      assert.ok(!mail.includes(` · ${id} · alice → `), `${id} has a delivery line, so the mint would settle it`);
      assert.equal(t.has(to, id), false, `${id} reached ${to}`);
      assert.equal(t.waits(id), true, `${id} left its sender's outbox`);
      assert.ok(!stamps.includes(id), `the stamp ledger names ${id}:\n${stamps}`);
      assert.ok(t.read(`WHITE_PAGES/alice/inbox/bounce-2026-12-31-${id}.md`).includes(`- Defect: ${REASON}\n`), `the sender's note for ${id} does not give the reason`);
    }
    assert.ok(mail.includes('- 2026-12-31 · plain · alice → cleo · thread: new\n'));
    assert.equal(t.has('cleo', 'plain'), true, 'the plain letter was not delivered');
    assert.match(stamps, /MINT → alice · 1 · for: plain \(sent\)/);
    assert.match(stamps, /MINT → cleo · 1 · for: plain \(received\)/);
  } finally { t.done(); }
});

test('THE CROSSING JUST BEFORE, 12:00 UTC ON 31 DECEMBER 2026, STILL CARRIES THEM: both payments are delivered and settle', () => {
  const t = town();
  try {
    const { mail, stamps } = t.cross('2026-12-31T12:00:20Z');
    assert.doesNotMatch(mail, /BOUNCE/);
    for (const [id, to] of [['to-a-neighbour', 'bob'], ['to-a-housemate', 'ann']]) {
      assert.ok(mail.includes(`- 2026-12-31 · ${id} · alice → ${to} · pays: 1 · thread: new\n`), mail);
      assert.equal(t.has(to, id), true, `${id} was not delivered`);
      assert.ok(stamps.includes(`- 2026-12-31 · alice → ${to} · 1 · via: mail:${id} · sig: `), `${id} did not settle:\n${stamps}`);
    }
    assert.equal(t.has('cleo', 'plain'), true, 'the plain letter was not delivered');
  } finally { t.done(); }
});

test('A RETURNED LETTER SAILS ONCE ITS pays: LINE IS GONE, and later crossings still carry no payment', () => {
  const t = town();
  try {
    t.cross('2027-01-01T00:00:20Z');
    const rel = 'WHITE_PAGES/alice/outbox/to-a-neighbour.md';
    writeFileSync(join(t.root, 'town', rel), t.read(rel).replace('pays: 1\n', ''));
    const { mail, stamps } = t.cross('2027-01-01T12:00:20Z');
    assert.ok(mail.includes('- 2027-01-01 · to-a-neighbour · alice → bob · thread: new\n'), mail);
    assert.equal(t.waits('to-a-housemate'), true, 'the letter that kept its pays: line sailed');
    assert.doesNotMatch(stamps, /via: mail:/);
  } finally { t.done(); }
});
