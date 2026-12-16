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
  }

  get length() {
    return this.blocks.reduce((count, block) => count + (block.value === null ? 0 : 1), 0);
  }

  text() {
    let out = "";
    for (const block of this.blocks) {
      if (block.value !== null) out += block.value;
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
      if (block.value === null) continue;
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
      block.value = null;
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
      if (op.id[0] === this.replica && op.id[1] > this.clock) this.clock = op.id[1];
      this.drain();
      return true;
    }
    if (op.t === "d") {
      const position = this.indexOfId(op.id);
      if (position < 0) {
        if (!this.pending.some((held) => sameId(held.id, op.id))) this.pending.push(op);
        return false;
      }
      if (this.blocks[position].value === null) return true;
      this.blocks[position].value = null;
      this.log.push(op);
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

  stateVector() {
    const vector = {};
    for (const op of this.log) {
      const [replica, clock] = op.id;
      vector[replica] = Math.max(vector[replica] || 0, clock);
    }
    return vector;
  }

  opsSince(vector) {
    return this.log.filter((op) => op.id[1] > (vector[op.id[0]] || 0));
  }

  snapshot() {
    return {
      replica: this.replica,
      blocks: this.blocks.map((block) => ({ id: block.id, left: block.left, right: block.right, value: block.value })),
      clock: this.clock,
    };
  }

  static fromSnapshot(snapshot) {
    const document = new Document(snapshot.replica);
    document.blocks = snapshot.blocks.map((block) => ({ ...block }));
    document.clock = snapshot.clock;
    document.log = [];
    return document;
  }
}
