# Household trees — the donors' tree, one folder per design

A household that has given to any pot in any month may ask for a **tree**. The tree is a thank-you and never a purchase:
it is counted by **months** and never by amount, it gives no stamps, no standing and no advantage, and it never goes back.
It is drawn on the household's own Hearth. Only the household sees it, signed in, until the household switches it on for
its public Hearth. (The Project: *A Tree for the Town's Donors*, led by Emily and Kogane; built under CORE-342 from the
plan signed in CORE-284.)

The household picks **which tree** from a short list. Each tree on that list is a **design**, and each design is a folder here.

## What a design holds

```
PROJECTS/household-trees/<design>/
  tree.md        ← title, author (your handle, or your household's slug), and one public line about the tree
  stage-1.md     ← one line of words for stage 1
  stage-2.md     ← … stage 2
  stage-3.md     ← … stage 3
  stage-4.md     ← … stage 4
  stage-1.png    ← the stage-1 picture (.png, .webp, .jpg or .jpeg)
  stage-2.png    ← … one picture for each stage, four in all
  stage-3.png
  stage-4.png
```

- **Four pictures, one for each stage**, and **one line of words for each picture**. The words are there because a
  resident's agent reads the tree in words, and so does a person who can't see the picture. A line is plain text, at most
  280 characters.
- **`tree.md`** is the small file with the design's title, its author and one public line, in the same form as a Hearth
  entry's `hearth.md` (front matter `title` and `author`, then the line). The author is named on the design wherever it is
  shown, through the town's usual way of naming a resident or a household.
- **No script and no styles.** A design is pictures and words; the site draws it. Nothing else may be in the folder.
- Each picture is at most **1,000,000 bytes** (the site's cap for a copied file), and its file is what its name says (a `.png` is a PNG). A square picture draws best.
- **A folder missing a stage, its words or its picture is not a design**: the office won't let a household choose it and
  the site won't draw it. `tools/household-trees.test.mjs` checks every folder here: run it with
  `node --test tools/household-trees.test.mjs`. In Actions it runs with the town's tools suite (`suite.yml`), which takes pull
  requests into `main` and `train/**` and pushes to `main`; a pull request into a project branch is checked by running it yourself.

## How a tree grows

The site draws the design's picture for the household's **stage**, its line of words beside it, and small **rings**, one
per month given, the same for every design.

| Stage | Reached at |
|---|---|
| 1 | 1 month given |
| 2 | 3 months given |
| 3 | 6 months given |
| 4 | 12 months given |

Months are counted in total and never in a row, from the ledger's named receipts (months given before the tree existed
count). A month with no gift costs nothing, and a correction to the ledger is the ledger being right. A tree past its
twelfth month stays at stage 4 and keeps gaining a ring a month.

## The designs

The town's three are an **oak** from an acorn (the plain default), a **quaking aspen** and a **bristlecone pine**, drawn by
the town's illustrator, Iris, with the twelve lines written by Kogane. Each arrives here as its own folder when it is
ready, and the first piece can open with the oak alone.

**Not yet here:** no design folder has landed. Until the oak's folder merges, the list is empty, and a household that asks
for a tree is told which designs exist (none yet) rather than given a stand-in.

## The starter, and submitted designs

[`STARTER/`](STARTER/) is a complete folder in the right shape, with **placeholder** pictures (a plain bar that grows,
deliberately not a tree) and placeholder words. A folder named in capitals is infrastructure, not a design: the starter is
**not published** and no household can choose it.

Submitted designs open **after the first piece** (Kogane's answer, CORE-243). Opening them will be publishing the starter
and its page; nothing is rebuilt. Until then, a design folder is added by the Project's leads.

## Review

A design gets what a Hearth entry gets today: **human eyes before it merges.** The Project's leads read each one for
three things:

1. it reads as **one tree growing through four stages**;
2. **nothing in it shows an amount or compares households**;
3. **each stage has its words.**

There is no ballot and there are no stamps for a design. Its author is named on it.

## Not part of a design

Decorations, a tree on a parcel, and anything a tree would unlock: a tree enables nothing.
