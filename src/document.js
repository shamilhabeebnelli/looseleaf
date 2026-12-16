const key = (id) => `${id[0]}@${id[1]}`;

const sameId = (a, b) => {
  if (!a || !b) return a === b;
  return a[0] === b[0] && a[1] === b[1];
};

const compareIds = (a, b) => {
  if (sameId(a, b)) return 0;
  if (!a) return -1;
  if (!b) return 1;
  if (a[0] === b[0]) return a[1] < b[1] ? -1 : 1;
  return a[0] < b[0] ? -1 : 1;
};

export class Document {
  constructor(replica) {
    this.replica = replica;
    this.blocks = [];
    this.clock = 0;
    this.log = [];
    this.pending = [];
    this.seen = new Map();
    this.clocks = new Map();
    this.deleted = new Set();
    this.marks = [];
  }

  get length() {
    return this.blocks.reduce((count, block) => count + (this.isDeleted(block.id) ? 0 : 1), 0);
  }

  blockAtIndex(index) {
    const position = this.blockAtTextIndex(index);
    return position === null ? null : this.blocks[position];
  }

  mark(index, kind, on) {
    const block = this.blockAtIndex(index);
    if (!block) return null;
    this.clock += 1;
    const op = { t: "m", id: [this.replica, this.clock], a: block.id, k: kind, on: on ? 1 : 0 };
    this.remember(op.id);
    this.log.push(op);
    this.marks.push({ id: op.id, anchor: block.id, kind, on: Boolean(on) });
    return op;
  }

  spans() {
    const byAnchor = new Map();
    for (const mark of this.marks) {
      const anchorKey = key(mark.anchor);
      const list = byAnchor.get(anchorKey) || [];
      list.push(mark);
      byAnchor.set(anchorKey, list);
    }
    const state = new Map();
    const out = [];
    let current = null;
    for (const block of this.blocks) {
      const here = byAnchor.get(key(block.id));
      if (here) {
        for (const mark of here.slice().sort((left, right) => compareIds(left.id, right.id))) {
          state.set(mark.kind, mark.on);
        }
      }
      if (this.isDeleted(block.id)) continue;
      const active = [...state.entries()].filter(([, on]) => on).map(([kind]) => kind).sort().join(",");
      if (current && current.marks === active) current.text += block.value;
      else {
        current = { text: block.value, marks: active };
        out.push(current);
      }
    }
    return out;
  }

  marksAt(index) {
    const spans = this.spans();
    let seen = 0;
    for (const span of spans) {
      if (index < seen + span.text.length) return span.marks ? span.marks.split(",") : [];
      seen += span.text.length;
    }
    return [];
  }

  isDeleted(id) {
    return this.deleted.has(key(id));
  }

  text() {
    let out = "";
    for (const block of this.blocks) {
      if (!this.isDeleted(block.id)) out += block.value;
    }
    return out;
  }

  indexOfId(id) {
    for (let position = 0; position < this.blocks.length; position += 1) {
      if (sameId(this.blocks[position].id, id)) return position;
    }
    return -1;
  }

  blockAtTextIndex(index) {
    if (index < 0) return null;
    let seen = 0;
    for (let position = 0; position < this.blocks.length; position += 1) {
      const block = this.blocks[position];
      if (this.isDeleted(block.id)) continue;
      if (seen === index) return position;
      seen += 1;
    }
    return null;
  }

  neighbors(index) {
    const leftPosition = this.blockAtTextIndex(index - 1);
    const rightPosition = this.blockAtTextIndex(index);
    return {
      left: leftPosition === null ? null : this.blocks[leftPosition].id,
      right: rightPosition === null ? null : this.blocks[rightPosition].id,
    };
  }

  insert(index, text) {
    const ops = [];
    let cursor = index;
    for (const character of text) {
      const { left, right } = this.neighbors(cursor);
      this.clock += 1;
      const block = { id: [this.replica, this.clock], left, right, value: character };
      const op = { t: "i", id: block.id, l: left, r: right, v: character };
      const position = this.place(block);
      if (position < 0) {
        this.pending.push(op);
        continue;
      }
      this.blocks.splice(position, 0, block);
      this.log.push(op);
      this.seen.set(key(block.id), op);
      this.remember(block.id);
      ops.push(op);
      cursor += 1;
    }
    return ops;
  }

  remove(index, count) {
    const ops = [];
    let removed = 0;
    let cursor = index;
    while (removed < count) {
      const position = this.blockAtTextIndex(cursor);
      if (position === null) break;
      const block = this.blocks[position];
      this.deleted.add(key(block.id));
      const op = { t: "d", id: block.id };
      this.log.push(op);
      ops.push(op);
      removed += 1;
    }
    return ops;
  }

