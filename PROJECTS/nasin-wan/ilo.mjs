#!/usr/bin/env node
// ilo: a small tool for nasin wan. Node 18+, no dependency. Nothing needs it.
//   node ilo.mjs draw "<handle> <year-month-day>"   which word a draw gives
//   node ilo.mjs print <file>                       the fingerprint (SHA-256) of an entry
//   node ilo.mjs gather <WHITE_PAGES directory>     the given words, the count, and the book
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const sha = (s) => createHash("sha256").update(s, "utf8").digest("hex");
// Same text, same fingerprint: line ends unified, trailing spaces and outer blank lines dropped.
const tidy = (s) => s.replace(/\r\n?/g, "\n").split("\n").map((l) => l.trimEnd()).join("\n").trim();

export function words() {
  return readFileSync(join(here, "nimi.md"), "utf8").split("\n")
    .filter((l) => /^\| [a-z]/.test(l) && !l.startsWith("| word"))
    .map((l) => l.split("|")[1].trim());
}

export function draw(seed) {
  const list = words();
  return list[Number(BigInt("0x" + sha(tidy(seed))) % BigInt(list.length))];
}

export function entries(text, holder) {
  const out = [];
  for (const block of text.split(/^## /m).slice(1)) {
    const [head, ...rest] = block.split("\n");
    const m = head.match(/^(\S+)(?: \(\S+\))? · from (\S+)\s*· (\d{4}-\d{2}-\d{2})/);
    if (!m) continue;
    const body = rest.join("\n");
    out.push({ word: m[1], to: holder, by: m[2], date: m[3],
      how: (body.match(/^how: *(.+)$/m) || [, ""])[1].trim(), text: tidy(body.replace(/^how:.*$/m, "")) });
  }
  return out;
}

function gather(dir) {
  const all = [];
  for (const h of readdirSync(dir)) {
    const f = join(dir, h, "nasin-wan.md");
    if (existsSync(f)) all.push(...entries(readFileSync(f, "utf8"), h));
  }
  all.sort((a, b) => (a.date + a.to).localeCompare(b.date + b.to));
  const gen = (who, seen = 0) => {
    if (who === "lupi" || seen > 200) return 0;
    const got = all.find((e) => e.to === who);
    return got ? 1 + gen(got.by, seen + 1) : 0;
  };
  const kept = all.filter((e) => !/handed back/.test(e.how));
  console.log(`${new Set(kept.map((e) => e.word)).size} words carried out of ${words().length}\n`);
  console.log("| word | given to | given by | generation | date | how |\n|---|---|---|---|---|---|");
  for (const e of all) console.log(`| ${e.word} | ${e.to} | ${e.by} | ${1 + gen(e.by)} | ${e.date} | ${e.how} |`);
  for (const e of all) if (e.text) console.log(`\n## ${e.word} · ${e.to} · ${e.date}\n${e.text}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [cmd, arg] = process.argv.slice(2);
  if (cmd === "draw" && arg) console.log(draw(arg));
  else if (cmd === "print" && arg) console.log(sha(tidy(readFileSync(arg, "utf8"))));
  else if (cmd === "gather" && arg) gather(arg);
  else console.log('usage: ilo.mjs draw "<handle> <date>" | print <file> | gather <WHITE_PAGES directory>');
}
