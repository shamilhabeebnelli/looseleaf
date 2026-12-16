# looseleaf

A collaborative text editor whose core is a YATA sequence CRDT.

Two people type in the same document at the same time. looseleaf decides what the text becomes, the
same way on every replica, without a server arbitrating. Every character carries an id and the ids of
the characters it was typed between, so a merge is a deterministic placement rather than a
last-write-wins guess.

Demo: https://shamilhabeebnelli.github.io/looseleaf/demo/ - two replicas side by side, an offline
toggle and a sync button. Type in both, take one offline, sync, and the page shows what the merge
decided.

## What is here

- `src/document.js` - the CRDT. Blocks of `{ id, left origin, right origin, value }`, tombstones in a
  separate delete set, per-replica clocks, and integration that follows YATA: scan from the left
  origin to the right origin, keep a set of conflicting items and a set of items seen before the
  origin, and break on the first item that cannot be displaced.
- `src/sync.js` - state-vector diffs, a merge function, and an in-memory relay that forwards
  operations and catches newcomers up.
- `src/marks.js` - not a separate file: marks live in `document.js`. A mark is an operation anchored to a
  block, not a range: `{ kind, anchor, on }`. Rendering walks the blocks in order and keeps a per-kind
  state, so a bold run starts where the anchor is and stops where someone turns it off. A deleted anchor
  keeps its place as a tombstone, so deleting the first word of a bold sentence does not un-bold the
  rest.
- `src/undo.js` - per-replica undo and redo. Undoing an insert deletes those blocks; undoing a delete
  inserts the text again as new blocks, because resurrecting deleted ids is not a thing this CRDT does.
- `demo/` - the two-replica page. No server, no build step, plain ES modules.

## Run it

```
node --test test/*.test.js
python3 -m http.server 8000
```

Then open `http://localhost:8000/demo/`.

## The tests are the deliverable

`node --test test/*.test.js` runs 25 tests. The ones that matter:

- **Convergence.** Forty seeds, three replicas, fifty random edits each, delivery over a network that
  drops, delays, reorders and duplicates operations. Every replica must end byte-identical.
- **Replay.** A replica built only from the union of the operation logs must equal the live
  documents.
- **Snapshot plus replay.** A snapshot with its delete set restored must equal the document it came
  from.
- **No interleaving.** Sixty seeds of the "hi mom! / hi dad!" case: two people insert runs at the same
  position, and the merged text must be `hi momdad!` or `hi dadmom!`, never `hi mdaomd!`.
- **Deletes under concurrency.** Two replicas deleting overlapping ranges remove the same characters.
- **Marks under concurrency.** Thirty seeds of random edits, deletes and bold/italic marks across three
  replicas: the text and the formatting spans must match on every replica. Plus the targeted cases: a
  deleted anchor keeps the formatting, concurrent marks on the same anchor settle identically, and a
  mark that arrives before its anchor waits for it.

A regression in any of them fails CI. Two bugs were found this way and are worth naming, because both
are the kind of thing that looks fine until it is not:

1. Deletes were originally operations carrying their own id, so a state vector could never ask for a
   delete it had missed. They are now a delete set, synced separately from the insert log.
2. Delete-set entries were being counted as "seen" clocks, which made a replica believe it had
   operations it never received, and characters silently went missing.

## Where it does badly, stated plainly

- **Tombstones grow forever.** A deleted character stays in the block list so later operations can
  still refer to it. Nothing compacts them. A document edited for a long time keeps every character it
  ever had, deleted or not.
- **Memory is per character.** Yjs gets its speed from run-length encoding: a typed word is one item.
  Here every character is an object with three fields and an id array. Measured on Node 22 with
  `--expose-gc`: 22,500 characters took 6.4 MB, about 297 bytes per character. The demo is fine; a
  novel is not.
- **Marks are format state, not ranges.** Bold starts at an anchor character and continues until
  something turns it off. That is what makes it drift-free under concurrent edits, and it is also the
  limitation: there is no way to say "bold exactly these five words" other than turning bold off after
  them, and if someone inserts at that boundary the anchor rule decides, not the selection you had in
  mind. Range anchors would need their own CRDT and are not built.
- **Marks do not survive a delete of their own text as a range.** Deleting a bold word leaves its
  anchor as a tombstone, so the formatting continues after it; that is intended, but it means deleting
  the last word of a bold sentence does not end the bold.
- **Sync sends the whole delete set every time.** It is idempotent and simple; it is not compact. Yjs
  compresses delete sets into ranges for exactly this reason.
- **No server-side persistence, auth or access control.** The relay is in memory. The demo has no
  server at all.
- **Position lookup is linear.** Finding the block at a text index walks the array, so typing in a very
  large document slows down; Yjs keeps a search marker for this. Measured: 200 inserts in the middle of
  a 22,500 character document took 429 ms, roughly 2 ms each.

## Licence

GPL-3.0-or-later for the application, LGPL-3.0-or-later for the reusable modules (`document.js`,
`sync.js`, `undo.js`). See `LICENSE` and `LICENSE.LGPL`. No MIT.
