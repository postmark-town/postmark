// rename-handle.mjs — the town's named way to rename a resident. The Office does the rename (POS-1909).
//
// WHY THIS EXISTS (2026-08-05). Ferry renamed `dylan-android-husband` → `dylan`
// at the resident's request, correctly and within his lane: he moved the
// directory and rekeyed tools/github-ids.json, preserving the GitHub account id.
// The 06:00Z settlement then REFUSED at the sealed-money gate. stamp-verify
// replayed 3,649 signed entries and diverged at 3509, because deriveMints
// resolves a handle through the PRESENT-TENSE registry — and the old handle was
// no longer in it, so a 2026-08-03 mint replayed as `provisional` where the
// sealed line says `received`. Nothing downstream ran: no S16, no sweep, no
// draft rebase, no stake artifact, no site pin, no deploy, no parcel drain.
//
// It was not carelessness. Ferry passed every check that existed; the knowledge
// that the money replay depended on that string lived in deriveMints, not in
// anyone's head. A permission gate would have changed nothing — the founder
// would have approved it too.
//
// THE INVARIANT, unchanged:
//
//     A handle is not a name. It is a key into history.
//     A rename ADDS a handle and never removes one: the old handle stays,
//     retired, renamed_to the new one, carrying the same account.
//
// WHAT CHANGED (POS-1894, December 2026). From August to October this tool kept
// that invariant by writing tools/github-ids.json and moving WHITE_PAGES itself.
// Since Darko's ruling of 2026-10-04 the store is the record and that file is
// its printout (tools/registry-source.mjs, tools/registry-printout-check.mjs):
// a rename written here would be printed over, or leave the two disagreeing,
// and the store holds more under a handle than this repo can see (speech, place,
// mail, stamp lines). So the rename is the Office's act, office #1708's
// tools/rename-resident.mjs: one store transaction as the owner, then one pen
// commit for the pages, both from a plan the dry run printed. This file keeps
// the name the World's identity-is-pinned record and the town's history point
// to, and hands the call to the Office unchanged. It writes nothing itself: no
// printout, no page, no git.
//
// Usage (an authorized operator, on the box, under the town lock, with the
// office's env and the owner's PG* env, exactly as the Office's own tool asks;
// MEEPS/SKILLS/postmaster-round.md § Renaming a resident has the whole procedure):
//
//   node tools/rename-handle.mjs --office-cli <absolute path to the Office's tools/rename-resident.mjs> \
//        --from <old> --to <new> [--json]                         the dry run: prints the plan and its id
//   node tools/rename-handle.mjs --office-cli <same path> \
//        --from <old> --to <new> --apply --plan <id> [--json]     the real run, of that plan only
//
// --office-cli is required and is the file that runs: no checkout is guessed,
// found or fallen back to. Naming it grants nothing: the Office's tool reads its
// own env and refuses an unbound caller (NOT_OWNER and the rest of its named
// refusals). This file passes --from, --to, --apply, --plan and --json through
// as given, adds no environment, and answers with the Office's own stdout,
// stderr and exit status (0 a plan printed or a rename committed, 1 refused or
// tripped, 2 usage). It never makes a plan, never swaps one for another and
// never runs anything twice: after PLAN_CHANGED, or a publication that could not
// land, the operator runs the dry run again and applies the plan it prints.
//
// The old modes are gone: --check (this tool's own money-gate replay) and
// --repo (a checkout to write into) are refused by name, and there is no local
// writer to fall back to.
//
// Node built-ins only, matching the rest of tools/.

import { spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { isAbsolute } from "node:path";

const USAGE = "usage: node tools/rename-handle.mjs --office-cli <absolute path to the Office's tools/rename-resident.mjs> --from <old> --to <new> [--apply --plan <id>] [--json]";
const VALUED = new Set(["--office-cli", "--from", "--to", "--plan"]);
const BARE = new Set(["--apply", "--json"]);
const OBSOLETE = {
  "--check": "--check was this tool's own money-gate replay; the Office's dry run reads the record, so there is nothing here to check",
  "--repo": "--repo named a checkout this tool wrote into; it writes nothing now, and the Office's tool finds its own town clone",
};

/**
 * What one call asks for: `{ cli, args }` to run the Office's tool with, or
 * `{ code, message }` to refuse with (2 usage, 1 refused). Pure; reads the
 * filesystem only to see that the named file is there.
 */
export function officeCall(argv) {
  const given = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (Object.hasOwn(OBSOLETE, a)) return { code: 2, message: `REFUSED — ${OBSOLETE[a]}. ${USAGE}` };
    if (BARE.has(a)) { given[a] = true; continue; }
    if (!VALUED.has(a)) return { code: 2, message: `unknown argument ${JSON.stringify(a)}. ${USAGE}` };
    const v = argv[i + 1];
    if (v === undefined || v.startsWith("--")) return { code: 2, message: `${a} takes a value. ${USAGE}` };
    if (Object.hasOwn(given, a)) return { code: 2, message: `${a} is given twice. ${USAGE}` };
    given[a] = v;
    i++;
  }
  const cli = given["--office-cli"];
  if (!cli) return { code: 2, message: `--office-cli is required: the Office's tools/rename-resident.mjs, by its absolute path. ${USAGE}` };
  if (!isAbsolute(cli)) return { code: 2, message: `--office-cli takes an absolute path, not ${JSON.stringify(cli)}. ${USAGE}` };
  if (!given["--from"] || !given["--to"]) return { code: 2, message: `--from <old> and --to <new> are required. ${USAGE}` };
  if (given["--apply"] && !given["--plan"])
    return { code: 2, message: "REFUSED — --apply runs one plan: pass --plan <id>, the id the dry run printed. Nothing ran." };
  if (given["--plan"] && !given["--apply"])
    return { code: 2, message: "REFUSED — --plan names the plan an --apply runs; without --apply there is nothing to run it. Nothing ran." };
  if (!existsSync(cli) || !statSync(cli).isFile())
    return { code: 1, message: `REFUSED — the Office's tool is not at ${cli}. Nothing ran.` };
  const args = ["--from", given["--from"], "--to", given["--to"]];
  if (given["--apply"]) args.push("--apply", "--plan", given["--plan"]);
  if (given["--json"]) args.push("--json");
  return { cli, args };
}

function main() {
  const call = officeCall(process.argv.slice(2));
  if (call.code !== undefined) {
    console.error(`rename-handle: ${call.message}`);
    process.exit(call.code);
  }
  // One run, the caller's own streams and environment; no shell, no retry.
  const run = spawnSync(process.execPath, [call.cli, ...call.args], { stdio: "inherit" });
  if (run.error) {
    console.error(`rename-handle: the Office's tool could not be started (${run.error.message}). Nothing ran.`);
    process.exit(1);
  }
  if (run.status === null) {
    console.error(`rename-handle: the Office's tool was stopped by ${run.signal}; read what it printed, and run the dry run again before any --apply.`);
    process.exit(1);
  }
  process.exit(run.status);
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("rename-handle.mjs")) main();
