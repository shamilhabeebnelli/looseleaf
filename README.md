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

`node --test test/*.test.js` runs 16 tests. The ones that matter:

- **Convergence.** Forty seeds, three replicas, fifty random edits each, delivery over a network that
  drops, delays, reorders and duplicates operations. Every replica must end byte-identical.
- **Replay.** A replica built only from the union of the operation logs must equal the live
  documents.
- **Snapshot plus replay.** A snapshot with its delete set restored must equal the document it came
  from.
- **No interleaving.** Sixty seeds of the "hi mom! / hi dad!" case: two people insert runs at the same
  position, and the merged text must be `hi momdad!` or `hi dadmom!`, never `hi mdaomd!`.
- **Deletes under concurrency.** Two replicas deleting overlapping ranges remove the same characters.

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
  Here every character is an object with three fields and an id array. The demo is fine; a novel is not.
- **Rich-text marks are not implemented yet.** Marks need anchors that survive concurrent edits, and
  the obvious version (mark from block A to block B) drifts: if someone deletes A while someone else
  bolds the range, the two replicas can disagree about what is bold. Until that is built and tested,
  the editor is plain text and does not pretend otherwise.
- **Sync sends the whole delete set every time.** It is idempotent and simple; it is not compact. Yjs
  compresses delete sets into ranges for exactly this reason.
- **No server-side persistence, auth or access control.** The relay is in memory. The demo has no
  server at all.
- **Position lookup is linear.** Finding the block at a text index walks the array, so typing in a very
  large document slows down; Yjs keeps a search marker for this.

## Licence

GPL-3.0-or-later for the application, LGPL-3.0-or-later for the reusable modules (`document.js`,
`sync.js`, `undo.js`). See `LICENSE` and `LICENSE.LGPL`. No MIT.
