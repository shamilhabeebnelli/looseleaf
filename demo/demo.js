import { Document } from "../src/document.js";
import { diff, merge } from "../src/sync.js";

const panes = {};
const log = document.getElementById("log");
const status = document.getElementById("status");

const say = (line) => {
  const item = document.createElement("li");
  item.textContent = line;
  log.prepend(item);
};

const vectorText = (document) => {
  const vector = document.stateVector();
  const parts = Object.keys(vector).sort().map((replica) => `${replica}:${vector[replica]}`);
  return parts.length ? parts.join("  ") : "empty";
};

const setStatus = (text) => {
  status.textContent = text;
};

const changed = (before, after) => {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start += 1;
  let endBefore = before.length;
  let endAfter = after.length;
  while (endBefore > start && endAfter > start && before[endBefore - 1] === after[endAfter - 1]) {
    endBefore -= 1;
    endAfter -= 1;
  }
  return { start, removed: endBefore - start, inserted: after.slice(start, endAfter) };
};

const escape = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const renderPreview = (name) => {
  const preview = document.querySelector(`[data-preview="${name}"]`);
  const html = panes[name].document.spans().map((span) => {
    const body = escape(span.text);
    if (span.marks.includes("bold") && span.marks.includes("italic")) return `<b><i>${body}</i></b>`;
    if (span.marks.includes("bold")) return `<b>${body}</b>`;
    if (span.marks.includes("italic")) return `<i>${body}</i>`;
    return body;
  }).join("");
  preview.innerHTML = html || '<span class="muted">no text yet</span>';
};

const render = (name) => {
  const { document: doc, textarea, vector } = panes[name];
  const text = doc.text();
  if (textarea.value !== text) textarea.value = text;
  vector.textContent = vectorText(doc);
  renderPreview(name);
};

const build = (name) => {
  const pane = document.querySelector(`.pane[data-pane="${name}"]`);
  panes[name] = {
    document: new Document(name),
    textarea: pane.querySelector("textarea"),
    vector: pane.querySelector(".vector"),
    toggle: pane.querySelector(".toggle"),
    online: true,
  };
  panes[name].toggle.addEventListener("click", () => {
    const state = panes[name];
    state.online = !state.online;
    state.toggle.textContent = state.online ? "online" : "offline";
    state.toggle.classList.toggle("off", !state.online);
    setStatus(`${name} is ${state.online ? "online" : "offline"}`);
  });
  for (const button of pane.querySelectorAll("[data-mark]")) {
    button.addEventListener("click", () => {
      const state = panes[name];
      const kind = button.dataset.mark.split(":")[1];
      const on = button.dataset.on === "1";
      const at = Math.min(state.textarea.selectionStart ?? 0, Math.max(0, state.document.text().length - 1));
      const op = state.document.mark(at, kind, on);
      if (!op) return;
      render(name);
      const other = name === "a" ? "b" : "a";
      if (state.online && panes[other].online) {
        merge(panes[other].document, { ops: [op], deleted: state.document.deletions() });
        render(other);
      }
      say(`${name}: ${kind} ${on ? "on" : "off"} from character ${at}`);
    });
  }

  panes[name].textarea.addEventListener("input", () => {
    const state = panes[name];
    const before = state.document.text();
    const after = state.textarea.value;
    const delta = changed(before, after);
    if (!delta.removed && !delta.inserted) return;
    const ops = [];
    if (delta.removed) ops.push(...state.document.remove(delta.start, delta.removed));
    if (delta.inserted) ops.push(...state.document.insert(delta.start, delta.inserted));
    render(name);
    const other = name === "a" ? "b" : "a";
    if (state.online && panes[other].online) {
      merge(panes[other].document, { ops, deleted: state.document.deletions() });
      render(other);
      setStatus(`${name} sent ${ops.length} operation${ops.length === 1 ? "" : "s"} to ${other}`);
    } else {
      setStatus(`${name} is holding ${ops.length} operation${ops.length === 1 ? "" : "s"} until a sync`);
    }
  });
};

const syncBothWays = () => {
  const a = panes.a.document;
  const b = panes.b.document;
  const toB = diff(a, b);
  const toA = diff(b, a);
  const appliedB = merge(b, toB);
  const appliedA = merge(a, toA);
  render("a");
  render("b");
  say(`sync: ${appliedB} operation(s) to B, ${appliedA} operation(s) to A`);
  if (!appliedA && !appliedB) {
    setStatus("already in sync, nothing to send");
  } else {
    setStatus("merged");
  }
  if (a.text() === b.text()) {
    say(`both replicas agree: ${a.text().length} characters`);
  } else {
    say("the replicas disagree, which should never happen");
  }
};

document.getElementById("sync").addEventListener("click", syncBothWays);
document.getElementById("reset").addEventListener("click", () => {
  for (const name of ["a", "b"]) {
    panes[name].document = new Document(name);
    panes[name].online = true;
    panes[name].toggle.textContent = "online";
    panes[name].toggle.classList.remove("off");
    panes[name].textarea.value = "";
    render(name);
  }
  log.innerHTML = "";
  say("reset: both replicas empty");
  setStatus("in sync");
});

build("a");
build("b");
panes.a.document.insert(0, "The harbour came back one plank at a time.\n");
merge(panes.b.document, diff(panes.a.document, panes.b.document));
render("a");
render("b");
say("start: both replicas hold the same opening line");
