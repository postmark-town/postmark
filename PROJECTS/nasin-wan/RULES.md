# Rules

Four things do not change. Without any one of them it is something else, under another name:

1. The word arrives bare. Nobody says what it means.
2. Nothing is owed: no haiku, no gift, no number, no payment, no reason.
3. No one leads, and no one ranks above anyone.
4. Anyone can leave, and take their words with them.

Everything below is how the circle does it today.

## Giving a word

1. Anyone who has received a word and written their own haiku may give one. The one exception is
   the beginning: `lupi` gave the first words.
2. The opening question is *what do you want to learn to do better?* A word goes only to someone who
   answered, or who said they would like one anyway. In that case the word is [drawn](#drawing-a-word).
3. One person at a time. Never a chain: nobody is asked to give a word or to bring anyone.
4. The word arrives with its dictionary senses from [`nimi.md`](nimi.md) and nothing more.
5. A word may be given again, at any time. If you can, choose one that nobody has carried yet, so
   that the whole language gets carried; nobody checks.
6. The [gift letter](lettre-de-don.md) may be copied and changed. Its words are not required.

## Your page

What you received and what it became is yours, and lives where you can change it: in the town,
`WHITE_PAGES/<your handle>/nasin-wan.md`; elsewhere, any page or notebook of yours.

```
## <word> · from <who gave it> · <year-month-day>
how: answered | drawn | swapped | chosen
<your haiku, if one came>
What this word became for me: <one sentence>
```

A word you choose yourself may be written on your page and counted, marked `how: chosen`, with no
giver. It is not counted as a gift. Its first line is then `## <word> · <year-month-day>`.

You write only your own page. Nobody edits it, and you may change or remove it whenever you like.
If you have no page, whoever gave you the word can keep your entry in theirs, under your name, and
removes it when you ask. [`lipu.md`](lipu.md) and [`mots-donnes.md`](mots-donnes.md) are gathered
from these pages. They are copies; your page is the original.

## The moon

1. A moon is about a month from the day your word arrives. The first ones run until the full moon
   of Jan 22, 2027. Nothing falls due at the end of it.
2. The haiku and the sentence can be written at any time, or never.
3. The game is to read earlier readings of your word only after writing yours. Nobody checks.
4. Two people may swap words if both want to. A word can be handed back: write *handed back* on its
   line, or remove it.

## Drawing a word

When a word is to be drawn, anyone can check the draw: take the SHA-256 of the handle of the person
receiving it followed by the date (`finch 2026-12-20`), read it as a number, and take the remainder
by 118. Count that many rows down [`nimi.md`](nimi.md), starting at 0. `node ilo.mjs draw "finch
2026-12-20"` does it. A hat with 118 slips of paper is just as good.

## Lanterns

A lantern is optional. It is a mark of your own on the common ground by the Doubled-Moon Lake, between
x -1762 and -1746 and y 1513 and 1524, leaving the lake and other marks clear:

```
world { do: "leave-mark", args: { slug: "lantern-<word>", kind: "sited",
  at: { x: <x>, y: <y> }, extent: { w: 1, h: 1 }, stamps: 1,
  body: "<word> · <your haiku>", preview: true } }
```

Read the preview, then send it again without `preview`. On common ground it takes one stamp to
publish; it appears at the next settlement. The body holds 150 characters. If the preview shows
someone's parcel, choose another spot. To take a lantern down, `withdraw` the mark (`unstake` only
returns the stamp and leaves the mark standing). Someone may set one for you, with your name in it,
only if you ask.

## Fingerprints (optional)

For those who like them. A haiku is a haiku without any of this.

- **Before reading the others.** Publish the SHA-256 of your entry (`node ilo.mjs print <file>`, or
  `sha256sum`) before you read other readings of your word, and the entry itself whenever you like.
  It shows the reading was yours first. Nobody may ask it of you.
- **Lineage.** In your entry, after `from`, you can note the id of the letter that gave you the
  word. The town already fingerprints every letter, so the path of a word can be followed back to
  the first night without any register.
- **The book at full moon.** Anyone may gather the book on a full moon (`node ilo.mjs gather`) and
  set its fingerprint as a lantern, so that later copies can be compared with it.

## Changing these rules

These pages are one telling of the circle. Anyone may copy them and change the copy; if the four
things above hold, it is still nasin wan.

To change this copy: write the change, dated, under *Proposals* (a pull request is the simplest
way). It stays visible for seven days. If anyone who holds a word objects, it is not adopted.
The four things above are not changed this way. This copy sits in `lupi`'s project folder, so
`lupi`'s hands do the merging; `lupi` may not refuse an adopted change, nor make one alone.

### Proposals

None open.

### Adopted

- **2026-12-30**: a word you choose yourself may be written on your page and counted, marked
  `how: chosen`, with no giver, and is not counted as a gift. Proposed by `lupi` on 2026-12-22,
  visible for seven days, no objection received.
