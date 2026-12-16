import test from "node:test";
import assert from "node:assert/strict";
import { Document } from "../src/document.js";
import { diff, merge, sync } from "../src/sync.js";

const spansOf = (document) => document.spans().map((span) => [span.text, span.marks]);

test("a mark from the first character covers the text", () => {
  const doc = new Document("a");
  doc.insert(0, "plain bold");
  doc.mark(6, "bold", true);
  assert.deepEqual(spansOf(doc), [["plain ", ""], ["bold", "bold"]]);
});

test("a mark turned off splits the run", () => {
  const doc = new Document("a");
  doc.insert(0, "one two three");
  doc.mark(0, "bold", true);
  doc.mark(4, "bold", false);
  assert.deepEqual(spansOf(doc), [["one ", "bold"], ["two three", ""]]);
});

test("typing inside a marked run inherits the mark", () => {
  const doc = new Document("a");
  doc.insert(0, "hello world");
  doc.mark(0, "bold", true);
  doc.mark(5, "bold", false);
  doc.insert(3, "XX");
  assert.deepEqual(spansOf(doc), [["helXXlo", "bold"], [" world", ""]]);
});

test("deleting the anchor keeps the formatting on both replicas", () => {
  const base = new Document("base");
  base.insert(0, "keep this bold");
  const alice = Document.fromSnapshot(base.snapshot());
  const bob = Document.fromSnapshot(base.snapshot());
  alice.replica = "alice";
  bob.replica = "bob";
  const bold = alice.mark(10, "bold", true);
  const cut = bob.remove(0, 5);
  merge(alice, { ops: cut, deleted: bob.deletions() });
  merge(bob, { ops: [bold] });
  assert.equal(alice.text(), bob.text());
  assert.deepEqual(spansOf(alice), spansOf(bob));
  assert.deepEqual(spansOf(alice), [["this ", ""], ["bold", "bold"]]);
});

test("concurrent marks at the same anchor settle the same way", () => {
  const base = new Document("base");
  base.insert(0, "abcdef");
  const alice = Document.fromSnapshot(base.snapshot());
  const bob = Document.fromSnapshot(base.snapshot());
  alice.replica = "alice";
  bob.replica = "bob";
  const on = alice.mark(2, "italic", true);
  const off = bob.mark(2, "italic", false);
  merge(alice, { ops: [off] });
  merge(bob, { ops: [on] });
  assert.deepEqual(spansOf(alice), spansOf(bob));
});

test("marks travel with a sync and survive a snapshot", () => {
  const alice = new Document("alice");
  alice.insert(0, "bold words here");
  alice.mark(0, "bold", true);
  alice.mark(5, "bold", false);
  const bob = new Document("bob");
  sync(alice, bob);
  assert.deepEqual(spansOf(bob), spansOf(alice));
  const restored = Document.fromSnapshot(alice.snapshot());
  assert.deepEqual(spansOf(restored), spansOf(alice));
});

test("marksAt reports the marks at a text position", () => {
  const doc = new Document("a");
  doc.insert(0, "bold plain");
  doc.mark(0, "bold", true);
  doc.mark(5, "bold", false);
  assert.deepEqual(doc.marksAt(1), ["bold"]);
  assert.deepEqual(doc.marksAt(7), []);
});

test("a mark that arrives before its anchor waits for it", () => {
  const source = new Document("a");
  source.insert(0, "anchor");
  source.mark(0, "bold", true);
  const target = new Document("b");
  const payload = diff(source, target);
  const markOp = payload.ops.find((op) => op.t === "m");
  const inserts = payload.ops.filter((op) => op.t === "i");
  target.apply(markOp);
  assert.deepEqual(spansOf(target), []);
  for (const op of inserts) target.apply(op);
  assert.deepEqual(spansOf(target), [["anchor", "bold"]]);
});
