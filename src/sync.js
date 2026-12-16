export function diff(from, to) {
  return { ops: from.opsSince(to.stateVector()), deleted: from.deletions() };
}

export function merge(to, payload) {
  if (payload.deleted && payload.deleted.length) to.applyDeletions(payload.deleted);
  let applied = 0;
  for (const op of payload.ops || []) {
    if (to.apply(op)) applied += 1;
  }
  return applied;
}

export function sync(left, right) {
  const forward = diff(left, right);
  const backward = diff(right, left);
  const appliedRight = merge(right, forward);
  const appliedLeft = merge(left, backward);
  return { appliedRight, appliedLeft };
}

export class Relay {
  constructor() {
    this.members = new Set();
    this.archive = [];
  }

  join(document) {
    this.members.add(document);
    return document;
  }

  leave(document) {
    this.members.delete(document);
  }

  publish(document, payload) {
    this.archive.push(...(payload.ops || []));
    let delivered = 0;
    for (const member of this.members) {
      if (member === document) continue;
      delivered += merge(member, payload);
    }
    return delivered;
  }

  catchUp(document) {
    let delivered = 0;
    for (const member of this.members) {
      if (member === document) continue;
      delivered += merge(document, diff(member, document));
    }
    return delivered;
  }
}
