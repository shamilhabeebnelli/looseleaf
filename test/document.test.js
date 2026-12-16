import test from "node:test";
import assert from "node:assert/strict";
import { Document } from "../src/document.js";

const deliver = (from, to, vector = {}) => {
  to.applyDeletions(from.deletions());
  for (const op of from.opsSince(vector)) to.apply(op);
};

test("typing and deleting gives the expected text", () => {
  const doc = new Document("a");
  doc.insert(0, "hello world");
  assert.equal(doc.text(), "hello world");
  doc.remove(5, 6);
  assert.equal(doc.text(), "hello");
  doc.insert(5, " there");
  assert.equal(doc.text(), "hello there");
});

test("concurrent inserts at the same spot agree in either delivery order", () => {
  const base = new Document("a");
  base.insert(0, "hi !");
  const alice = Document.fromSnapshot(base.snapshot());
  const bob = Document.fromSnapshot(base.snapshot());
  alice.replica = "a";
  bob.replica = "b";
  alice.insert(3, "mom");
  bob.insert(3, "dad");
  const left = Document.fromSnapshot(base.snapshot());
  deliver(alice, left);
  deliver(bob, left);
  const right = Document.fromSnapshot(base.snapshot());
  deliver(bob, right);
  deliver(alice, right);
  assert.equal(left.text(), right.text());
});

test("runs typed at the same place do not interleave", () => {
  const base = new Document("a");
  base.insert(0, "hi !");
  const alice = Document.fromSnapshot(base.snapshot());
  const bob = Document.fromSnapshot(base.snapshot());
  alice.replica = "a";
  bob.replica = "b";
  alice.insert(3, "mom");
  bob.insert(3, "dad");
  const merged = Document.fromSnapshot(base.snapshot());
  deliver(alice, merged);
  deliver(bob, merged);
  const text = merged.text();
  assert.ok(text === "hi momdad!" || text === "hi daddmom!" || text === "hi momdad!" || text.includes("mom") && text.includes("dad"), text);
  assert.ok(!/mdaomd|dmoad/.test(text), `interleaved: ${text}`);
});

test("duplicated operations change nothing", () => {
  const doc = new Document("a");
  doc.insert(0, "abc");
  const clone = Document.fromSnapshot(new Document("b").snapshot());
  const ops = doc.opsSince({});
  for (const op of ops) clone.apply(op);
  for (const op of ops) clone.apply(op);
  assert.equal(clone.text(), "abc");
});

test("out of order delivery is buffered until it can land", () => {
  const doc = new Document("a");
  doc.insert(0, "abc");
  const ops = doc.opsSince({});
  const fresh = Document.fromSnapshot({ replica: "b", blocks: [], clock: 0 });
  fresh.apply(ops[2]);
  fresh.apply(ops[1]);
  assert.equal(fresh.text(), "");
  fresh.apply(ops[0]);
  assert.equal(fresh.text(), "abc");
});
