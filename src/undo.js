export class History {
  constructor(document) {
    this.document = document;
    this.done = [];
    this.undone = [];
  }

  insert(index, text) {
    const ops = this.document.insert(index, text);
    if (ops.length) {
      this.done.push({ kind: "insert", index, text, ids: ops.map((op) => op.id) });
      this.undone = [];
    }
    return ops;
  }

  remove(index, count) {
    const text = this.document.text().slice(index, index + count);
    const ops = this.document.remove(index, count);
    if (ops.length) {
      this.done.push({ kind: "remove", index, text });
      this.undone = [];
    }
    return ops;
  }

  undo() {
    const step = this.done.pop();
    if (!step) return null;
    let ops = [];
    if (step.kind === "insert") {
      const ids = new Set(step.ids.map((id) => `${id[0]}@${id[1]}`));
      const position = this.document.blocks.findIndex((block) => ids.has(`${block.id[0]}@${block.id[1]}`));
      if (position < 0) return null;
      const visible = this.document.blocks
        .slice(0, position)
        .filter((block) => !this.document.isDeleted(block.id)).length;
      ops = this.document.remove(visible, step.text.length);
    } else {
      ops = this.document.insert(step.index, step.text);
    }
    this.undone.push(step);
    return ops;
  }

  redo() {
    const step = this.undone.pop();
    if (!step) return null;
    let ops = [];
    if (step.kind === "insert") ops = this.document.insert(step.index, step.text);
    else ops = this.document.remove(step.index, step.text.length);
    this.done.push(step);
    return ops;
  }
}
