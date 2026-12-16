import test from "node:test";
import assert from "node:assert/strict";
import { Document } from "../src/document.js";

const mulberry32 = (seed) => () => {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const words = ["alpha", "beta", "gamma", "delta", " the ", " a ", "word", " x "];

const shuffled = (items, random) => {
  const copy = items.slice();
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
};

const replicaSet = (names) => names.map((name) => new Document(name));

const settle = (docs) => {
  for (let pass = 0; pass < 3; pass += 1) {
    for (const from of docs) {
      for (const to of docs) {
        if (from === to) continue;
        to.applyDeletions(from.deletions());
        for (const op of from.opsSince(to.stateVector())) to.apply(op);
      }
    }
  }
};

const drain = (docs, inbox, random) => {
  for (const doc of docs) {
    const queue = shuffled(inbox.get(doc.replica) || [], random);
    doc.applyDeletions(queue.deletions || []);
    for (const op of queue) {
      doc.apply(op);
      if (random() < 0.35) doc.apply(op);
    }
  }
};

test("three replicas converge under shuffled, duplicated and delayed delivery", () => {
  for (let seed = 1; seed <= 40; seed += 1) {
    const random = mulberry32(seed);
    const docs = replicaSet(["a", "b", "c"]);
    docs[0].insert(0, "the quick brown fox");
    const inbox = new Map(docs.map((doc) => [doc.replica, []]));
    for (let step = 0; step < 50; step += 1) {
      const doc = docs[Math.floor(random() * docs.length)];
      const length = doc.text().length;
      if (random() < 0.7) {
        doc.insert(Math.floor(random() * (length + 1)), words[Math.floor(random() * words.length)]);
      } else if (length > 0) {
        doc.remove(Math.floor(random() * length), 1 + Math.floor(random() * 3));
      }
      for (const other of docs) {
        if (other === doc || random() > 0.55) continue;
        inbox.get(other.replica).push(...doc.opsSince(other.stateVector()));
      }
    }
    for (let pass = 0; pass < 3; pass += 1) drain(docs, inbox, random);
    settle(docs);
    const texts = docs.map((doc) => doc.text());
    assert.equal(texts[0], texts[1], `seed ${seed} diverged: ${JSON.stringify(texts)}`);
    assert.equal(texts[1], texts[2], `seed ${seed} diverged: ${JSON.stringify(texts)}`);
  }
});

test("a replica built only from the operation log matches the live documents", () => {
  for (let seed = 41; seed <= 60; seed += 1) {
    const random = mulberry32(seed);
    const docs = replicaSet(["a", "b"]);
    docs[0].insert(0, "start");
    const inbox = new Map(docs.map((doc) => [doc.replica, []]));
    for (let step = 0; step < 30; step += 1) {
      const doc = docs[Math.floor(random() * docs.length)];
      const length = doc.text().length;
      if (random() < 0.65) doc.insert(Math.floor(random() * (length + 1)), words[Math.floor(random() * words.length)]);
      else if (length > 0) doc.remove(Math.floor(random() * length), 1);
      for (const other of docs) {
        if (other !== doc) inbox.get(other.replica).push(...doc.opsSince(other.stateVector()));
      }
    }
    for (let pass = 0; pass < 2; pass += 1) drain(docs, inbox, random);
    settle(docs);
    const log = [];
    for (const doc of docs) log.push(...doc.opsSince({}));
    const rebuilt = new Document("replay");
    for (const op of shuffled(log, random)) rebuilt.apply(op);
    rebuilt.applyDeletions(docs[0].deletions());
    assert.equal(rebuilt.text(), docs[0].text(), `seed ${seed}`);
    assert.equal(rebuilt.text(), docs[1].text(), `seed ${seed}`);
  }
});

test("a snapshot plus its operations equals the live document", () => {
  const doc = new Document("a");
  doc.insert(0, "one two three");
  doc.remove(4, 4);
  doc.insert(4, "four");
  const snapshot = doc.snapshot();
  const restored = Document.fromSnapshot(snapshot);
  assert.equal(restored.text(), doc.text());
  const replayed = new Document("b");
  for (const op of doc.opsSince({})) replayed.apply(op);
  replayed.applyDeletions(doc.deletions());
  assert.equal(replayed.text(), doc.text());
});

test("concurrent runs never interleave, over many seeds", () => {
  for (let seed = 100; seed < 160; seed += 1) {
    const random = mulberry32(seed);
    const base = new Document("base");
    base.insert(0, "hi !");
    const alice = Document.fromSnapshot(base.snapshot());
    const bob = Document.fromSnapshot(base.snapshot());
    alice.replica = "alice";
    bob.replica = "bob";
    alice.insert(3, "mom");
    bob.insert(3, "dad");
    const merged = Document.fromSnapshot(base.snapshot());
    const queue = shuffled([...alice.opsSince({}), ...bob.opsSince({})], random);
    for (const op of queue) merged.apply(op);
    const text = merged.text();
    assert.ok(text.includes("mom"), `seed ${seed}: ${text}`);
    assert.ok(text.includes("dad"), `seed ${seed}: ${text}`);
    assert.match(text, /^hi (momdad|dadmom)!$/, `seed ${seed} interleaved: ${text}`);
  }
});

test("deletes from two replicas remove the same characters", () => {
  const base = new Document("a");
  base.insert(0, "abcdef");
  const alice = Document.fromSnapshot(base.snapshot());
  const bob = Document.fromSnapshot(base.snapshot());
  alice.replica = "alice";
  bob.replica = "bob";
  const fromAlice = alice.remove(1, 2);
  const fromBob = bob.remove(3, 2);
  const merged = Document.fromSnapshot(base.snapshot());
  for (const op of [...fromAlice, ...fromBob]) merged.apply(op);
  assert.equal(merged.text(), "af");
});

test("marks converge under concurrent edits and marks", () => {
  const mulberry32 = (seed) => () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let seed = 300; seed < 330; seed += 1) {
    const random = mulberry32(seed);
    const docs = replicaSet(["a", "b", "c"]);
    docs[0].insert(0, "the quick brown fox");
    const inbox = new Map(docs.map((doc) => [doc.replica, []]));
    for (let step = 0; step < 40; step += 1) {
      const doc = docs[Math.floor(random() * docs.length)];
      const length = doc.text().length;
      const roll = random();
      if (roll < 0.5) {
        doc.insert(Math.floor(random() * (length + 1)), words[Math.floor(random() * words.length)]);
      } else if (roll < 0.65 && length) {
        doc.remove(Math.floor(random() * length), 1);
      } else if (length) {
        doc.mark(Math.floor(random() * length), random() < 0.5 ? "bold" : "italic", random() < 0.6);
      }
      for (const other of docs) {
        if (other === doc || random() > 0.5) continue;
        inbox.get(other.replica).push(...doc.opsSince(other.stateVector()));
      }
    }
    for (let pass = 0; pass < 3; pass += 1) drain(docs, inbox, random);
    settle(docs);
    const shapes = docs.map((doc) => JSON.stringify(doc.spans()));
    assert.equal(shapes[0], shapes[1], `seed ${seed} spans diverged`);
    assert.equal(shapes[1], shapes[2], `seed ${seed} spans diverged`);
    assert.equal(docs[0].text(), docs[1].text(), `seed ${seed} text diverged`);
  }
});
