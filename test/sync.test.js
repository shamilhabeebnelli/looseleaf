import test from "node:test";
import assert from "node:assert/strict";
import { Document } from "../src/document.js";
import { Relay, diff, merge, sync } from "../src/sync.js";
import { History } from "../src/undo.js";

test("sync brings two replicas to the same text both ways", () => {
  const alice = new Document("alice");
  const bob = new Document("bob");
  alice.insert(0, "shared start");
  sync(alice, bob);
  alice.insert(6, " alice");
  bob.insert(6, " bob");
  bob.remove(0, 1);
  sync(alice, bob);
  assert.equal(alice.text(), bob.text());
  assert.match(alice.text(), /alice/);
  assert.match(alice.text(), /bob/);
});

test("syncing twice changes nothing", () => {
  const alice = new Document("alice");
  const bob = new Document("bob");
  alice.insert(0, "abc");
  sync(alice, bob);
  const before = bob.text();
  const second = sync(alice, bob);
  assert.equal(bob.text(), before);
  assert.equal(second.appliedRight, 0);
  assert.equal(second.appliedLeft, 0);
});

test("a payload can arrive before its operations and still land", () => {
  const source = new Document("a");
  source.insert(0, "hello");
  const target = new Document("b");
  const payload = diff(source, target);
  merge(target, { ops: payload.ops.slice().reverse(), deleted: payload.deleted });
  assert.equal(target.text(), "hello");
});

test("the relay forwards to everyone else and catches newcomers up", () => {
  const relay = new Relay();
  const alice = relay.join(new Document("alice"));
  const bob = relay.join(new Document("bob"));
  alice.insert(0, "hi");
  relay.publish(alice, diff(alice, bob));
  assert.equal(bob.text(), "hi");
  const cara = relay.join(new Document("cara"));
  relay.catchUp(cara);
  assert.equal(cara.text(), "hi");
});

test("undo removes what was typed and redo puts it back", () => {
  const document = new Document("a");
  const history = new History(document);
  history.insert(0, "hello");
  history.insert(5, " world");
  assert.equal(document.text(), "hello world");
  history.undo();
  assert.equal(document.text(), "hello");
  history.redo();
  assert.equal(document.text(), "hello world");
});

test("undo of a delete puts the text back as a new insert", () => {
  const document = new Document("a");
  const history = new History(document);
  history.insert(0, "keep this");
  history.remove(4, 5);
  assert.equal(document.text(), "keep");
  history.undo();
  assert.equal(document.text(), "keep this");
});