  place(block) {
    const leftPosition = block.left ? this.indexOfId(block.left) : -1;
    if (block.left && leftPosition < 0) return -1;
    if (block.right && this.indexOfId(block.right) < 0) return -1;
    let anchor = leftPosition;
    let scan = leftPosition + 1;
    const conflicting = new Set();
    const beforeOrigin = new Set();
    while (scan < this.blocks.length) {
      const other = this.blocks[scan];
      if (block.right && sameId(other.id, block.right)) break;
      beforeOrigin.add(scan);
      conflicting.add(scan);
      if (sameId(other.left, block.left)) {
        if (compareIds(other.id, block.id) < 0) {
          anchor = scan;
          conflicting.clear();
        } else if (sameId(other.right, block.right)) {
          break;
        }
      } else if (other.left && beforeOrigin.has(this.indexOfId(other.left))) {
        if (!conflicting.has(this.indexOfId(other.left))) {
          anchor = scan;
          conflicting.clear();
        }
      } else {
        break;
      }
      scan += 1;
    }
    return anchor + 1;
  }

  apply(op) {
    if (op.t === "i") {
      if (this.seen.has(key(op.id))) return true;
      const block = { id: op.id, left: op.l, right: op.r, value: op.v };
      const position = this.place(block);
      if (position < 0) {
        if (!this.pending.some((held) => sameId(held.id, op.id))) this.pending.push(op);
        return false;
      }
      this.blocks.splice(position, 0, block);
      this.seen.set(key(op.id), op);
      this.log.push(op);
      this.remember(op.id);
      if (op.id[0] === this.replica && op.id[1] > this.clock) this.clock = op.id[1];
      this.drain();
      return true;
    }
    if (op.t === "m") {
      if (this.seen.has(key(op.id))) return true;
      if (this.indexOfId(op.a) < 0) {
        if (!this.pending.some((held) => sameId(held.id, op.id))) this.pending.push(op);
        return false;
      }
      this.seen.set(key(op.id), op);
      this.log.push(op);
      this.remember(op.id);
      if (op.id[0] === this.replica && op.id[1] > this.clock) this.clock = op.id[1];
      this.marks.push({ id: op.id, anchor: op.a, kind: op.k, on: Boolean(op.on) });
      this.drain();
      return true;
    }
    if (op.t === "d") {
      const position = this.indexOfId(op.id);
      if (position < 0) {
        if (!this.pending.some((held) => sameId(held.id, op.id))) this.pending.push(op);
        return false;
      }
      if (this.isDeleted(op.id)) return true;
      this.deleted.add(key(op.id));
      this.log.push(op);
      this.drain();
      return true;
    }
    return false;
  }

  drain() {
    let progressed = true;
    while (progressed) {
      progressed = false;
      const held = this.pending;
      this.pending = [];
      for (const op of held) {
        if (this.apply(op)) progressed = true;
        else if (!this.pending.some((other) => sameId(other.id, op.id))) this.pending.push(op);
      }
    }
  }

  remember(id) {
    const clocks = this.clocks.get(id[0]) || new Set();
    clocks.add(id[1]);
    this.clocks.set(id[0], clocks);
  }

  stateVector() {
    const vector = {};
    for (const [replica, clocks] of this.clocks) {
      let contiguous = 0;
      while (clocks.has(contiguous + 1)) contiguous += 1;
      vector[replica] = contiguous;
    }
    return vector;
  }

  opsSince(vector) {
    return this.log.filter((op) => op.t !== "d" && op.id[1] > (vector[op.id[0]] || 0));
  }

  markOps() {
    return this.log.filter((op) => op.t === "m");
  }

  deletions() {
    return [...this.deleted];
  }

  applyDeletions(keys) {
    for (const entry of keys) this.deleted.add(entry);
    this.drain();
  }

  snapshot() {
    return {
      replica: this.replica,
      blocks: this.blocks.map((block) => ({ id: block.id, left: block.left, right: block.right, value: block.value })),
      deleted: [...this.deleted],
      marks: this.marks.map((mark) => ({ id: mark.id, anchor: mark.anchor, kind: mark.kind, on: mark.on })),
      clock: this.clock,
    };
  }

  static fromSnapshot(snapshot) {
    const document = new Document(snapshot.replica);
    document.blocks = snapshot.blocks.map((block) => ({ ...block }));
    document.clock = snapshot.clock;
    document.log = [];
    document.deleted = new Set(snapshot.deleted || []);
    document.marks = (snapshot.marks || []).map((mark) => ({ ...mark }));
    for (const block of document.blocks) {
      document.seen.set(key(block.id), { t: "i", id: block.id, l: block.left, r: block.right, v: block.value });
      document.remember(block.id);
    }
    return document;
  }
}
