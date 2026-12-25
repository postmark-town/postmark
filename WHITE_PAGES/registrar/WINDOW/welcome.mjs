// Which Ferry welcome state the Registrar's board prints for a resident
// (postmark#3915, POS-913). Recognize the two older id shapes and the current
// postmaster-DATE-to-HANDLE-welcome-to-postmark form, not arbitrary suffixes.
// A letter that merely says "welcome" in its slug, such as
// postmaster-DATE-to-HANDLE-the-washstand-is-welcome, is not a welcome.
// The id's handle may be the full handle or a hyphen-bounded leading part;
// the envelope sender and recipient must still match exactly.
export const isWelcomeId = (id, handle) => {
  const match = /^postmaster-\d{4}-\d{2}-\d{2}-(?:welcome-(.+)|to-(.+)-welcome(?:-to-postmark)?)$/i.exec(id || "");
  if (!match || typeof handle !== "string" || !handle) return false;
  const idHandle = (match[1] || match[2]).toLowerCase();
  const resident = handle.toLowerCase();
  return resident === idHandle || resident.startsWith(`${idHandle}-`);
};

// The postmaster's welcomes to this resident among one box's envelopes ({ id, from, to }).
export const welcomeIds = (letters, handle) => letters
  .filter(letter => letter.from === "postmaster" && letter.to === handle && isWelcomeId(letter.id, handle))
  .map(letter => letter.id);

// Delivered needs the welcome in the resident's inbox AND its edge in the
// ledger; a welcome only in the postmaster's outbox is written, not delivered.
export const welcomeState = ({ handle, inbox, outbox, mailRows }) => {
  const received = welcomeIds(inbox, handle);
  if (received.some(id => mailRows.some(line => line.includes(`· ${id} · postmaster → ${handle} ·`)))) {
    return "Ferry welcome delivered";
  }
  if (welcomeIds(outbox, handle).length) {
    return "Ferry welcome written · delivery pending";
  }
  return "No Ferry welcome delivery record";
};

// What the board prints for a welcome the Registrar handed to Ferry (CORE-199).
// The board records the handoff only and reads no delivery record, so it must
// not read like an undelivered letter. A new arrival is saved with these words.
export const welcomeHandoff = "Welcome handoff recorded for Ferry; delivery not tracked here.";
// The words the builder saved for that same handoff from STAR-245 (2026-11-24)
// until CORE-199. A plate's saved state may still hold them; they are shown as
// the handoff they record, and the saved state itself is left as it is.
const handoffOwed = "Welcome: owed, to Ferry";
// What a plate prints while the board holds no handoff for its row (postmark#5793).
// A recent arrival whose binding is still missing gets no handoff on the board: the
// Registrar's round checks the binding before it logs the welcome. The board saves
// no welcome for that row, so the first build that finds the binding records the
// handoff then. The words say only what this board holds: a missing entry here
// doesn't prove no handoff was recorded elsewhere (Regina's review of #5914), and
// they decide nothing about whether a welcome is owed.
export const welcomeNotShown = "Welcome handoff not shown on this board.";
export const welcomeLabel = saved => saved === handoffOwed ? welcomeHandoff : (saved || welcomeNotShown);
