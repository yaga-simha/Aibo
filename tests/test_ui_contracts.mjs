#!/usr/bin/env node
/**
 * Aibo — Black-Box UI Structural Contracts & Behavioral Acceptance Tests
 *
 * 1. Static structural contracts on index.html and style.css.
 * 2. Behavioral checks in Node vm + mocked DOM across:
 *    - decision_ui.js (Parallel Axes default, 2D Cluster .ov-radar-svg, label relaxation,
 *      top-tick callout offset, selfGraphForm validation & tag-input Enter handling,
 *      Constraint Bar editable numeric pills + dirty Save + breach tooltips,
 *      Mom-Test pre-processor intact notes + amber banner + checkboxes/stance toggles,
 *      Graveyard dual-shape falsifying evidence)
 *    - app.js, knowledge_ui.js, atlas.js, demo_tour.js (VentureToast tones & auto-dismiss,
 *      validationBets in buildUnifiedTasks / navTaskCount / cycleTaskStatus preserving outcome,
 *      software idea defaulting away from VENDOR RFQ, Runway sync from selfGraph.runwayMonths,
 *      Promote Thought modal -> reload -> fresh ctx -> Kill Tree, Patterns human titles,
 *      Cmd+K Escape capture, Atlas View Options injection into #atlasViewOptionsDynamic,
 *      Demo Tour minimize/expand toggle)
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const APP_DIR = path.resolve(__dirname, "..");

function readAppFile(rel) {
  return fs.readFileSync(path.join(APP_DIR, rel), "utf8");
}

function readCssBundle() {
  const manifest = readAppFile("style.css");
  const imports = [];
  const rx = /@import\s+url\(\s*["']([^"']+)["']\s*\)/g;
  let m;
  while ((m = rx.exec(manifest))) {
    imports.push(m[1]);
  }
  const css = imports.map((rel) => readAppFile(rel.replace(/^\.\//, ""))).join("\n\n");
  return { manifest, imports, css };
}

function loadMetaFromDisk() {
  const readJson = (f) => JSON.parse(fs.readFileSync(path.join(APP_DIR, "meta", f), "utf8"));
  return {
    founderConstraints: readJson("founder_constraints.json"),
    knockouts: readJson("knockouts.json"),
    rubric: readJson("rubric.json"),
    coherenceRules: readJson("coherence_rules.json"),
    ecosystemRules: readJson("ecosystem_rules.json"),
    taxonomy: readJson("taxonomy.json"),
    narrativePolicy: readJson("narrative_policy.json"),
  };
}

// ============================================================================
// Lightweight Mock DOM + HTML Fragment Parser
// ============================================================================

const VOID_TAGS = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input", "link",
  "meta", "param", "source", "track", "wbr", "path", "circle", "rect",
  "line", "polygon",
]);

function decodeEntities(str) {
  return String(str || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&rarr;/g, "→")
    .replace(/&larr;/g, "←")
    .replace(/&times;/g, "×");
}

function toKebab(camel) {
  return String(camel).replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
}

function toCamel(kebab) {
  return String(kebab).replace(/-([a-z0-9])/g, (_, ch) => ch.toUpperCase());
}

function parseAttributes(raw) {
  const attrs = {};
  const rx = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m;
  while ((m = rx.exec(raw))) {
    const name = m[1].toLowerCase();
    const val = m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : m[4] !== undefined ? m[4] : "";
    attrs[name] = decodeEntities(val);
  }
  return attrs;
}

class MockEvent {
  constructor(type, init = {}) {
    this.type = String(type);
    this.bubbles = Boolean(init.bubbles);
    this.cancelable = init.cancelable !== false;
    this.key = init.key || "";
    this.metaKey = Boolean(init.metaKey);
    this.ctrlKey = Boolean(init.ctrlKey);
    this.altKey = Boolean(init.altKey);
    this.shiftKey = Boolean(init.shiftKey);
    this.button = init.button ?? 0;
    this.clientX = init.clientX ?? 0;
    this.clientY = init.clientY ?? 0;
    this.deltaY = init.deltaY ?? 0;
    this.defaultPrevented = false;
    this._stopped = false;
    this.target = init.target || null;
    this.currentTarget = null;
  }
  preventDefault() {
    this.defaultPrevented = true;
  }
  stopPropagation() {
    this._stopped = true;
  }
}

class MockTextNode {
  constructor(text) {
    this.nodeType = 3;
    this._text = String(text ?? "");
    this.parentNode = null;
  }
  get textContent() {
    return this._text;
  }
  set textContent(v) {
    this._text = String(v ?? "");
  }
}

class MockElement {
  constructor(tagName, ownerDocument, attrs = {}) {
    this.nodeType = 1;
    this.tagName = String(tagName || "div").toUpperCase();
    this.ownerDocument = ownerDocument;
    this.attributes = { ...attrs };
    this.childNodes = [];
    this.parentNode = null;
    this._listeners = new Map();
    this._value = undefined;
    this._checked = undefined;
    this._selectedIndex = undefined;
    this._customValidity = "";
    this.returnValue = "";
    this.style = new Proxy({}, {
      set(target, prop, val) {
        target[prop] = val;
        return true;
      },
      get(target, prop) {
        return target[prop] ?? "";
      },
    });
    this.dataset = new Proxy({}, {
      get: (_, prop) => {
        const key = `data-${toKebab(prop)}`;
        return Object.prototype.hasOwnProperty.call(this.attributes, key) ? this.attributes[key] : undefined;
      },
      set: (_, prop, val) => {
        this.attributes[`data-${toKebab(prop)}`] = String(val);
        return true;
      },
      deleteProperty: (_, prop) => {
        delete this.attributes[`data-${toKebab(prop)}`];
        return true;
      },
    });
    this.classList = {
      add: (...tokens) => {
        const set = new Set(this.className.split(/\s+/).filter(Boolean));
        for (const t of tokens) if (t) set.add(t);
        this.className = [...set].join(" ");
      },
      remove: (...tokens) => {
        const drop = new Set(tokens);
        this.className = this.className.split(/\s+/).filter((t) => t && !drop.has(t)).join(" ");
      },
      toggle: (token, force) => {
        const set = new Set(this.className.split(/\s+/).filter(Boolean));
        const has = set.has(token);
        const next = force !== undefined ? Boolean(force) : !has;
        if (next) set.add(token);
        else set.delete(token);
        this.className = [...set].join(" ");
        return next;
      },
      contains: (token) => this.className.split(/\s+/).filter(Boolean).includes(token),
    };
  }

  get parentElement() {
    return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null;
  }

  get children() {
    return this.childNodes.filter((n) => n.nodeType === 1);
  }

  get firstElementChild() {
    return this.children[0] || null;
  }

  get tBodies() {
    return this.children.filter((c) => c.tagName === "TBODY");
  }

  get tHead() {
    return this.children.find((c) => c.tagName === "THEAD") || null;
  }

  get rows() {
    return this.querySelectorAll("tr");
  }

  get cells() {
    return this.children.filter((c) => c.tagName === "TH" || c.tagName === "TD");
  }

  get id() {
    return this.attributes.id || "";
  }
  set id(v) {
    this.attributes.id = String(v);
  }

  get className() {
    return this.attributes.class || "";
  }
  set className(v) {
    this.attributes.class = String(v);
  }

  get type() {
    return this.attributes.type || (this.tagName === "BUTTON" ? "submit" : "");
  }
  set type(v) {
    this.attributes.type = String(v);
  }

  get name() {
    return this.attributes.name || "";
  }
  set name(v) {
    this.attributes.name = String(v);
  }

  get title() {
    return this.attributes.title || "";
  }
  set title(v) {
    this.attributes.title = String(v);
  }

  get placeholder() {
    return this.attributes.placeholder || "";
  }
  set placeholder(v) {
    this.attributes.placeholder = String(v);
  }

  get href() {
    return this.attributes.href || "";
  }
  set href(v) {
    this.attributes.href = String(v);
  }

  get min() {
    return this.attributes.min ?? "";
  }
  set min(v) {
    this.attributes.min = String(v);
  }

  get max() {
    return this.attributes.max ?? "";
  }
  set max(v) {
    this.attributes.max = String(v);
  }

  get step() {
    return this.attributes.step ?? "";
  }
  set step(v) {
    this.attributes.step = String(v);
  }

  get hidden() {
    return Object.prototype.hasOwnProperty.call(this.attributes, "hidden");
  }
  set hidden(v) {
    if (v) this.attributes.hidden = "";
    else delete this.attributes.hidden;
  }

  get disabled() {
    return Object.prototype.hasOwnProperty.call(this.attributes, "disabled");
  }
  set disabled(v) {
    if (v) this.attributes.disabled = "";
    else delete this.attributes.disabled;
  }

  get open() {
    return Object.prototype.hasOwnProperty.call(this.attributes, "open");
  }
  set open(v) {
    if (v) this.attributes.open = "";
    else delete this.attributes.open;
  }

  get checked() {
    if (this._checked !== undefined) return this._checked;
    return Object.prototype.hasOwnProperty.call(this.attributes, "checked");
  }
  set checked(v) {
    this._checked = Boolean(v);
  }

  get options() {
    if (this.tagName !== "SELECT") return [];
    return this.querySelectorAll("option");
  }

  get selectedIndex() {
    if (this.tagName !== "SELECT") return -1;
    const opts = this.options;
    if (this._selectedIndex !== undefined && opts[this._selectedIndex]) return this._selectedIndex;
    if (this._value !== undefined) {
      const idx = opts.findIndex((o) => o.value === this._value);
      if (idx >= 0) return idx;
    }
    const selIdx = opts.findIndex((o) => Object.prototype.hasOwnProperty.call(o.attributes, "selected"));
    return selIdx >= 0 ? selIdx : (opts.length ? 0 : -1);
  }
  set selectedIndex(idx) {
    const opts = this.options;
    if (idx >= 0 && idx < opts.length) {
      this._selectedIndex = idx;
      this._value = opts[idx].value;
    }
  }

  get value() {
    if (this.tagName === "SELECT") {
      if (this._value !== undefined) return this._value;
      const opts = this.options;
      const sel = opts.find((o) => Object.prototype.hasOwnProperty.call(o.attributes, "selected")) || opts[0];
      return sel ? sel.value : "";
    }
    if (this.tagName === "OPTION") {
      if (Object.prototype.hasOwnProperty.call(this.attributes, "value")) return this.attributes.value;
      return this.textContent;
    }
    if (this._value !== undefined) return this._value;
    return this.attributes.value ?? "";
  }
  set value(v) {
    this._value = String(v ?? "");
    if (this.tagName === "SELECT") {
      const idx = this.options.findIndex((o) => o.value === this._value);
      if (idx >= 0) this._selectedIndex = idx;
    }
  }

  get textContent() {
    return this.childNodes.map((c) => c.textContent).join("");
  }
  set textContent(v) {
    this.childNodes = [new MockTextNode(String(v ?? ""))];
  }

  get innerHTML() {
    return this.childNodes.map((c) => {
      if (c.nodeType === 3) return c._text;
      const attrStr = Object.entries(c.attributes)
        .map(([k, val]) => (val === "" ? k : `${k}="${val}"`))
        .join(" ");
      const openTag = attrStr ? `<${c.tagName.toLowerCase()} ${attrStr}>` : `<${c.tagName.toLowerCase()}>`;
      if (VOID_TAGS.has(c.tagName.toLowerCase())) return openTag;
      return `${openTag}${c.innerHTML}</${c.tagName.toLowerCase()}>`;
    }).join("");
  }
  set innerHTML(html) {
    this.childNodes = [];
    const parsed = parseHtmlFragment(String(html || ""), this.ownerDocument);
    for (const n of parsed) this.appendChild(n);
    if (this.tagName === "SELECT") {
      const sel = this.options.find((o) => Object.prototype.hasOwnProperty.call(o.attributes, "selected")) || this.options[0];
      if (sel && this._value === undefined) this._value = sel.value;
    }
  }

  getAttribute(name) {
    const k = String(name).toLowerCase();
    return Object.prototype.hasOwnProperty.call(this.attributes, k) ? this.attributes[k] : null;
  }
  setAttribute(name, val) {
    this.attributes[String(name).toLowerCase()] = String(val);
  }
  removeAttribute(name) {
    delete this.attributes[String(name).toLowerCase()];
  }
  hasAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attributes, String(name).toLowerCase());
  }

  appendChild(node) {
    if (!node) return node;
    if (node.parentNode) node.parentNode.removeChild(node);
    node.parentNode = this;
    this.childNodes.push(node);
    return node;
  }
  insertBefore(newNode, refNode) {
    if (!refNode) return this.appendChild(newNode);
    if (newNode.parentNode) newNode.parentNode.removeChild(newNode);
    const idx = this.childNodes.indexOf(refNode);
    newNode.parentNode = this;
    if (idx === -1) this.childNodes.push(newNode);
    else this.childNodes.splice(idx, 0, newNode);
    return newNode;
  }
  removeChild(node) {
    const idx = this.childNodes.indexOf(node);
    if (idx >= 0) {
      this.childNodes.splice(idx, 1);
      node.parentNode = null;
    }
    return node;
  }
  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }
  replaceWith(replacement) {
    if (!this.parentNode) return;
    const p = this.parentNode;
    const idx = p.childNodes.indexOf(this);
    if (idx >= 0) {
      if (replacement.parentNode) replacement.parentNode.removeChild(replacement);
      replacement.parentNode = p;
      p.childNodes.splice(idx, 1, replacement);
      this.parentNode = null;
    }
  }
  contains(other) {
    let cur = other;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentNode;
    }
    return false;
  }

  addEventListener(type, fn, opts) {
    const capture = typeof opts === "boolean" ? opts : Boolean(opts && opts.capture);
    const once = typeof opts === "object" && Boolean(opts && opts.once);
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    this._listeners.get(type).push({ fn, capture, once });
  }
  removeEventListener(type, fn) {
    const list = this._listeners.get(type);
    if (!list) return;
    this._listeners.set(type, list.filter((e) => e.fn !== fn));
  }

  dispatchEvent(ev) {
    if (!ev.target) ev.target = this;
    const path = [];
    let cur = this;
    while (cur) {
      path.unshift(cur);
      cur = cur.parentNode;
    }
    if (this.ownerDocument) path.unshift(this.ownerDocument);

    // Capture phase
    for (let i = 0; i < path.length - 1; i += 1) {
      const node = path[i];
      const list = [...(node._listeners?.get(ev.type) || [])];
      for (const entry of list) {
        if (!entry.capture) continue;
        ev.currentTarget = node;
        entry.fn.call(node, ev);
        if (entry.once) node.removeEventListener(ev.type, entry.fn);
        if (ev._stopped) return !ev.defaultPrevented;
      }
    }

    // Target + bubble phase
    const bubbleChain = ev.bubbles ? [...path].reverse() : [this];
    for (const node of bubbleChain) {
      const isTarget = node === this;
      const list = [...(node._listeners?.get(ev.type) || [])];
      for (const entry of list) {
        if (entry.capture && !isTarget) continue;
        ev.currentTarget = node;
        entry.fn.call(node, ev);
        if (entry.once) node.removeEventListener(ev.type, entry.fn);
        if (ev._stopped) return !ev.defaultPrevented;
      }
      const propHandler = node[`on${ev.type}`];
      if (typeof propHandler === "function") {
        ev.currentTarget = node;
        propHandler.call(node, ev);
        if (ev._stopped) return !ev.defaultPrevented;
      }
    }
    return !ev.defaultPrevented;
  }

  click() {
    if (this.tagName === "INPUT" && this.type === "checkbox") {
      this.checked = !this.checked;
      this.dispatchEvent(new MockEvent("change", { bubbles: true, target: this }));
    }
    this.dispatchEvent(new MockEvent("click", { bubbles: true, target: this }));
  }

  focus() {
    if (this.ownerDocument) this.ownerDocument.activeElement = this;
  }
  select() {}
  scrollIntoView() {}
  reset() {
    if (this.tagName !== "FORM") return;
    const walk = (node) => {
      for (const ch of node.children || []) {
        const tag = ch.tagName || "";
        if (tag === "INPUT") {
          if (ch.type === "checkbox" || ch.type === "radio") {
            ch.checked = ch.hasAttribute("checked");
          } else if (ch.type !== "hidden") {
            ch.value = ch.getAttribute("value") || "";
          }
        } else if (tag === "TEXTAREA") {
          ch.value = "";
        } else if (tag === "SELECT") {
          const defOpt = (ch.options || []).find((o) => o.hasAttribute("selected")) || (ch.options || [])[0];
          ch.value = defOpt ? defOpt.value : "";
        }
        walk(ch);
      }
    };
    walk(this);
  }
  getBoundingClientRect() {
    return { left: 0, top: 0, width: 760, height: 352, right: 760, bottom: 352 };
  }

  showModal() {
    this.open = true;
  }
  close(rv = "") {
    const wasOpen = this.open;
    this.open = false;
    this.returnValue = String(rv ?? "");
    if (wasOpen) {
      this.dispatchEvent(new MockEvent("close", { bubbles: false, target: this }));
    }
  }

  setCustomValidity(msg) {
    this._customValidity = String(msg || "");
  }
  checkValidity() {
    if (this.tagName === "FORM") {
      const fields = this.querySelectorAll("input, textarea, select");
      return fields.every((f) => f.checkValidity());
    }
    if (this._customValidity) return false;
    if (this.hasAttribute("required") && !String(this.value || "").trim()) return false;
    if (this.tagName === "INPUT" && this.type === "number" && String(this.value || "").trim() !== "") {
      const n = Number(this.value);
      if (!Number.isFinite(n)) return false;
      if (this.min !== "" && n < Number(this.min)) return false;
      if (this.max !== "" && n > Number(this.max)) return false;
    }
    return true;
  }
  reportValidity() {
    return this.checkValidity();
  }

  replaceChildren(...nodes) {
    for (const ch of this.childNodes) ch.parentNode = null;
    this.childNodes = [];
    for (const node of nodes) {
      if (node == null) continue;
      if (typeof node === "string") {
        this.childNodes.push(new MockTextNode(node, this.ownerDocument));
      } else if (typeof node === "object") {
        this.appendChild(node);
      }
    }
  }
  matches(selector) {
    return matchesSelectorList(this, selector);
  }
  closest(selector) {
    let cur = this;
    while (cur && cur.nodeType === 1) {
      if (matchesSelectorList(cur, selector)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }
  querySelectorAll(selector) {
    const out = [];
    const walk = (node) => {
      for (const ch of node.children) {
        if (matchesSelectorList(ch, selector)) out.push(ch);
        walk(ch);
      }
    };
    walk(this);
    return out;
  }
  querySelector(selector) {
    const walk = (node) => {
      for (const ch of node.children) {
        if (matchesSelectorList(ch, selector)) return ch;
        const found = walk(ch);
        if (found) return found;
      }
      return null;
    };
    return walk(this);
  }
}

function matchesSimpleSelector(el, part) {
  if (!el || el.nodeType !== 1) return false;
  let rest = part.trim();
  if (!rest) return false;

  // Tag at start
  const tagMatch = rest.match(/^([a-zA-Z*][a-zA-Z0-9-]*)/);
  if (tagMatch) {
    const t = tagMatch[1];
    if (t !== "*" && el.tagName.toLowerCase() !== t.toLowerCase()) return false;
    rest = rest.slice(tagMatch[0].length);
  }

  while (rest.length > 0) {
    if (rest[0] === "#") {
      const m = rest.match(/^#([a-zA-Z0-9_-]+)/);
      if (!m || el.id !== m[1]) return false;
      rest = rest.slice(m[0].length);
    } else if (rest[0] === ".") {
      const m = rest.match(/^\.([a-zA-Z0-9_-]+)/);
      if (!m || !el.classList.contains(m[1])) return false;
      rest = rest.slice(m[0].length);
    } else if (rest[0] === "[") {
      const m = rest.match(/^\[([a-zA-Z0-9_:-]+)(?:(=|\*=|\^=|\$=)(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]/);
      if (!m) return false;
      const attrName = m[1].toLowerCase();
      if (!el.hasAttribute(attrName)) return false;
      if (m[2]) {
        const expected = m[3] !== undefined ? m[3] : m[4] !== undefined ? m[4] : (m[5] || "");
        const actual = el.getAttribute(attrName) || "";
        if (m[2] === "=" && actual !== expected) return false;
        if (m[2] === "*=" && !actual.includes(expected)) return false;
        if (m[2] === "^=" && !actual.startsWith(expected)) return false;
        if (m[2] === "$=" && !actual.endsWith(expected)) return false;
      }
      rest = rest.slice(m[0].length);
    } else if (rest.startsWith(":checked")) {
      if (!el.checked) return false;
      rest = rest.slice(":checked".length);
    } else {
      return false;
    }
  }
  return true;
}

function matchesSelectorChain(el, selector) {
  const parts = selector.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return false;
  if (!matchesSimpleSelector(el, parts[parts.length - 1])) return false;
  let cur = el.parentElement;
  for (let i = parts.length - 2; i >= 0; i -= 1) {
    while (cur && !matchesSimpleSelector(cur, parts[i])) {
      cur = cur.parentElement;
    }
    if (!cur) return false;
    cur = cur.parentElement;
  }
  return true;
}

function matchesSelectorList(el, selectorList) {
  return String(selectorList || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .some((s) => matchesSelectorChain(el, s));
}

function parseHtmlFragment(html, doc) {
  const roots = [];
  const stack = [];
  const append = (node) => {
    if (stack.length) stack[stack.length - 1].appendChild(node);
    else roots.push(node);
  };

  let i = 0;
  const len = html.length;
  while (i < len) {
    const lt = html.indexOf("<", i);
    if (lt === -1) {
      const txt = decodeEntities(html.slice(i));
      if (txt) append(new MockTextNode(txt));
      break;
    }
    if (lt > i) {
      const txt = decodeEntities(html.slice(i, lt));
      if (txt) append(new MockTextNode(txt));
    }
    if (html.startsWith("<!--", lt)) {
      const end = html.indexOf("-->", lt + 4);
      i = end === -1 ? len : end + 3;
      continue;
    }
    if (html.startsWith("<!", lt)) {
      const end = html.indexOf(">", lt + 2);
      i = end === -1 ? len : end + 1;
      continue;
    }
    const gt = html.indexOf(">", lt + 1);
    if (gt === -1) break;
    const tagBody = html.slice(lt + 1, gt).trim();
    i = gt + 1;
    if (!tagBody) continue;

    if (tagBody.startsWith("/")) {
      const closeName = tagBody.slice(1).trim().toLowerCase();
      for (let k = stack.length - 1; k >= 0; k -= 1) {
        if (stack[k].tagName.toLowerCase() === closeName) {
          stack.length = k;
          break;
        }
      }
      continue;
    }

    const selfClosing = tagBody.endsWith("/");
    const cleanBody = selfClosing ? tagBody.slice(0, -1).trim() : tagBody;
    const sp = cleanBody.search(/\s/);
    const tagName = (sp === -1 ? cleanBody : cleanBody.slice(0, sp)).toLowerCase();
    const attrRaw = sp === -1 ? "" : cleanBody.slice(sp + 1);

    if (tagName === "script" || tagName === "style") {
      const closeTag = `</${tagName}>`;
      const endRaw = html.toLowerCase().indexOf(closeTag, i);
      if (endRaw !== -1) i = endRaw + closeTag.length;
      continue;
    }

    const el = new MockElement(tagName, doc, parseAttributes(attrRaw));
    append(el);
    if (!selfClosing && !VOID_TAGS.has(tagName)) {
      stack.push(el);
    }
  }
  return roots;
}

class MockDocument {
  constructor(htmlText) {
    this.nodeType = 9;
    this._listeners = new Map();
    this.documentElement = new MockElement("html", this);
    const bodyMatch = htmlText.match(/<body[^>]*>([\s\S]*)<\/body>/i);
    const headMatch = htmlText.match(/<head[^>]*>([\s\S]*)<\/head>/i);
    this.head = new MockElement("head", this);
    this.body = new MockElement("body", this);
    this.documentElement.appendChild(this.head);
    this.documentElement.appendChild(this.body);
    if (headMatch) this.head.innerHTML = headMatch[1];
    if (bodyMatch) this.body.innerHTML = bodyMatch[1];
    else this.body.innerHTML = htmlText;
    this.activeElement = this.body;
  }

  createElement(tag) {
    return new MockElement(tag, this);
  }
  getElementById(id) {
    const walk = (node) => {
      for (const ch of node.children) {
        if (ch.id === id) return ch;
        const found = walk(ch);
        if (found) return found;
      }
      return null;
    };
    return walk(this.documentElement);
  }
  querySelector(selector) {
    return this.documentElement.querySelector(selector);
  }
  querySelectorAll(selector) {
    return this.documentElement.querySelectorAll(selector);
  }
  execCommand() {
    return false;
  }
  addEventListener(type, fn, opts) {
    const capture = typeof opts === "boolean" ? opts : Boolean(opts && opts.capture);
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    this._listeners.get(type).push({ fn, capture });
  }
  removeEventListener(type, fn) {
    const list = this._listeners.get(type);
    if (!list) return;
    this._listeners.set(type, list.filter((e) => e.fn !== fn));
  }
  dispatchEvent(ev) {
    const list = [...(this._listeners.get(ev.type) || [])];
    for (const entry of list) {
      ev.currentTarget = this;
      entry.fn.call(this, ev);
      if (ev._stopped) return !ev.defaultPrevented;
    }
    return !ev.defaultPrevented;
  }
}

function makeStorage() {
  const store = new Map();
  return {
    getItem: (k) => (store.has(String(k)) ? store.get(String(k)) : null),
    setItem: (k, v) => store.set(String(k), String(v)),
    removeItem: (k) => store.delete(String(k)),
    clear: () => store.clear(),
  };
}

function createSandbox({ fetchHandler, htmlText, deferRaf = false } = {}) {
  const doc = new MockDocument(htmlText || readAppFile("index.html"));
  const scheduledTimeouts = [];
  const scheduledRafs = [];
  const eventSources = [];
  let nextTimerId = 1;
  let rafCount = 0;

  class MockEventSource {
    constructor(url) {
      this.url = url;
      this.listeners = new Map();
      this.closed = false;
      eventSources.push(this);
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    emit(type, data = {}) {
      for (const fn of this.listeners.get(type) || []) fn({ type, data });
    }
    close() {
      this.closed = true;
    }
  }

  const windowListeners = new Map();
  let currentHash = "#/overview";
  const sandbox = {
    console,
    Math,
    Date,
    JSON,
    Map,
    Set,
    Array,
    Object,
    RegExp,
    Error,
    Number,
    String,
    Boolean,
    Promise,
    structuredClone: globalThis.structuredClone,
    URLSearchParams,
    Intl,
    Event: MockEvent,
    CustomEvent: MockEvent,
    document: doc,
    localStorage: makeStorage(),
    sessionStorage: makeStorage(),
    navigator: {
      clipboard: {
        _copied: "",
        writeText: async (txt) => {
          sandbox.navigator.clipboard._copied = String(txt);
        },
      },
    },
    location: {
      get hash() {
        return currentHash;
      },
      set hash(v) {
        const next = String(v || "");
        if (next === currentHash) return;
        currentHash = next;
        const ev = new MockEvent("hashchange", { target: sandbox });
        for (const fn of windowListeners.get("hashchange") || []) fn(ev);
      },
    },
    HTMLDialogElement: { prototype: { closedBy: "any" } },
    Node: MockElement,
    Element: MockElement,
    HTMLElement: MockElement,
    HTMLInputElement: MockElement,
    HTMLDetailsElement: MockElement,
    HTMLButtonElement: MockElement,
    CSS: { escape: (s) => String(s ?? ""), supports: () => false },
    FileReader: class {
      readAsText() {}
    },
    requestAnimationFrame: (fn) => {
      rafCount += 1;
      const id = nextTimerId++;
      if (deferRaf) {
        scheduledRafs.push({ id, fn, cancelled: false });
        return id;
      }
      fn();
      return id;
    },
    cancelAnimationFrame: (id) => {
      const r = scheduledRafs.find((x) => x.id === id);
      if (r) r.cancelled = true;
    },
    EventSource: MockEventSource,
    _eventSources: eventSources,
    _getRafCount: () => rafCount,
    _flushRafs: () => {
      const pending = scheduledRafs.splice(0, scheduledRafs.length);
      for (const r of pending) {
        if (!r.cancelled) r.fn();
      }
    },
    setTimeout: (fn, ms = 0) => {
      const id = nextTimerId++;
      scheduledTimeouts.push({ id, fn, ms, cleared: false });
      return id;
    },
    clearTimeout: (id) => {
      const item = scheduledTimeouts.find((t) => t.id === id);
      if (item) item.cleared = true;
    },
    setInterval: () => nextTimerId++,
    clearInterval: () => {},
    prompt: () => "Verified in call",
    fetch: async (url, opts) => {
      if (typeof fetchHandler === "function") {
        return fetchHandler(String(url), opts || {});
      }
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        json: async () => ({ ok: true }),
      };
    },
    matchMedia: () => ({ matches: true, addEventListener: () => {} }),
    addEventListener: (type, fn) => {
      if (!windowListeners.has(type)) windowListeners.set(type, []);
      windowListeners.get(type).push(fn);
    },
    removeEventListener: () => {},
    _flushTimeouts: (minMs = 0) => {
      const due = scheduledTimeouts.filter((t) => !t.cleared && t.ms >= minMs);
      for (const t of due) {
        t.cleared = true;
        t.fn();
      }
    },
    _scheduledTimeouts: scheduledTimeouts,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  return sandbox;
}

function runScripts(sandbox, files) {
  const withIcons = files.includes("icons.js") ? files : ["icons.js", ...files];
  for (const rel of withIcons) {
    vm.runInContext(readAppFile(rel), sandbox, { filename: rel });
  }
}

function makeSampleDecisionContext(sandbox, overrides = {}) {
  const Engine = sandbox.VentureEngine;
  const selfGraph = {
    id: "default",
    capitalCeiling: 15000,
    runwayMonths: 9,
    weeklyHoursAvailable: 18,
    paybackHorizonDays: 45,
    riskTolerance: "balanced",
    verifiableSkills: [{ id: "sk-1", name: "Python Cloud API Automation", domain: "saas" }],
    ownedAssets: [{ id: "as-1", name: "Workstation", category: "equipment" }],
    socialAgency: [{ id: "ag-1", network: "Seed CTOs", distributionReach: "Series A CTOs" }],
    interests: [{ id: "int-1", name: "Compliance Automation", weight: 5 }],
    antiGoals: [{ id: "ag-g1", name: "Heavy warehouse leases" }],
    groundRealitiesNote: "Solo 18h/wk builder.",
    ...(overrides.selfGraph || {}),
  };

  const candidates = overrides.candidates || [
    {
      id: "opp-soc2-drift",
      name: "Automated SOC2 Evidence & Drift Monitor",
      track: "SaaS & Workflow",
      oppStatus: "validating",
      reviewStatus: "shortlisted",
      timeToCash: "25 days",
      paybackDays: 25,
      requiredWeeklyHours: 12,
      whatItIs: "Continuous SOC2 evidence collector for engineering teams.",
      buyer: "Seed & Series A CTOs ($650/mo)",
      scores: { bleedingBudget: 17, speedToCash: 14, channelReach: 13, unitEcon: 9, blackBoxPurity: 9, gate0SpeedCost: 9, ipPilotFit: 4, softwareAiMoat: 9, volumeSafety: 4 },
      econ: { sellPrice: 650, landedBom: 35, outsourcedMfg: 0, pkgShip: 0, scrapPct: 0, capex: 800, initialInventory: 0, liquidationPct: 50, targetMonthlyUnits: 12 },
      leverageTags: ["soc2", "compliance"],
      killCriteria: [{ id: "kc-1", criterion: "Fewer than 2/5 CTOs commit to pilot", triggered: false }],
    },
    {
      id: "opp-dental-denials",
      name: "Dental Clinic Insurance Denial Drafter",
      track: "AI & Automation",
      oppStatus: "exploring",
      reviewStatus: "inbox",
      timeToCash: "25 days",
      paybackDays: 25,
      requiredWeeklyHours: 12,
      whatItIs: "AI appeal drafter for dental practices.",
      buyer: "Independent dental clinics ($450/mo)",
      scores: { bleedingBudget: 16, speedToCash: 12, channelReach: 11, unitEcon: 8, blackBoxPurity: 8, gate0SpeedCost: 8, ipPilotFit: 4, softwareAiMoat: 8, volumeSafety: 4 },
      econ: { sellPrice: 450, landedBom: 30, outsourcedMfg: 0, pkgShip: 0, scrapPct: 0, capex: 600, initialInventory: 0, liquidationPct: 50, targetMonthlyUnits: 10 },
      leverageTags: ["healthcare", "compliance"],
      killCriteria: [],
    },
    {
      id: "opp-cnc-spindle",
      name: "On-Premise CNC Spindle Vibration Guard",
      track: "Connected Hardware & IoT",
      oppStatus: "exploring",
      reviewStatus: "inbox",
      timeToCash: "30 days",
      paybackDays: 30,
      requiredWeeklyHours: 14,
      whatItIs: "Industrial accelerometer kit preventing spindle failure.",
      buyer: "Precision CNC shops ($2,400/unit)",
      scores: { bleedingBudget: 15, speedToCash: 9, channelReach: 9, unitEcon: 7, blackBoxPurity: 7, gate0SpeedCost: 6, ipPilotFit: 4, softwareAiMoat: 6, volumeSafety: 3 },
      econ: { sellPrice: 2400, landedBom: 650, outsourcedMfg: 150, pkgShip: 60, scrapPct: 4, capex: 14000, initialInventory: 8000, liquidationPct: 40, targetMonthlyUnits: 4 },
      flags: { requiresHeavyBenchHardware: true },
      leverageTags: ["hardware", "iot"],
      killCriteria: [],
    },
  ];

  const evidenceLedger = overrides.evidenceLedger || [
    {
      id: "ev-soc2-1",
      opportunityId: "opp-soc2-drift",
      opportunityIds: ["opp-soc2-drift"],
      claim: "CTOs will pay $650/mo standalone for drift monitoring.",
      category: "pricing",
      confidence: "Unknown",
      riskWeight: 5,
      evidenceMode: "market",
    },
    {
      id: "ev-dental-1",
      opportunityId: "opp-dental-denials",
      opportunityIds: ["opp-dental-denials"],
      claim: "Dental EHR clearinghouses offer open REST APIs.",
      category: "feasibility",
      confidence: "Unknown",
      riskWeight: 5,
      evidenceMode: "desk",
    },
    {
      id: "ev-cnc-1",
      opportunityId: "opp-cnc-spindle",
      opportunityIds: ["opp-cnc-spindle"],
      claim: "CNC shops pay $2,400 upfront for vibration sensors.",
      category: "pricing",
      confidence: "Assumed",
      riskWeight: 4,
      evidenceMode: "market",
    },
  ];

  const state = {
    profile: { ...(Engine.getDefaultProfile ? Engine.getDefaultProfile() : {}), hardCap: selfGraph.capitalCeiling, runwayEnd: "2026-12-31", ...(overrides.profile || {}) },
    selfGraph,
    candidates,
    evidenceLedger,
    validationBets: overrides.validationBets || [],
    thoughts: overrides.thoughts || [],
    ideaLinks: overrides.ideaLinks || [],
    buyers: overrides.buyers || [],
    experiments: overrides.experiments || [],
    entities: overrides.entities || [],
    resources: overrides.resources || [],
    equivalenceClasses: overrides.equivalenceClasses || [],
    stageAssignments: overrides.stageAssignments || [],
    circuitFlows: overrides.circuitFlows || [],
    canvasLayouts: overrides.canvasLayouts || [],
    ledger: overrides.ledger || [],
    ideaNotes: overrides.ideaNotes || [],
    beliefUpdates: overrides.beliefUpdates || [],
    focusLog: { knowledgeHrs: 0, validationHrs: 0, entries: [] },
    outreachScripts: [],
  };

  return {
    state,
    escapeHtml: (v) => String(v ?? "").replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m])),
    currencySymbol: "$",
    formatCurrency: (n) => `$${Math.round(Number(n) || 0).toLocaleString("en-US")}`,
    formatCurrencyK: (n) => `$${(Number(n || 0) / 1000).toFixed(1)}k`,
    safeUrl: (u) => (/^https?:\/\//i.test(String(u || "")) ? String(u) : ""),
    evaluated: candidates.map((c) => ({ candidate: c, eval: Engine.evaluateCandidate(c, state) })),
    getCandidateEconSnapshot: (c) => {
      const econ = c.econ || {};
      return { econ, calc: Engine.computeUnitEconomics(econ, state.profile) };
    },
    onTriage: () => {},
    ...(overrides.ctxExtras || {}),
  };
}

// ============================================================================
// Tests
// ============================================================================

const results = [];
async function runTest(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
  } catch (err) {
    results.push({ name, ok: false, error: err?.stack || String(err) });
    throw err;
  }
}

async function main() {
  const html = readAppFile("index.html");
  const { manifest: styleManifest, imports: cssImports, css } = readCssBundle();
  const meta = loadMetaFromDisk();

  // --------------------------------------------------------------------------
  // 1. Static HTML & CSS Structural Contracts
  // --------------------------------------------------------------------------
  await runTest("1. index.html & style.css structural contracts", () => {
    const doc = new MockDocument(html);

    // #sgPayback step="1" and min="1", #sgRunway min="0"
    const sgPayback = doc.getElementById("sgPayback");
    assert.ok(sgPayback, "#sgPayback must exist");
    assert.equal(sgPayback.getAttribute("step"), "1", "#sgPayback step must be 1");
    assert.equal(sgPayback.getAttribute("min"), "1", "#sgPayback min must be 1");
    const sgRunway = doc.getElementById("sgRunway");
    assert.ok(sgRunway, "#sgRunway must exist");
    assert.equal(sgRunway.getAttribute("min"), "0", "#sgRunway min must be 0");

    // #selfGraphForm novalidate + #sgFormError
    const sgForm = doc.getElementById("selfGraphForm");
    assert.ok(sgForm, "#selfGraphForm must exist");
    assert.ok(sgForm.hasAttribute("novalidate"), "#selfGraphForm must have novalidate");
    const sgErr = doc.getElementById("sgFormError");
    assert.ok(sgErr, "#sgFormError must exist");
    assert.ok(sgForm.contains(sgErr), "#sgFormError must live inside #selfGraphForm");

    // #promoteThoughtDialog & #promBuyer (no required attr, has placeholder)
    const promDlg = doc.getElementById("promoteThoughtDialog");
    assert.ok(promDlg, "#promoteThoughtDialog must exist");
    for (const id of ["promoteThoughtForm", "promThoughtId", "promTrack", "promCapital", "promHours", "promBuyer"]) {
      assert.ok(doc.getElementById(id), `#${id} must exist in promoteThoughtDialog`);
    }
    const promBuyer = doc.getElementById("promBuyer");
    assert.ok(!promBuyer.hasAttribute("required"), "#promBuyer must NOT have required attribute (BUG-10)");
    assert.ok(promBuyer.getAttribute("placeholder"), "#promBuyer must define placeholder");

    // #atlasIncludeGraveyardToggle, #taskShowGraveyardToggle, #betResolvePopover
    assert.ok(doc.getElementById("atlasIncludeGraveyardToggle"), "#atlasIncludeGraveyardToggle must exist");
    assert.ok(doc.getElementById("taskShowGraveyardToggle"), "#taskShowGraveyardToggle must exist");
    const betPop = doc.getElementById("betResolvePopover");
    assert.ok(betPop && doc.getElementById("tab-tasks")?.contains(betPop), "#betResolvePopover must live inside #tab-tasks");

    // #taskFilterPills has bet + default all active
    const pills = doc.getElementById("taskFilterPills");
    assert.ok(pills, "#taskFilterPills must exist");
    const betBtn = pills.querySelector('[data-task-filter="bet"]');
    const allBtn = pills.querySelector('[data-task-filter="all"]');
    assert.ok(betBtn, "#taskFilterPills must contain data-task-filter='bet'");
    assert.ok(allBtn, "#taskFilterPills must contain data-task-filter='all'");
    assert.ok(allBtn.classList.contains("active"), "Default task filter pill 'all' must have .active");
    const shortlistBtn = pills.querySelector('[data-task-filter="shortlist"]');
    assert.ok(shortlistBtn && !shortlistBtn.classList.contains("active"), "SHORTLIST pill must not be default active");

    // #ovParallelModeBtn aria-pressed="true" & #ovCluster2dModeBtn aria-pressed="false"
    const ovParBtn = doc.getElementById("ovParallelModeBtn");
    const ov2dBtn = doc.getElementById("ovCluster2dModeBtn");
    assert.equal(ovParBtn?.getAttribute("aria-pressed"), "true", "#ovParallelModeBtn must default aria-pressed='true'");
    assert.equal(ov2dBtn?.getAttribute("aria-pressed"), "false", "#ovCluster2dModeBtn must default aria-pressed='false'");

    // #atlasViewOptionsPopover + #atlasViewOptionsDynamic + #atlasLayoutToggle
    const avPop = doc.getElementById("atlasViewOptionsPopover");
    const avDyn = doc.getElementById("atlasViewOptionsDynamic");
    const avLayout = doc.getElementById("atlasLayoutToggle");
    assert.ok(avPop && avDyn && avLayout, "Atlas view options popover, dynamic slot, and layout toggle must exist");
    assert.ok(avPop.contains(avDyn), "#atlasViewOptionsDynamic must be inside #atlasViewOptionsPopover");
    assert.ok(avPop.contains(avLayout), "#atlasLayoutToggle must be inside #atlasViewOptionsPopover");

    // #aiboToastHost
    const toastHost = doc.getElementById("aiboToastHost");
    assert.ok(toastHost, "#aiboToastHost must exist");

    // #cfbMobileToggleBtn
    const cfbToggle = doc.getElementById("cfbMobileToggleBtn");
    assert.ok(cfbToggle, "#cfbMobileToggleBtn must exist");
    assert.equal(cfbToggle.getAttribute("aria-controls"), "constraintFilterBar");

    // #headerDemoBtn & #headerWikiBtn moved inside #headerMoreMenu (Wave 0)
    const moreMenu = doc.getElementById("headerMoreMenu");
    const demoBtn = doc.getElementById("headerDemoBtn");
    const wikiBtn = doc.getElementById("headerWikiBtn");
    assert.ok(moreMenu && demoBtn && wikiBtn, "#headerMoreMenu, #headerDemoBtn, and #headerWikiBtn must exist");
    assert.ok(moreMenu.contains(demoBtn), "#headerDemoBtn must live inside #headerMoreMenu");
    assert.ok(moreMenu.contains(wikiBtn), "#headerWikiBtn must live inside #headerMoreMenu");

    // style.css @layer + @import manifest contracts
    assert.match(styleManifest, /^@layer\s+tokens,\s*base,\s*layout,\s*components,\s*charts,\s*views,\s*overlays,\s*responsive,\s*motion;/m, "style.css must declare canonical @layer order");
    assert.equal(cssImports.length, 12, `style.css manifest must import all 12 modular stylesheets, got ${cssImports.length}`);

    // CSS contracts (evaluated across concatenated modular bundle)
    assert.match(css, /\.alert-banner\s*\{[^}]*border-left:/s, "CSS bundle must define .alert-banner");
    assert.match(css, /\.alert-banner\.alert-amber\s*\{[^}]*background:\s*var\(--amber-soft\)/s, "CSS bundle must define .alert-banner.alert-amber");
    assert.match(css, /\.cfb-context-hidden\s*\{\s*display:\s*none\s*!important;\s*\}/s, "CSS bundle must define .cfb-context-hidden");
    assert.match(css, /\.atlas-insp-head\s+\.radar-svg\s*\{[^}]*width:\s*148px;[^}]*height:\s*126px;/s, "Mini radar must be scoped to .atlas-insp-head .radar-svg");
    assert.match(css, /\.ov-radar-svg[\s\S]*?\{[^}]*width:\s*100%;[^}]*min-height:\s*360px;/s, ".ov-radar-svg must enforce width: 100% and min-height: 360px");
    assert.match(css, /#taskMatrixTable\s*\{[^}]*table-layout:\s*fixed;/s, "#taskMatrixTable must use table-layout: fixed");
    assert.match(css, /#taskMatrixTable[\s\S]*?text-overflow:\s*ellipsis;/s, "#taskMatrixTable must apply text-overflow: ellipsis");
    const priW = Number(css.match(/#taskMatrixTable\s+td:nth-child\(2\)\s*\{\s*width:\s*(\d+)px/)?.[1] || 0);
    const typeW = Number(css.match(/#taskMatrixTable\s+td:nth-child\(3\)\s*\{\s*width:\s*(\d+)px/)?.[1] || 0);
    const actW = Number(css.match(/#taskMatrixTable\s+td:nth-child\(8\)\s*\{[^}]*width:\s*(\d+)px/s)?.[1] || 0);
    assert.ok(priW >= 50, `#taskMatrixTable PRI col width must be >= 50px, got ${priW}`);
    assert.ok(typeW >= 88, `#taskMatrixTable TYPE col width must be >= 88px, got ${typeW}`);
    assert.ok(actW >= 132, `#taskMatrixTable ACT col width must be >= 132px, got ${actW}`);
    // 4 canonical breakpoints (Wave 1 responsive consolidation)
    assert.match(css, /@media\s*\(min-width:\s*1920px\)\s*\{/s, "Responsive stylesheet must define >=1920px breakpoint");
    assert.match(css, /@media\s*\(max-width:\s*1120px\)\s*\{[\s\S]*?\.cfb-inner\s*\{[^}]*flex-wrap:\s*wrap;/s, "<=1120px breakpoint must wrap .cfb-inner cleanly");
    assert.match(css, /@media\s*\(max-width:\s*860px\)\s*\{[\s\S]*?\.cfb-mobile-toggle[\s\S]*?\.constraint-filter-bar\s*\{\s*display:\s*none;/s, "<=860px media query must reveal .cfb-mobile-toggle and collapse .constraint-filter-bar");
    assert.match(css, /@media\s*\(max-width:\s*540px\)\s*\{/s, "Responsive stylesheet must define <=540px phone fallback breakpoint");
    assert.match(css, /#geminiIngestTextarea\s*\{[^}]*flex:\s*0\s+0\s+auto;[^}]*min-height:\s*96px;/s, "BUG-04: #geminiIngestTextarea must keep flex: 0 0 auto and min-height: 96px");
    assert.match(css, /#geminiPreviewHost\s*\{[^}]*max-height:\s*38vh;[^}]*overflow-y:\s*auto;/s, "BUG-04: #geminiPreviewHost must use max-height: 38vh and overflow-y: auto");
    assert.match(css, /\.graveyard-card\s+\.mono-tag\s*\{[^}]*white-space:\s*normal;[^}]*overflow-wrap:\s*anywhere;/s, "BUG-11.1: .graveyard-card .mono-tag must wrap text cleanly");
    assert.match(css, /\.kg-edge-lbl\s*\{[^}]*opacity:\s*0;/s, "P2-1: .kg-edge-lbl must default opacity: 0");
    assert.match(css, /\.kg-edge:hover\s+\.kg-edge-lbl\s*\{[^}]*opacity:\s*1;/s, "P2-1: .kg-edge:hover .kg-edge-lbl must reveal label on hover");
  });

  // --------------------------------------------------------------------------
  // 2. decision_ui.js: Overview Parallel Axes Default + 2D Cluster .ov-radar-svg
  // --------------------------------------------------------------------------
  await runTest("2. decision_ui.js Overview Parallel Axes default & 2D Cluster .ov-radar-svg", () => {
    const sb = createSandbox();
    runScripts(sb, ["spline.js", "engine.js", "decision_ui.js"]);
    sb.VentureEngine.configureMeta(meta);
    const ctx = makeSampleDecisionContext(sb);
    const DecisionUI = sb.VentureDecisionUI;

    assert.equal(DecisionUI.filterState.overviewPlotMode, "parallel", "Default overviewPlotMode must be 'parallel'");

    DecisionUI.renderOverviewParallelAxes(ctx, {});
    DecisionUI.renderNextBestActionQueue(ctx, {});
    const container = sb.document.getElementById("matrixContainer");
    const parSvg = container.querySelector("svg.matrix-svg");
    assert.ok(parSvg, "Overview Parallel Axes must render svg.matrix-svg");
    assert.ok(!parSvg.classList.contains("ov-radar-svg"), "Parallel Axes SVG must not use .ov-radar-svg");
    assert.match(sb.document.getElementById("ovMatrixSubtitle").textContent, /Higher curves fit stronger/i);
    assert.equal(sb.document.getElementById("nbaMatchChartBtn").disabled, false, "#nbaMatchChartBtn must be enabled in parallel mode");

    DecisionUI.filterState.overviewPlotMode = "cluster2d";
    DecisionUI.renderOpportunityRadar(ctx, {});
    DecisionUI.renderNextBestActionQueue(ctx, {});
    const radarSvg = container.querySelector("svg.ov-radar-svg");
    assert.ok(radarSvg, "2D Cluster mode must render svg.ov-radar-svg");
    assert.match(sb.document.getElementById("ovMatrixSubtitle").textContent, /Market Pull \(X\) vs Personal Edge \(Y\)/i);
    assert.equal(sb.document.getElementById("nbaMatchChartBtn").disabled, false, "#nbaMatchChartBtn must stay enabled in cluster2d mode");
    assert.ok(sb.document.getElementById("ovRadarXSel"), "2D Cluster mode must render #ovRadarXSel");
    assert.ok(sb.document.getElementById("ovRadarYSel"), "2D Cluster mode must render #ovRadarYSel");
    assert.ok(sb.document.getElementById("ovRadarColorSel"), "2D Cluster mode must render #ovRadarColorSel");
  });

  // --------------------------------------------------------------------------
  // 3. decision_ui.js: Right-Edge Label Relaxation (10+ ideas) & Top-Tick Callout Offset
  // --------------------------------------------------------------------------
  await runTest("3. decision_ui.js right-edge label relaxation with 10+ ideas & top-tick callout offset", () => {
    const sb = createSandbox();
    runScripts(sb, ["spline.js", "engine.js", "decision_ui.js"]);
    sb.VentureEngine.configureMeta(meta);

    // 11 ideas sharing identical payback/econ so raw endPt.y values collide without relaxation
    const manyCandidates = Array.from({ length: 11 }, (_, i) => ({
      id: `opp-crowd-${String(i + 1).padStart(2, "0")}`,
      name: `Crowded Idea Number ${i + 1} With Long Title`,
      track: "SaaS & Workflow",
      oppStatus: "exploring",
      reviewStatus: "inbox",
      timeToCash: "20 days",
      paybackDays: 20,
      requiredWeeklyHours: 10,
      whatItIs: "Workflow automation wedge.",
      buyer: "Ops teams ($500/mo)",
      scores: { bleedingBudget: i === 0 ? 20 : 16, speedToCash: 12, channelReach: i === 0 ? 15 : 11, unitEcon: 8, blackBoxPurity: 8, gate0SpeedCost: 8, ipPilotFit: 4, softwareAiMoat: 8, volumeSafety: 4 },
      econ: { sellPrice: 500, landedBom: 20, outsourcedMfg: 0, pkgShip: 0, scrapPct: 0, capex: 500, initialInventory: 0, liquidationPct: 50, targetMonthlyUnits: 10 },
      killCriteria: [],
    }));
    // Force first idea's market_pull & confidence near 100 (topY) to test top-tick callout offset
    const evAtoms = [
      { id: "ev-top-1", opportunityId: "opp-crowd-01", opportunityIds: ["opp-crowd-01"], claim: "Verified high demand", category: "demand", confidence: "Verified", riskWeight: 5, evidenceMode: "market" },
      { id: "ev-top-2", opportunityId: "opp-crowd-01", opportunityIds: ["opp-crowd-01"], claim: "Verified high budget", category: "pricing", confidence: "Verified", riskWeight: 5, evidenceMode: "market" },
    ];

    const ctx = makeSampleDecisionContext(sb, {
      candidates: manyCandidates,
      evidenceLedger: evAtoms,
      selfGraph: { capitalCeiling: 25000, weeklyHoursAvailable: 20, paybackHorizonDays: 60 },
    });
    const DecisionUI = sb.VentureDecisionUI;

    // Initial render with 11 ideas shows Top 8/11 toggle button
    DecisionUI.renderOverviewParallelAxes(ctx, {});
    const toggleBtn = sb.document.getElementById("ovToggleAllStrandsBtn");
    assert.ok(toggleBtn, "Top 8 / All toggle must render when >8 ideas exist");
    assert.match(toggleBtn.textContent, /All \(11\)/);

    // Click to show all 11 strands
    toggleBtn.click();
    const container = sb.document.getElementById("matrixContainer");
    const pillRects = container.querySelectorAll("rect.ov-strand-pill-bg");
    assert.equal(pillRects.length, 11, "All 11 right-edge strand pills must render when toggled to All");

    const ys = pillRects.map((r) => Number(r.getAttribute("y"))).sort((a, b) => a - b);
    for (let i = 1; i < ys.length; i += 1) {
      const gap = ys[i] - ys[i - 1];
      assert.ok(gap >= 17.5, `Relaxed right-edge label pills must not collide (gap[${i}]=${gap.toFixed(2)})`);
    }

    // Focus top-scoring strand via ArrowRight (or click cycle next) and check top-tick callout offset
    sb.document.getElementById("ovCycleNextBtn").click();
    const callouts = container.querySelectorAll("text.p-val-callout");
    assert.ok(callouts.length >= 6, "Focused strand must render dimension callouts");
    const topCircle = container.querySelectorAll("g.ov-parallel-strand.is-focused circle")
      .find((c) => Number(c.getAttribute("cy")) < 56 + 22);
    assert.ok(topCircle, "Focused top strand must have at least one dot near topY (< 78)");
    const dotY = Number(topCircle.getAttribute("cy"));
    const dotX = Number(topCircle.getAttribute("cx"));
    const matchingCallout = callouts.find((t) => {
      const tx = Number(t.getAttribute("x"));
      return Math.abs(tx - dotX) <= 10;
    });
    assert.ok(matchingCallout, "Must find callout near top dot");
    assert.ok(Number(matchingCallout.getAttribute("y")) > dotY, `Callout near topY (dotY=${dotY}) must offset below dot, got y=${matchingCallout.getAttribute("y")}`);
  });

  // --------------------------------------------------------------------------
  // 4. decision_ui.js: selfGraphForm validation + tag-input Enter prevention
  // --------------------------------------------------------------------------
  await runTest("4. decision_ui.js selfGraphForm explicit validation & tag-input Enter prevention", async () => {
    const sb = createSandbox();
    runScripts(sb, ["spline.js", "engine.js", "decision_ui.js"]);
    sb.VentureEngine.configureMeta(meta);
    const ctx = makeSampleDecisionContext(sb);
    const DecisionUI = sb.VentureDecisionUI;

    let savedPayload = null;
    const toastCalls = [];
    sb.VentureToast = (msg, tone) => toastCalls.push({ msg, tone });
    const callbacks = {
      handlesToasts: true,
      onSaveSelfGraph: async (p) => {
        savedPayload = p;
      },
    };

    DecisionUI.openSelfGraphModal(ctx, callbacks);
    const dlg = sb.document.getElementById("selfGraphDialog");
    const form = sb.document.getElementById("selfGraphForm");
    const errBox = sb.document.getElementById("sgFormError");
    assert.ok(dlg.open, "selfGraphDialog should be open");

    // Test tag-input Enter prevention across all 5 tag inputs
    const tagPairs = [
      ["sgInterestInput", "sgInterestsList", "Local AI observability"],
      ["sgAntiGoalInput", "sgAntiGoalsList", "Door-to-door sales"],
      ["sgSkillInput", "sgSkillsList", "Rust CLI tooling"],
      ["sgAssetInput", "sgAssetsList", "Oscilloscope"],
      ["sgAgencyInput", "sgAgencyList", "DevTools founders"],
    ];
    for (const [inpId, listId, val] of tagPairs) {
      const inp = sb.document.getElementById(inpId);
      inp.value = val;
      const ev = new MockEvent("keydown", { key: "Enter", cancelable: true, bubbles: true, target: inp });
      inp.dispatchEvent(ev);
      assert.ok(ev.defaultPrevented, `Enter on ${inpId} must call preventDefault()`);
      assert.equal(savedPayload, null, `Enter on ${inpId} must not submit selfGraphForm`);
      assert.match(sb.document.getElementById(listId).textContent, new RegExp(val));
    }

    // Invalid submission (negative capital, invalid hours, 0 payback)
    sb.document.getElementById("sgCap").value = "-10";
    sb.document.getElementById("sgHours").value = "95";
    sb.document.getElementById("sgPayback").value = "0";
    await form.onsubmit(new MockEvent("submit", { cancelable: true, target: form }));
    assert.equal(savedPayload, null, "Invalid submit must not invoke onSaveSelfGraph");
    assert.equal(errBox.hidden, false, "#sgFormError must be visible on invalid submit");
    assert.match(errBox.textContent, /Capital Ceiling/);
    assert.match(errBox.textContent, /Weekly Hours/);
    assert.match(errBox.textContent, /Max Payback Horizon/);

    // Valid submission with non-multiple-of-5/7 payback=42
    sb.document.getElementById("sgCap").value = "12000";
    sb.document.getElementById("sgRunway").value = "9";
    sb.document.getElementById("sgHours").value = "18";
    sb.document.getElementById("sgPayback").value = "42";
    await form.onsubmit(new MockEvent("submit", { cancelable: true, target: form }));
    assert.ok(savedPayload, "Valid submit must invoke onSaveSelfGraph");
    assert.equal(savedPayload.paybackHorizonDays, 42, "Arbitrary payback day 42 must be preserved");
    assert.equal(savedPayload.capitalCeiling, 12000);
    assert.equal(errBox.hidden, true, "#sgFormError must hide after valid submit");
    assert.equal(dlg.open, false, "selfGraphDialog must close on valid submit");
    assert.equal(toastCalls.length, 0, "decision_ui.js must not double-toast when callbacks.handlesToasts is true");

    // Without handlesToasts, decision_ui.js emits its own fallback toast
    DecisionUI.openSelfGraphModal(ctx, { onSaveSelfGraph: async () => {} });
    sb.document.getElementById("sgCap").value = "12000";
    sb.document.getElementById("sgRunway").value = "9";
    sb.document.getElementById("sgHours").value = "18";
    sb.document.getElementById("sgPayback").value = "42";
    await form.onsubmit(new MockEvent("submit", { cancelable: true, target: form }));
    assert.equal(toastCalls.length, 1, "decision_ui.js must emit toast when callbacks.handlesToasts is not set");
  });

  // --------------------------------------------------------------------------
  // 5. decision_ui.js: Constraint Bar numeric pill, dirty Save, breach tooltips
  // --------------------------------------------------------------------------
  await runTest("5. decision_ui.js Constraint Bar numeric pill, dirty Save & breach tooltips", () => {
    const sb = createSandbox();
    runScripts(sb, ["spline.js", "engine.js", "decision_ui.js"]);
    sb.VentureEngine.configureMeta(meta);
    const ctx = makeSampleDecisionContext(sb);
    const DecisionUI = sb.VentureDecisionUI;

    let filterChanged = 0;
    const callbacks = {
      onFilterChange: () => {
        filterChanged += 1;
      },
      onSaveSelfGraph: async () => {},
    };

    DecisionUI.syncFilterStateFromSelfGraph(ctx.state.selfGraph);
    DecisionUI.renderConstraintFilterBar(ctx, callbacks);
    const saveBtn = sb.document.getElementById("cfbSaveSelfGraphBtn");
    assert.equal(saveBtn.textContent, "Save", "Save button starts clean when filter matches selfGraph");
    assert.equal(saveBtn.dataset.dirty, "0");

    // Click #cfbCapVal numeric pill -> type 8000 -> Enter
    const capPill = sb.document.getElementById("cfbCapVal");
    capPill.click();
    const inlineInput = sb.document.querySelector("input.cfb-inline-num-input");
    assert.ok(inlineInput, "Clicking #cfbCapVal must swap in .cfb-inline-num-input");
    inlineInput.value = "8000";
    inlineInput.dispatchEvent(new MockEvent("keydown", { key: "Enter", cancelable: true, target: inlineInput }));

    assert.equal(DecisionUI.filterState.capitalCeiling, 8000, "Numeric pill Enter must update filterState.capitalCeiling");
    assert.ok(filterChanged >= 1, "onFilterChange must fire after numeric pill commit");
    assert.equal(saveBtn.textContent, "Save *", "Save button must show dirty indicator 'Save *'");
    assert.equal(saveBtn.dataset.dirty, "1");
    assert.ok(saveBtn.classList.contains("btn-primary"), "Dirty Save button must use .btn-primary");

    // Render Parallel Axes & NBA and verify exact breach tooltips on CNC Spindle ($22k > $8k)
    DecisionUI.renderOverviewParallelAxes(ctx, callbacks);
    DecisionUI.renderNextBestActionQueue(ctx, callbacks);

    const dimmedStrandTitle = sb.document.querySelector('[data-parallel-id="opp-cnc-spindle"] title')?.textContent || "";
    assert.match(dimmedStrandTitle, /Over Budget:.*>\s*\$8\.0k cap/, "Dimmed strand <title> must explain exact budget breach");

    const dimmedNbaCard = sb.document.querySelector("#actionQueueList li.nba-card.is-dimmed");
    assert.ok(dimmedNbaCard, "Out-of-limits NBA card must have .is-dimmed");
    assert.match(dimmedNbaCard.getAttribute("title") || "", /Over Budget:.*>\s*\$8\.0k cap/, "Dimmed NBA card title must state exact breach reason");
  });

  // --------------------------------------------------------------------------
  // 6. decision_ui.js: Mom-Test Pre-Processor (intact notes, amber banner, checkboxes/stance)
  // --------------------------------------------------------------------------
  await runTest("6. decision_ui.js Pre-processor intact notes, amber offline banner & claim toggles", async () => {
    const rawNote = "Dr. Patel refused a $200 pilot deposit and cited $3,200/yr HIPAA insurance.";
    const mockPreprocess = {
      ok: true,
      engine: "deterministic_offline",
      model: "deterministic-momtest-v1",
      opportunityId: "opp-dental-denials",
      items: [
        {
          claim: "Dr. Patel refused a $200 pilot deposit.",
          category: "pricing",
          commitment_strength: "Cash",
          stance: "refutes",
          priorPct: 35,
          belief_id: "ev-dental-1",
          mappedClaim: "Dental EHR clearinghouses offer open REST APIs.",
          rationale: "Explicit refusal of pilot deposit.",
        },
        {
          claim: "Cited $3,200/yr HIPAA insurance overhead.",
          category: "unit_economics",
          commitment_strength: "Opinion",
          stance: "supports",
          priorPct: 40,
          belief_id: "new_belief",
          rationale: "Cited cost constraint.",
        },
      ],
    };

    const sb = createSandbox({
      fetchHandler: async (url) => {
        if (url === "/api/gemma/preprocess-ingest") {
          return { ok: true, status: 200, json: async () => mockPreprocess };
        }
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      },
    });
    runScripts(sb, ["spline.js", "engine.js", "decision_ui.js"]);
    sb.VentureEngine.configureMeta(meta);
    const ctx = makeSampleDecisionContext(sb);
    const DecisionUI = sb.VentureDecisionUI;

    DecisionUI.openGeminiIngestModal(ctx, "opp-dental-denials", {});
    const ta = sb.document.getElementById("geminiIngestTextarea");
    ta.value = rawNote;

    const btn = sb.document.getElementById("geminiGemmaPreprocessBtn");
    await btn.onclick();

    // Raw notes must remain intact!
    assert.equal(ta.value, rawNote, "Pre-processor must NEVER overwrite raw notes in #geminiIngestTextarea");

    const host = sb.document.getElementById("geminiPreviewHost");
    const banner = host.querySelector(".alert-banner.alert-amber");
    assert.ok(banner, "Offline pre-process must show amber banner");
    assert.match(banner.textContent, /Ollama offline — Heuristic preview \(verify before saving\)/);

    const includes = host.querySelectorAll("[data-gemma-include]");
    const stances = host.querySelectorAll("[data-gemma-stance]");
    const strengths = host.querySelectorAll("[data-gemma-strength]");
    const beliefs = host.querySelectorAll("[data-gemma-belief]");
    assert.equal(includes.length, 2, "Must render Include checkbox per extracted claim");
    assert.equal(stances.length, 2, "Must render Stance selector per extracted claim");
    assert.equal(strengths.length, 2, "Must render Signal Strength selector per extracted claim");
    assert.equal(beliefs.length, 2, "Must render Target Belief selector per extracted claim");

    // Inspect staged JSON before toggle: 2 atoms, clean claim text (no [Opinion/Cash ...] prefix), structured fields
    let staged = JSON.parse(sb.document.getElementById("gemmaStagedJsonPre").textContent);
    assert.equal(staged.evidence_atoms.length, 2);
    assert.equal(staged.evidence_atoms[0].stance, "refutes");
    assert.equal(staged.evidence_atoms[0].claim, "Dr. Patel refused a $200 pilot deposit.", "BUG-03: claim text must remain unmutated");
    assert.equal(staged.evidence_atoms[0].commitment_tier, "cash");
    assert.equal(staged.evidence_atoms[0].bayesian_prior_pct, 35);
    assert.equal(staged.evidence_atoms[0].contradicts_id, "ev-dental-1");

    // Uncheck second claim -> staged payload drops to 1 atom
    const chk2 = sb.document.querySelector('[data-gemma-include="1"]');
    chk2.checked = false;
    chk2.dispatchEvent(new MockEvent("change", { bubbles: true, target: chk2 }));
    staged = JSON.parse(sb.document.getElementById("gemmaStagedJsonPre").textContent);
    assert.equal(staged.evidence_atoms.length, 1, "Unchecking Include must remove claim from staged JSON");

    // Flip first claim stance from refutes -> supports -> updates staged JSON & structured bayesian_posterior_pct (35 -> 76)
    const sel1 = sb.document.querySelector('[data-gemma-stance="0"]');
    sel1.value = "supports";
    sel1.dispatchEvent(new MockEvent("change", { bubbles: true, target: sel1 }));
    staged = JSON.parse(sb.document.getElementById("gemmaStagedJsonPre").textContent);
    assert.equal(staged.evidence_atoms[0].stance, "supports", "Changing Stance selector must update staged payload stance");
    assert.equal(staged.evidence_atoms[0].claim, "Dr. Patel refused a $200 pilot deposit.", "BUG-03: stance flip must NOT prepend Bayesian prefix to claim text");
    assert.equal(staged.evidence_atoms[0].bayesian_prior_pct, 35);
    assert.equal(staged.evidence_atoms[0].bayesian_posterior_pct, 76, "Bayesian posterior must recalculate for Cash supports (35->76)");

    // Change Signal Strength dropdown Cash -> Time -> updates commitment_tier & posterior (35 -> 57)
    const strSel = sb.document.querySelector('[data-gemma-strength="0"]');
    strSel.value = "Time";
    strSel.dispatchEvent(new MockEvent("change", { bubbles: true, target: strSel }));
    staged = JSON.parse(sb.document.getElementById("gemmaStagedJsonPre").textContent);
    assert.equal(staged.evidence_atoms[0].commitment_tier, "time");
    assert.equal(staged.evidence_atoms[0].bayesian_posterior_pct, 57);

    // Flip stance back to refutes, then switch Target Belief to new_belief -> clears contradicts_id & keeps 35% prior
    const sel1Again = sb.document.querySelector('[data-gemma-stance="0"]');
    sel1Again.value = "refutes";
    sel1Again.dispatchEvent(new MockEvent("change", { bubbles: true, target: sel1Again }));
    staged = JSON.parse(sb.document.getElementById("gemmaStagedJsonPre").textContent);
    assert.equal(staged.evidence_atoms[0].contradicts_id, "ev-dental-1");

    const belSel = sb.document.querySelector('[data-gemma-belief="0"]');
    belSel.value = "new_belief";
    belSel.dispatchEvent(new MockEvent("change", { bubbles: true, target: belSel }));
    staged = JSON.parse(sb.document.getElementById("gemmaStagedJsonPre").textContent);
    assert.equal(staged.evidence_atoms[0].contradicts_id, undefined, "Switching Target Belief to new_belief must clear contradicts_id");
    assert.equal(staged.evidence_atoms[0].bayesian_prior_pct, 35);
  });

  // --------------------------------------------------------------------------
  // 7. decision_ui.js: Graveyard Dual-Shape Falsifying Evidence
  // --------------------------------------------------------------------------
  await runTest("7. decision_ui.js Graveyard dual-shape falsifying evidence", () => {
    const sb = createSandbox();
    runScripts(sb, ["spline.js", "engine.js", "decision_ui.js"]);
    sb.VentureEngine.configureMeta(meta);

    const ctx = makeSampleDecisionContext(sb, {
      candidates: [
        {
          id: "opp-killed-linked",
          name: "Killed Idea With Linked Refuter",
          track: "AI & Automation",
          oppStatus: "killed",
          reviewStatus: "dismissed",
          killReason: "EHR clearinghouses block independent API access.",
          whatItIs: "Automated claim appeals.",
          buyer: "Clinics",
          econ: { sellPrice: 400, landedBom: 20, capex: 500, targetMonthlyUnits: 10 },
        },
        {
          id: "opp-killed-solo",
          name: "Killed Idea With Standalone Contradicted Atom",
          track: "Marketplace & Distribution",
          oppStatus: "killed",
          reviewStatus: "dismissed",
          killReason: "Warehouse lease floor destroys gross margin.",
          whatItIs: "Reverse logistics hub.",
          buyer: "Shopify merchants",
          econ: { sellPrice: 300, landedBom: 120, capex: 5000, targetMonthlyUnits: 15 },
        },
      ],
      evidenceLedger: [
        // Shape 1: contradicted assumption + separate refuting atom
        {
          id: "ev-assumed-orig",
          opportunityId: "opp-killed-linked",
          opportunityIds: ["opp-killed-linked"],
          claim: "ORIGINAL ASSUMPTION: Clearinghouses provide open REST APIs.",
          category: "feasibility",
          confidence: "Contradicted",
          riskWeight: 5,
        },
        {
          id: "ev-refuter-verified",
          opportunityId: "opp-killed-linked",
          opportunityIds: ["opp-killed-linked"],
          claim: "REFUTING EVIDENCE: Top 2 EHR vendors restrict API access to enterprise partners.",
          category: "feasibility",
          confidence: "Verified",
          stance: "refutes",
          contradictsId: "ev-assumed-orig",
          riskWeight: 5,
        },
        // Shape 2: standalone Contradicted atom with no separate refuter
        {
          id: "ev-solo-contradicted",
          opportunityId: "opp-killed-solo",
          opportunityIds: ["opp-killed-solo"],
          claim: "STANDALONE CONTRADICTION: Commercial warehouse leases start at $3,400/mo.",
          category: "unit_economics",
          confidence: "Contradicted",
          riskWeight: 5,
        },
      ],
    });

    sb.VentureDecisionUI.renderGraveyardView(ctx, {});
    const cards = sb.document.querySelectorAll("#graveyardRoot article.graveyard-card");
    assert.equal(cards.length, 2);

    const card1Text = cards[0].querySelector(".kt-conflict-box").textContent;
    assert.match(card1Text, /REFUTING EVIDENCE: Top 2 EHR vendors/);
    assert.ok(!card1Text.includes("ORIGINAL ASSUMPTION"), "Shape 1 must show refuting evidence, not the contradicted assumption");

    const card2Text = cards[1].querySelector(".kt-conflict-box").textContent;
    assert.match(card2Text, /STANDALONE CONTRADICTION: Commercial warehouse leases/);
  });

  // --------------------------------------------------------------------------
  // 8. knowledge_ui.js: Promote Thought Modal -> Reload -> Fresh Ctx -> Kill Tree
  //    & Patterns Human Titles & Cmd+K Escape Capture
  // --------------------------------------------------------------------------
  await runTest("8. knowledge_ui.js Promote Thought modal + fresh ctx Kill Tree, Patterns titles & Cmd+K Escape", async () => {
    let promotePosts = [];
    let promptPosts = [];
    let reloadCount = 0;

    const sb = createSandbox({
      fetchHandler: async (url, opts) => {
        if (url === "/api/gemini/prompt/thoughts" || url === "/api/gemini/prompt/patterns") {
          promptPosts.push({ url, body: JSON.parse(opts.body || "{}") });
          return { ok: true, status: 200, json: async () => ({ ok: true, promptText: "Compiled Prompt", schemaVersion: "1.2", templatePath: "prompts/test.md" }) };
        }
        if (url.includes("/promote")) {
          promotePosts.push({ url, body: JSON.parse(opts.body || "{}") });
          return {
            ok: true,
            status: 200,
            json: async () => ({
              ok: true,
              opportunity: { id: "opp-promoted-hw", title: "Benchtop Optical Solder Inspector" },
            }),
          };
        }
        if (url.startsWith("/api/search")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              ok: true,
              results: [
                { type: "idea", id: "opp-soc2-drift", title: "Automated SOC2 Monitor", snippet: "Automated SOC2 Monitor | Automated SOC2 Monitor | Zero-egress compliance", badge: "SaaS", opportunityId: "opp-soc2-drift" },
              ],
            }),
          };
        }
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      },
    });
    runScripts(sb, ["spline.js", "engine.js", "decision_ui.js", "knowledge_ui.js"]);
    sb.VentureEngine.configureMeta(meta);

    // Track VentureToast calls
    const toastCalls = [];
    sb.VentureToast = (msg, tone) => toastCalls.push({ msg, tone });

    const hwThought = {
      id: "th-pcb-1",
      title: "Benchtop USB-C optical PCB solder-joint inspector",
      body: "Hardware USB-C camera fixture for electronics repair labs.",
      kind: "spark",
      energyScore: 5,
      status: "raw",
      tags: ["hardware", "compliance"],
      linkedIdeaIds: [],
    };
    const soc2Thought = {
      id: "th-soc2-spark",
      title: "Zero-egress SOC2 Continuous Monitor Spark",
      body: "Read-only cloud IAM collector.",
      kind: "spark",
      energyScore: 4,
      status: "incubating",
      tags: ["compliance"],
      linkedIdeaIds: ["opp-dental-denials"],
    };

    const ctx = makeSampleDecisionContext(sb, {
      thoughts: [hwThought, soc2Thought],
      ideaLinks: [
        { id: "lk-1", sourceType: "thought", sourceId: "th-soc2-spark", targetType: "idea", targetId: "opp-dental-denials", relation: "inspired_by", strength: 4 },
      ],
    });

    // Render Thoughts and click Promote
    const callbacks = {
      onReloadDecisionState: async () => {
        reloadCount += 1;
        // Simulate server reload hydrating newly promoted idea into state
        ctx.state.candidates.push({
          id: "opp-promoted-hw",
          name: "Benchtop Optical Solder Inspector",
          track: "Connected Hardware & IoT",
          oppStatus: "exploring",
          reviewStatus: "inbox",
          whatItIs: hwThought.body,
          buyer: "Electronics assembly & repair labs ($1,500+)",
          econ: { sellPrice: 1500, landedBom: 500, capex: 2500, targetMonthlyUnits: 5 },
          killCriteria: [{ id: "kc-hw-1", criterion: "Lighting glare fails on matte solder mask", triggered: false }],
        });
        ctx.evaluated = ctx.state.candidates.map((c) => ({ candidate: c, eval: sb.VentureEngine.evaluateCandidate(c, ctx.state) }));
      },
      getFreshCtx: () => ctx,
    };

    sb.VentureKnowledgeUI.renderThoughtsView(ctx, callbacks);
    const promoteBtn = sb.document.querySelector('[data-th-promote="th-pcb-1"]');
    assert.ok(promoteBtn, "Promote button must render on unpromoted thought");
    promoteBtn.click();

    // Verify modal opened BEFORE any POST (never posts immediately!)
    assert.equal(promotePosts.length, 0, "Clicking Promote must open modal before posting");
    const promDlg = sb.document.getElementById("promoteThoughtDialog");
    assert.ok(promDlg.open, "#promoteThoughtDialog must open");
    assert.match(sb.document.getElementById("promTrack").value, /Hardware/, "Hardware thought must infer hardware track");
    assert.equal(sb.document.getElementById("promCapital").value, "2500");
    assert.equal(sb.document.getElementById("promBuyer").value, "", "BUG-10: #promBuyer must open empty instead of pre-filling e-commerce buyer");
    assert.ok(sb.document.getElementById("promBuyer").placeholder, "BUG-10: #promBuyer must expose track-aware placeholder");

    // Submit Promote form -> reload -> fresh ctx -> opens non-blank Kill Tree
    await sb.document.getElementById("promoteThoughtForm").onsubmit(new MockEvent("submit", { cancelable: true }));
    assert.equal(promotePosts.length, 1);
    assert.equal(reloadCount, 1, "Must await onReloadDecisionState before opening Kill Tree");
    assert.equal(promDlg.open, false);

    const drawerDlg = sb.document.getElementById("opportunityDrawerDialog");
    const drawerBody = sb.document.getElementById("opportunityDrawerBody");
    assert.ok(drawerDlg.open, "#opportunityDrawerDialog must open after promote");
    assert.match(drawerBody.textContent, /Benchtop Optical Solder Inspector/, "Kill Tree must render freshly hydrated idea");
    assert.ok(toastCalls.some((t) => t.tone === "ok" && t.msg.includes("Promoted")), "Promote must emit ok toast");

    // Verify knowledge_ui.js forwards live constraintOverrides on Thoughts & Patterns prompt requests
    sb.VentureKnowledgeUI.renderThoughtsView(ctx, callbacks);
    sb.document.getElementById("thInspectPromptBtn")?.click();
    for (let i = 0; i < 20; i += 1) {
      await new Promise((r) => setImmediate(r));
      if (promptPosts.length >= 1) break;
    }
    sb.document.getElementById("geminiPromptDialog").close();

    // Patterns human titles (no raw slug IDs)
    sb.VentureKnowledgeUI.renderPatternsView(ctx, callbacks);
    sb.document.getElementById("patInspectPromptBtn")?.click();
    for (let i = 0; i < 20; i += 1) {
      await new Promise((r) => setImmediate(r));
      if (promptPosts.length >= 2) break;
    }
    sb.document.getElementById("geminiPromptDialog").close();

    assert.equal(promptPosts[0].url, "/api/gemini/prompt/thoughts");
    assert.equal(promptPosts[0].body.constraintOverrides.capitalCeiling, 15000);
    assert.equal(promptPosts[1].url, "/api/gemini/prompt/patterns");
    assert.equal(promptPosts[1].body.constraintOverrides.capitalCeiling, 15000);

    const patHtml = sb.document.getElementById("patternsViewHost").textContent;
    assert.match(patHtml, /Dental Clinic Insurance Denial Drafter/);
    assert.match(patHtml, /Zero-egress SOC2 Continuous Monitor Spark/);
    assert.ok(!patHtml.includes("opp-dental-denials"), "Patterns view must resolve opp-dental-denials to human title");
    assert.ok(!patHtml.includes("th-soc2-spark"), "Patterns view must resolve th-soc2-spark to human title");

    // Cmd+K Search Escape capture closes modal + cleans duplicate title in snippet
    sb.VentureKnowledgeUI.openGlobalSearchModal(ctx, callbacks);
    const searchDlg = sb.document.getElementById("globalSearchDialog");
    const searchInp = sb.document.getElementById("globalSearchInput");
    assert.ok(searchDlg.open, "#globalSearchDialog must open");

    sb._flushTimeouts(0); // trigger debounced initial search
    await Promise.resolve();

    const escEv = new MockEvent("keydown", { key: "Escape", cancelable: true, bubbles: true, target: searchInp });
    searchInp.dispatchEvent(escEv);
    assert.ok(escEv.defaultPrevented, "Escape in #globalSearchInput must call preventDefault()");
    assert.equal(searchDlg.open, false, "Escape in #globalSearchInput must close #globalSearchDialog");
  });

  // --------------------------------------------------------------------------
  // 9. atlas.js: View Options Dynamic Injection & Top-Tick Callout Offset
  // --------------------------------------------------------------------------
  await runTest("9. atlas.js View Options injection into #atlasViewOptionsDynamic & top-tick callout offset", () => {
    const sb = createSandbox();
    runScripts(sb, ["spline.js", "engine.js", "atlas.js"]);
    sb.VentureEngine.configureMeta(meta);
    sb.VentureAtlas.configureMeta(meta);

    const ctx = makeSampleDecisionContext(sb, {
      candidates: [
        {
          id: "opp-atlas-top",
          name: "Top Score Atlas Idea",
          track: "SaaS & Workflow",
          reviewStatus: "shortlisted",
          whatItIs: "High margin SaaS",
          buyer: "CTOs",
          scores: { bleedingBudget: 20, speedToCash: 15, channelReach: 15, unitEcon: 10, blackBoxPurity: 10, gate0SpeedCost: 10, ipPilotFit: 5, softwareAiMoat: 10, volumeSafety: 5 },
          econ: { sellPrice: 1000, landedBom: 10, outsourcedMfg: 0, pkgShip: 0, scrapPct: 0, capex: 200, initialInventory: 0, liquidationPct: 50, targetMonthlyUnits: 10 },
        },
        {
          id: "opp-atlas-low",
          name: "Low Score Atlas Idea",
          track: "Physical Product & Supply",
          reviewStatus: "inbox",
          whatItIs: "Heavy capex product",
          buyer: "Factories",
          scores: { bleedingBudget: 8, speedToCash: 5, channelReach: 5, unitEcon: 4, blackBoxPurity: 4, gate0SpeedCost: 4, ipPilotFit: 2, softwareAiMoat: 2, volumeSafety: 2 },
          econ: { sellPrice: 500, landedBom: 250, outsourcedMfg: 50, pkgShip: 20, scrapPct: 5, capex: 12000, initialInventory: 4000, liquidationPct: 40, targetMonthlyUnits: 5 },
        },
      ],
    });

    sb.VentureAtlas.renderAtlas(ctx);

    const pop = sb.document.getElementById("atlasViewOptionsPopover");
    const dyn = sb.document.getElementById("atlasViewOptionsDynamic");
    const layoutToggle = sb.document.getElementById("atlasLayoutToggle");
    assert.ok(pop && dyn && layoutToggle, "Atlas view options elements must exist");
    assert.ok(pop.contains(layoutToggle), "#atlasLayoutToggle must remain preserved inside #atlasViewOptionsPopover");
    for (const id of ["atlasScaleBtn", "atlasSpreadBtn", "atlasClusterInvert", "atlasClusterModeBtn"]) {
      const btn = sb.document.getElementById(id);
      assert.ok(btn, `#${id} must be injected`);
      assert.ok(dyn.contains(btn), `#${id} must be injected inside #atlasViewOptionsDynamic`);
    }

    // Verify top-tick callout offset on active high-scoring Atlas strand
    const svg = sb.document.getElementById("atlasClusterSvg");
    const callouts = svg.querySelectorAll("text.p-val-callout");
    assert.ok(callouts.length >= 2, "Atlas Parallel Axes active strand must render .p-val-callout labels");
    const activeCircles = svg.querySelectorAll("g.atlas-node circle");
    const topCircle = activeCircles.find((c) => Number(c.getAttribute("cy")) < 58 + 22);
    assert.ok(topCircle, "High-score Atlas strand must have a dot near topY (< 80)");
    const dotY = Number(topCircle.getAttribute("cy"));
    const dotX = Number(topCircle.getAttribute("cx"));
    const matchCallout = callouts.find((t) => Math.abs(Number(t.getAttribute("x")) - dotX) <= 10);
    assert.ok(matchCallout, "Must find callout near Atlas top dot");
    assert.ok(Number(matchCallout.getAttribute("y")) > dotY, `Atlas top-tick callout must offset below dot (dotY=${dotY}, calloutY=${matchCallout.getAttribute("y")})`);
  });

  // --------------------------------------------------------------------------
  // 10. demo_tour.js: Minimize & Expand Toggle
  // --------------------------------------------------------------------------
  await runTest("10. demo_tour.js minimize/expand toggle & DOM target ID contracts", async () => {
    const demoTourSrc = readAppFile("demo_tour.js");
    assert.ok(demoTourSrc.includes("gemmaCorrelationDialog"), "demo_tour.js must reference gemmaCorrelationDialog");
    assert.ok(!demoTourSrc.includes("gemmaCorrelateDialog"), "demo_tour.js must contain zero stale gemmaCorrelateDialog references");
    assert.ok(demoTourSrc.includes("#graveyardRoot"), "demo_tour.js must reference #graveyardRoot");

    const sb = createSandbox();
    runScripts(sb, ["demo_tour.js"]);
    const DemoTour = sb.VentureDemoTour;

    const fakeState = {
      candidates: [{ id: "opp-soc2-drift", name: "Automated SOC2", oppStatus: "validating" }],
    };
    const hooks = {
      getState: () => fakeState,
      buildUiCtx: () => ({ state: fakeState, escapeHtml: (s) => String(s ?? "") }),
      getDecisionCallbacks: () => ({}),
      switchTab: () => {},
    };

    await DemoTour.start(hooks);
    const card = sb.document.getElementById("demoTourCard");
    assert.ok(card, "#demoTourCard must exist after DemoTour.start");
    assert.ok(card.querySelector(".demo-track-list"), "Chooser track list must be visible initially");

    sb.document.getElementById("demoMinimizeBtn").click();
    assert.equal(card.querySelector(".demo-track-list"), null, "Minimized tour card must hide track list");
    assert.equal(sb.document.getElementById("demoMinimizeBtn").textContent, "Expand", "Minimized card must show Expand button");

    sb.document.getElementById("demoMinimizeBtn").click();
    assert.ok(card.querySelector(".demo-track-list"), "Clicking Expand must restore full tour card");
  });

  // --------------------------------------------------------------------------
  // 11. app.js End-to-End Shell: VentureToast, Validation Bets in Tasks,
  //     cycleTaskStatus("bet") preserving outcome, Software Outreach Default,
  //     & Runway Sync from selfGraph.runwayMonths
  // --------------------------------------------------------------------------
  await runTest("11. app.js VentureToast, unified Tasks/Bets, outcome preservation, SaaS playbook & Runway sync", async () => {
    const betResolvePosts = [];
    const mockDiskState = {
      schemaVersion: 4,
      profile: {
        ...(meta.founderConstraints.profileDefaults || {}),
        hardCap: 15000,
        runwayEnd: "2026-12-31",
      },
      selfGraph: {
        id: "default",
        capitalCeiling: 15000,
        runwayMonths: 9,
        weeklyHoursAvailable: 18,
        paybackHorizonDays: 45,
        riskTolerance: "balanced",
        verifiableSkills: [],
        ownedAssets: [],
        socialAgency: [],
        interests: [],
        antiGoals: [],
      },
      candidates: [
        {
          id: "opp-saas-pilot",
          name: "Cloud API Drift Guard",
          track: "SaaS & Workflow",
          oppStatus: "exploring",
          reviewStatus: "inbox",
          whatItIs: "Zero-egress SaaS compliance monitor.",
          buyer: "Series A CTOs ($500/mo)",
          scores: { bleedingBudget: 17, speedToCash: 14, channelReach: 13, unitEcon: 9, blackBoxPurity: 9, gate0SpeedCost: 9, ipPilotFit: 4, softwareAiMoat: 9, volumeSafety: 4 },
          econ: { sellPrice: 500, landedBom: 20, outsourcedMfg: 0, pkgShip: 0, scrapPct: 0, capex: 500, initialInventory: 0, liquidationPct: 50, targetMonthlyUnits: 10 },
        },
        {
          id: "opp-hw-rig",
          name: "Benchtop CNC Sensor Kit",
          track: "Connected Hardware & IoT",
          oppStatus: "exploring",
          reviewStatus: "inbox",
          whatItIs: "Machined sensor kit for shop floors.",
          buyer: "CNC shops ($1,800/unit)",
          flags: { requiresHeavyBenchHardware: true },
          scores: { bleedingBudget: 14, speedToCash: 10, channelReach: 10, unitEcon: 7, blackBoxPurity: 7, gate0SpeedCost: 7, ipPilotFit: 4, softwareAiMoat: 6, volumeSafety: 3 },
          econ: { sellPrice: 1800, landedBom: 500, outsourcedMfg: 120, pkgShip: 40, scrapPct: 3, capex: 4000, initialInventory: 2000, liquidationPct: 50, targetMonthlyUnits: 4 },
        },
      ],
      evidenceLedger: [
        { id: "ev-s-1", opportunityId: "opp-saas-pilot", opportunityIds: ["opp-saas-pilot"], claim: "CTOs pay $500/mo.", category: "pricing", confidence: "Unknown", riskWeight: 5, evidenceMode: "market" },
      ],
      validationBets: [
        {
          id: "bet-101",
          opportunityId: "opp-saas-pilot",
          evidenceId: "ev-s-1",
          hypothesis: "Pitch $500/mo SaaS drift guard to 5 CTOs",
          successMetric: ">= 2/5 paid pilot",
          timeBoxHours: 3,
          budgetUsd: 0,
          deadline: "2026-12-20",
          status: "running",
          outcome: "2/3 pilots requested invoice",
        },
      ],
      experiments: [
        {
          id: "exp-201",
          candidateId: "opp-hw-rig",
          title: "CNC Shop Vibration Test",
          sra: "Shops buy retrofit sensor kit",
          timeCapHrs: 4,
          cashCap: 0,
          status: "Queued",
          deadline: "2026-12-22",
        },
      ],
      buyers: [],
      entities: [],
      resources: [],
      thoughts: [],
      ideaLinks: [],
      ledger: [],
      ideaNotes: [],
      beliefUpdates: [],
      safeguards: meta.founderConstraints.safeguards || [],
      circuitBreakerQuestions: [],
      coherenceAudit: [],
      outreachScripts: [],
      weeklyRetros: [],
      focusLog: { knowledgeHrs: 0, validationHrs: 0, entries: [] },
    };

    const sb = createSandbox({
      fetchHandler: async (url, opts) => {
        if (url === "/api/health") {
          return { ok: true, status: 200, json: async () => ({ ok: true, mode: "local-disk" }) };
        }
        if (url.startsWith("/api/meta")) {
          return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ ok: true, meta }) };
        }
        if (url.startsWith("/api/capabilities")) {
          return { ok: true, status: 200, json: async () => ({ ok: true, capabilities: {} }) };
        }
        if (url.startsWith("/api/hygiene/report")) {
          return { ok: true, status: 200, json: async () => ({ ok: false, available: false }) };
        }
        if (url.startsWith("/api/state")) {
          return { ok: true, status: 200, headers: { get: () => '"etag-1"' }, json: async () => ({ ok: true, exists: true, state: mockDiskState }) };
        }
        if (url.startsWith("/api/decision/bets/bet-101/resolve")) {
          const body = JSON.parse(opts.body || "{}");
          betResolvePosts.push({ url, body });
          mockDiskState.validationBets[0].status = body.status;
          mockDiskState.validationBets[0].outcome = body.outcome;
          return { ok: true, status: 200, json: async () => ({ ok: true, bet: mockDiskState.validationBets[0] }) };
        }
        if (url.startsWith("/api/research-cursor")) {
          return { ok: true, status: 200, json: async () => ({ ok: false }) };
        }
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      },
    });

    runScripts(sb, [
      "spline.js",
      "engine.js",
      "seed_data.js",
      "atlas.js",
      "idea_detail.js",
      "resources.js",
      "ecosystem.js",
      "decision_ui.js",
      "knowledge_ui.js",
      "demo_tour.js",
      "app.js",
    ]);

    // Flush async boot promises
    for (let i = 0; i < 40; i += 1) {
      await new Promise((r) => setImmediate(r));
      if (sb.document.getElementById("overviewClockPill").textContent !== "RUNWAY: --D") break;
    }

    // 1) Runway sync from selfGraph.runwayMonths (9 -> 9 MO (270D)), ignoring profile.runwayEnd
    assert.equal(sb.document.getElementById("overviewClockPill").textContent, "RUNWAY: 9 MO (270D)");
    assert.equal(sb.document.getElementById("navDaysCount").textContent, "270D");

    // 2) VentureToast tones + 3-second auto-dismiss
    const toastHost = sb.document.getElementById("aiboToastHost");
    toastHost.innerHTML = "";
    for (const tone of ["ok", "warn", "error", "info"]) {
      sb.VentureToast(`Toast ${tone}`, tone);
      const added = toastHost.children[toastHost.children.length - 1];
      assert.ok(added.classList.contains("aibo-toast"), "Toast must have .aibo-toast");
      assert.ok(added.classList.contains(`tone-${tone}`), `Toast must have .tone-${tone}`);
    }
    assert.equal(toastHost.children.length, 4);
    sb._flushTimeouts(3000);
    assert.equal(toastHost.children.length, 0, "Toasts must auto-dismiss after 3000ms timer");

    // 3) navTaskCount includes validationBets (1 exp + 1 bet + 0 buyers = 2)
    assert.equal(sb.document.getElementById("navTaskCount").textContent, "2", "#navTaskCount must include validationBets");

    // 4) Switch to Tasks tab: default filter is 'all', bet row visible, SaaS idea defaults away from VENDOR RFQ
    sb.VentureAppHooks().switchTab("tasks");
    const taskBody = sb.document.getElementById("taskMatrixBody");
    const betRow = taskBody.querySelector('tr[data-task-row-key="bet:bet-101"]');
    assert.ok(betRow, "Validation bet must appear in #taskMatrixBody under default 'all' filter");

    // Select SaaS bet row and verify Outreach Workbench defaults away from hardware VENDOR RFQ
    betRow.querySelector('[data-prep-key="bet:bet-101"]').click();
    const wb = sb.document.getElementById("taskOutreachWorkbench");
    const activeTab = wb.querySelector("[data-prep-ch].active");
    assert.equal(activeTab?.dataset.prepCh, "whatsapp", "Software/SaaS task must default to SaaS Pilot DM ('whatsapp'), not hardware 'vendor'");
    assert.match(activeTab.textContent, /SAAS PILOT DM/);
    assert.ok(!wb.textContent.includes("VENDOR RFQ"), "Software/SaaS task must not show VENDOR RFQ tab");

    // Select Hardware experiment row and verify VENDOR RFQ appears and defaults to 'vendor'
    const hwRowBtn = taskBody.querySelector('[data-prep-key="kill-test:exp-201"]');
    assert.ok(hwRowBtn);
    hwRowBtn.click();
    const hwActiveTab = wb.querySelector("[data-prep-ch].active");
    assert.equal(hwActiveTab?.dataset.prepCh, "vendor", "Hardware task must default to VENDOR RFQ ('vendor')");
    assert.match(hwActiveTab.textContent, /VENDOR RFQ/);

    // 5) cycleTaskStatus("bet", "bet-101") opens #betResolvePopover when cycling running -> passed, preserves outcome, and submits via onResolveBet!
    const betStatusBtn = taskBody.querySelector('[data-toggle-type="bet"][data-toggle-id="bet-101"]');
    assert.ok(betStatusBtn);
    betStatusBtn.click();
    const betPop = sb.document.getElementById("betResolvePopover");
    assert.ok(betPop && !betPop.hidden, "BUG-08: Cycling running bet -> passed must open #betResolvePopover");
    assert.equal(sb.document.getElementById("betResolveStatusSelect").value, "passed");
    assert.equal(sb.document.getElementById("betResolveOutcome").value, "2/3 pilots requested invoice", "#betResolvePopover must preserve existing outcome");
    assert.equal(sb.document.getElementById("betResolveEvidenceSelect").value, "Verified");
    assert.equal(betResolvePosts.length, 0, "Must not POST before confirming #betResolveForm");

    await sb.document.getElementById("betResolveForm").onsubmit(new MockEvent("submit", { cancelable: true, target: sb.document.getElementById("betResolveForm") }));
    for (let i = 0; i < 20; i += 1) {
      await new Promise((r) => setImmediate(r));
      if (betResolvePosts.length >= 1) break;
    }

    assert.equal(betResolvePosts.length, 1, "Confirming #betResolveForm must POST /api/decision/bets/bet-101/resolve");
    assert.equal(betResolvePosts[0].body.status, "passed");
    assert.equal(betResolvePosts[0].body.outcome, "2/3 pilots requested invoice", "cycleTaskStatus('bet') MUST preserve existing outcome");
    assert.equal(betResolvePosts[0].body.updateEvidenceConfidence, "Verified");
  });

  // --------------------------------------------------------------------------
  // 12. BUG-01, P1-2, BUG-11.3, BUG-11.4, BUG-11.6:
  //     Match Chart (0 brushes), Kill/Pivot CTA, SVG Layers, RISK CAP,
  //     2D Cluster hover bar, Kill Tree cross-ref dedup
  // --------------------------------------------------------------------------
  await runTest("12. decision_ui.js BUG-01 Match Chart (0 brushes), P1-2 Kill/Pivot CTA, BUG-11.3/4/6", () => {
    const sb = createSandbox();
    runScripts(sb, ["spline.js", "engine.js", "decision_ui.js"]);
    sb.VentureEngine.configureMeta(meta);

    const thSoc2 = {
      id: "th-soc2-link",
      title: "SOC2 Continuous Monitor Spark",
      body: "Original spark",
      kind: "spark",
      status: "promoted",
      linkedIdeaIds: ["opp-soc2-drift"],
      promotedIdeaId: "opp-soc2-drift",
    };
    const ctx = makeSampleDecisionContext(sb, {
      selfGraph: { capitalCeiling: 12000, weeklyHoursAvailable: 18, paybackHorizonDays: 45 },
      thoughts: [thSoc2],
      ideaLinks: [
        { id: "lk-soc2-th", sourceType: "thought", sourceId: "th-soc2-link", targetType: "idea", targetId: "opp-soc2-drift", relation: "inspired_by", strength: 5 },
      ],
      evidenceLedger: [
        { id: "ev-soc2-contra", opportunityId: "opp-soc2-drift", opportunityIds: ["opp-soc2-drift"], claim: "CTOs reject $650/mo standalone.", category: "pricing", confidence: "Contradicted", riskWeight: 5, evidenceMode: "market" },
        { id: "ev-cnc-over", opportunityId: "opp-cnc-spindle", opportunityIds: ["opp-cnc-spindle"], claim: "CNC shops pay $2,400 upfront.", category: "pricing", confidence: "Unknown", riskWeight: 5, evidenceMode: "market" },
      ],
    });
    const DecisionUI = sb.VentureDecisionUI;
    DecisionUI.syncFilterStateFromSelfGraph(ctx.state.selfGraph);

    // Render Overview Parallel Axes & check layer order (curves -> brushes -> callouts), RISK CAP, and pillX >= endPt.x + 34
    DecisionUI.renderOverviewParallelAxes(ctx, {});
    const svg = sb.document.getElementById("matrixContainer").querySelector("svg.matrix-svg");
    const layerNames = svg.children
      .filter((el) => el.hasAttribute("data-ov-layer"))
      .map((el) => el.getAttribute("data-ov-layer"));
    assert.deepEqual(layerNames, ["curves", "brushes", "callouts"], "BUG-11.3: [data-ov-layer='callouts'] must render after brushes");
    assert.ok(svg.querySelector('[data-ov-cap-threshold="1"]'), "BUG-11.3: RISK CAP threshold marker must render on capK axis");

    // Verify pillX clearance on rightmost axis (including unit_econ_moat preset >= endPt.x + 40)
    const firstStrand = svg.querySelector("g.ov-parallel-strand");
    const strandCircles = firstStrand.querySelectorAll("circle");
    const lastCircleX = Number(strandCircles[strandCircles.length - 1].getAttribute("cx"));
    const pillRect = firstStrand.querySelector("rect.ov-strand-pill-bg");
    assert.ok(Number(pillRect.getAttribute("x")) >= lastCircleX + 40, "BUG-11.3: strand pillX must clear rightmost axis tick (>= endPt.x + 40)");

    sb.document.getElementById("ovAxesConfigBtn").click();
    const uemBtn = sb.document.querySelector('[data-ov-preset="unit_econ_moat"]');
    assert.ok(uemBtn, "unit_econ_moat preset button must exist");
    uemBtn.click();
    const uemSvg = sb.document.getElementById("matrixContainer").querySelector("svg.matrix-svg");
    const uemStrand = uemSvg.querySelector("g.ov-parallel-strand");
    const uemCircles = uemStrand.querySelectorAll("circle");
    const uemLastX = Number(uemCircles[uemCircles.length - 1].getAttribute("cx"));
    const uemPillRect = uemStrand.querySelector("rect.ov-strand-pill-bg");
    assert.ok(Number(uemPillRect.getAttribute("x")) >= uemLastX + 40, "unit_econ_moat preset strand pillX must be >= endPt.x + 40");

    // BUG-01: With 0 active brushes, toggle Match Chart ON -> Over Budget CNC Spindle must be filtered out of NBA!
    DecisionUI.renderNextBestActionQueue(ctx, {});
    const nbaBefore = sb.document.getElementById("actionQueueList").textContent;
    assert.match(nbaBefore, /On-Premise CNC Spindle/, "Dimmed CNC Spindle appears when Match Chart is OFF");

    const matchBtn = sb.document.getElementById("nbaMatchChartBtn");
    matchBtn.click();
    assert.equal(matchBtn.getAttribute("aria-pressed"), "true");
    const nbaAfter = sb.document.getElementById("actionQueueList").textContent;
    assert.ok(!nbaAfter.includes("On-Premise CNC Spindle"), "BUG-01: Match Chart ON with 0 brushes must exclude Over Budget CNC Spindle");
    assert.match(nbaAfter, /Automated SOC2/, "Fitting opportunity remains in NBA");

    // P1-2: Contradicted Risk-5 NBA card exposes ☠ KILL / PIVOT CTA -> opens #killOpportunityDialog
    const killCta = sb.document.querySelector('#actionQueueList [data-nba-kill="opp-soc2-drift"]');
    assert.ok(killCta, "P1-2: Contradicted Risk-4/5 NBA card must render [data-nba-kill]");
    killCta.click();
    assert.ok(sb.document.getElementById("killOpportunityDialog").open, "P1-2: Clicking ☠ KILL / PIVOT must open #killOpportunityDialog");
    sb.document.getElementById("killOpportunityDialog").close();

    // BUG-11.6: Kill Tree deduplicates inspired_by ideaLinks vs linkedThoughts (1 button per thought ID)
    const ktHtml = DecisionUI.renderAssumptionKillTreeHtml(ctx, "opp-soc2-drift");
    const ktMatches = ktHtml.match(/data-kt-jump-thought="th-soc2-link"/g) || [];
    assert.equal(ktMatches.length, 1, `BUG-11.6: Expected 1 deduplicated button for th-soc2-link in Kill Tree, got ${ktMatches.length}`);

    // BUG-11.4: Switching to 2D Cluster resets #ovMatrixHoverBar text
    DecisionUI.filterState.overviewPlotMode = "cluster2d";
    DecisionUI.renderOpportunityRadar(ctx, {});
    assert.match(sb.document.getElementById("ovMatrixHoverBar").textContent, /HOVER ANY BUBBLE TO INSPECT (MARKET )?PULL/i);
  });

  // --------------------------------------------------------------------------
  // 13. BUG-02: Dirty Self-Graph Slider Survival Across SSE db_changed & Reload,
  //     #cfbResetSelfGraphBtn Reset, and Live Constraint Overrides in /api/gemini/prompt
  // --------------------------------------------------------------------------
  await runTest("13. app.js & decision_ui.js BUG-02 dirty sliders survive SSE db_changed + Reset pill + prompt overrides", async () => {
    const promptUrls = [];
    const mockDiskState = {
      schemaVersion: 4,
      profile: { ...(meta.founderConstraints.profileDefaults || {}), hardCap: 15000 },
      selfGraph: {
        id: "default",
        capitalCeiling: 15000,
        runwayMonths: 9,
        weeklyHoursAvailable: 18,
        paybackHorizonDays: 45,
        riskTolerance: "balanced",
        verifiableSkills: [],
        ownedAssets: [],
        socialAgency: [],
        interests: [],
        antiGoals: [],
      },
      candidates: [
        {
          id: "opp-soc2-drift",
          name: "Automated SOC2 Monitor",
          track: "SaaS & Workflow",
          oppStatus: "validating",
          reviewStatus: "shortlisted",
          whatItIs: "Compliance drift monitor.",
          buyer: "Seed CTOs ($650/mo)",
          econ: { sellPrice: 650, landedBom: 35, capex: 800, targetMonthlyUnits: 10 },
        },
      ],
      evidenceLedger: [
        { id: "ev-soc2-1", opportunityId: "opp-soc2-drift", opportunityIds: ["opp-soc2-drift"], claim: "CTOs pay $650/mo.", category: "pricing", confidence: "Unknown", riskWeight: 5, evidenceMode: "desk" },
      ],
      validationBets: [],
      thoughts: [],
      ideaLinks: [],
      buyers: [],
      experiments: [],
      entities: [],
      resources: [],
      ledger: [],
      ideaNotes: [],
      beliefUpdates: [],
      safeguards: [],
      circuitBreakerQuestions: [],
      coherenceAudit: [],
      outreachScripts: [],
      weeklyRetros: [],
      focusLog: { knowledgeHrs: 0, validationHrs: 0, entries: [] },
    };

    const sb = createSandbox({
      fetchHandler: async (url) => {
        if (url === "/api/health") return { ok: true, status: 200, json: async () => ({ ok: true, mode: "local-disk" }) };
        if (url.startsWith("/api/meta")) return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ ok: true, meta }) };
        if (url.startsWith("/api/capabilities")) return { ok: true, status: 200, json: async () => ({ ok: true, capabilities: {} }) };
        if (url.startsWith("/api/hygiene/report")) return { ok: true, status: 200, json: async () => ({ ok: false, available: false }) };
        if (url.startsWith("/api/state")) return { ok: true, status: 200, headers: { get: () => '"etag-sse"' }, json: async () => ({ ok: true, exists: true, state: mockDiskState }) };
        if (url.startsWith("/api/gemini/prompt?")) {
          promptUrls.push(url);
          return { ok: true, status: 200, json: async () => ({ ok: true, promptText: "Prompt $50,000", beliefId: "ev-soc2-1", gapCount: 1, schemaVersion: "1.2" }) };
        }
        if (url.startsWith("/api/research-cursor")) return { ok: true, status: 200, json: async () => ({ ok: false }) };
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      },
    });

    runScripts(sb, ["spline.js", "engine.js", "seed_data.js", "atlas.js", "idea_detail.js", "resources.js", "ecosystem.js", "decision_ui.js", "knowledge_ui.js", "demo_tour.js", "app.js"]);
    for (let i = 0; i < 40; i += 1) {
      await new Promise((r) => setImmediate(r));
      if (sb.document.getElementById("cfbCapRange")) break;
    }

    const capSlider = sb.document.getElementById("cfbCapRange");
    assert.equal(capSlider.value, "15000");

    // Drag Budget slider to 50000 -> dirty Save * + visible Reset button
    capSlider.value = "50000";
    capSlider.dispatchEvent(new MockEvent("input", { bubbles: true, target: capSlider }));
    assert.equal(sb.VentureDecisionUI.isFilterDirty(mockDiskState.selfGraph), true);
    assert.equal(sb.document.getElementById("cfbSaveSelfGraphBtn").textContent, "Save *");
    const resetBtn = sb.document.getElementById("cfbResetSelfGraphBtn");
    assert.ok(resetBtn && !resetBtn.hidden && !resetBtn.disabled, "BUG-02: #cfbResetSelfGraphBtn must be visible/enabled when dirty");

    // Trigger SSE db_changed while dirty -> must preserve 50000 slider state!
    assert.ok(sb._eventSources.length >= 1, "EventSource should connect in local-disk mode");
    sb._eventSources[0].emit("db_changed");
    sb._flushTimeouts(0);
    for (let i = 0; i < 20; i += 1) await new Promise((r) => setImmediate(r));
    assert.equal(sb.VentureDecisionUI.filterState.capitalCeiling, 50000, "BUG-02: SSE db_changed must NOT clobber dirty capitalCeiling");
    assert.equal(sb.document.getElementById("cfbCapRange").value, "50000");

    // Trigger onReloadDecisionState directly while dirty -> still preserves 50000!
    await sb.VentureAppHooks().getDecisionCallbacks().onReloadDecisionState();
    assert.equal(sb.VentureDecisionUI.filterState.capitalCeiling, 50000, "BUG-02: onReloadDecisionState must NOT clobber dirty capitalCeiling");

    // Click ✦ RESEARCH THIS GAP -> GET /api/gemini/prompt passes live capitalCeiling=50000
    const resBtn = sb.document.querySelector('#actionQueueList [data-nba-research="opp-soc2-drift"]');
    assert.ok(resBtn);
    resBtn.click();
    for (let i = 0; i < 20; i += 1) {
      await new Promise((r) => setImmediate(r));
      if (promptUrls.length >= 1) break;
    }
    assert.ok(promptUrls.some((u) => u.includes("capitalCeiling=50000")), `BUG-02: /api/gemini/prompt must receive live capitalCeiling=50000, got ${promptUrls}`);
    sb.document.getElementById("geminiPromptDialog").close();

    // Click Reset -> reverts to 15000 and clears dirty flag
    resetBtn.click();
    assert.equal(sb.VentureDecisionUI.filterState.capitalCeiling, 15000);
    assert.equal(sb.VentureDecisionUI.isFilterDirty(mockDiskState.selfGraph), false);
    assert.equal(sb.document.getElementById("cfbSaveSelfGraphBtn").textContent, "Save");
  });

  // --------------------------------------------------------------------------
  // 14. BUG-05: Promoted Thoughts Track-Differentiated Non-Zero Scores in Atlas
  //     + Default ALL Excludes Killed + #atlasIncludeGraveyardToggle Sync
  // --------------------------------------------------------------------------
  await runTest("14. atlas.js BUG-05 promoted thoughts non-zero track scores & Graveyard exclusion toggle", () => {
    const sb = createSandbox();
    runScripts(sb, ["spline.js", "engine.js", "atlas.js"]);
    sb.VentureEngine.configureMeta(meta);
    sb.VentureAtlas.configureMeta(meta);

    const ctx = makeSampleDecisionContext(sb, {
      candidates: [
        {
          id: "opp-prom-saas",
          name: "Promoted SaaS Drift Tool",
          track: "SaaS & Workflow",
          oppStatus: "exploring",
          reviewStatus: "inbox",
          whatItIs: "Automated cloud IAM compliance workflow.",
          buyer: "Engineering VPs ($500/mo)",
          flags: { isSoftwareOrDigital: true },
          scores: {},
          econ: { sellPrice: 500, landedBom: 30, outsourcedMfg: 0, pkgShip: 0, scrapPct: 0, capex: 800, initialInventory: 0, targetMonthlyUnits: 10 },
        },
        {
          id: "opp-prom-hw",
          name: "Promoted Hardware Cold Logger",
          track: "Connected Hardware & IoT",
          oppStatus: "exploring",
          reviewStatus: "inbox",
          whatItIs: "USB-C cold chain pharma telemetry sensor.",
          buyer: "Clinic Pharmacy Leads ($650/unit)",
          flags: { requiresPhysicalHardwareOps: true },
          scores: {},
          econ: { sellPrice: 650, landedBom: 220, outsourcedMfg: 60, pkgShip: 25, scrapPct: 3, capex: 3200, initialInventory: 1500, targetMonthlyUnits: 10 },
        },
        {
          id: "opp-grv-1",
          name: "Killed Warehouse Lease Hub",
          track: "Marketplace & Distribution",
          oppStatus: "killed",
          reviewStatus: "dismissed",
          killReason: "Lease exceeds ceiling",
          whatItIs: "Warehouse lease hub.",
          buyer: "Merchants",
          scores: { bleedingBudget: 15, speedToCash: 10, channelReach: 10, unitEcon: 7, blackBoxPurity: 7, gate0SpeedCost: 7, ipPilotFit: 3, softwareAiMoat: 5, volumeSafety: 3 },
          econ: { sellPrice: 400, landedBom: 120, capex: 9000, targetMonthlyUnits: 10 },
        },
      ],
    });

    // Verify promoted ideas with empty {} scores have non-zero effectiveScores & track differentiation
    assert.ok(ctx.evaluated[0].eval.rawScore > 0, "BUG-05: Promoted SaaS rawScore must be > 0");
    assert.ok(ctx.evaluated[1].eval.rawScore > 0, "BUG-05: Promoted Hardware rawScore must be > 0");
    assert.ok(ctx.evaluated[0].eval.effectiveScores.softwareAiMoat > 0, "BUG-05: Promoted SaaS effectiveScores.softwareAiMoat must be > 0");
    assert.ok(ctx.evaluated[1].eval.effectiveScores.softwareAiMoat > 0, "BUG-05: Promoted HW effectiveScores.softwareAiMoat must be > 0");
    assert.notEqual(ctx.evaluated[0].eval.unitEcon.grossMarginPct, ctx.evaluated[1].eval.unitEcon.grossMarginPct, "SaaS vs Hardware must differentiate gross margin");

    // Default ALL excludes killed ideas
    sb.VentureAtlas.renderAtlas(ctx);
    const svg = sb.document.getElementById("atlasClusterSvg");
    assert.equal(svg.querySelector('[data-atlas-id="opp-grv-1"]'), null, "BUG-05: Default Atlas ALL must exclude killed Graveyard ideas");
    assert.ok(svg.querySelector('[data-atlas-id="opp-prom-saas"]'));
    assert.ok(svg.querySelector('[data-atlas-id="opp-prom-hw"]'));
    sb.document.getElementById("atlasAxesConfigBtn").click();
    assert.ok(sb.document.querySelector('[data-atlas-ax-preset="decision_fit"]'), "Atlas must expose Decision Fit 6D preset");

    // Pin promoted SaaS strand and verify inspector radar displays non-zero FEAS & MOAT
    const chipSaas = sb.document.querySelector('[data-strand-chip="opp-prom-saas"]');
    assert.ok(chipSaas);
    chipSaas.click();
    const inspTxt = sb.document.getElementById("atlasInspector")?.textContent || "";
    assert.match(inspTxt, /FEAS\s*\d+/, "Atlas inspector must display FEAS score");
    assert.doesNotMatch(inspTxt, /FEAS\s*0\b/, "BUG-05: Atlas inspector FEAS must not collapse to 0");
    assert.doesNotMatch(inspTxt, /MOAT\s*0\/10/, "BUG-05: Atlas inspector MOAT must not collapse to 0/10");

    // Checking #atlasIncludeGraveyardToggle reveals killed idea
    const grvChk = sb.document.getElementById("atlasIncludeGraveyardToggle");
    grvChk.checked = true;
    grvChk.dispatchEvent(new MockEvent("change", { bubbles: true, target: grvChk }));
    assert.ok(sb.document.getElementById("atlasClusterSvg").querySelector('[data-atlas-id="opp-grv-1"]'), "BUG-05: #atlasIncludeGraveyardToggle checked must reveal killed ideas");
  });

  // --------------------------------------------------------------------------
  // 15. BUG-06: monotoneCubicSplineToSvgPath Zero Overshoot Across 100% -> 0% -> 95%
  // --------------------------------------------------------------------------
  await runTest("15. spline.js BUG-06 Fritsch-Carlson monotone cubic spline never overshoots bounds", () => {
    const sb = createSandbox();
    runScripts(sb, ["spline.js"]);
    const pts = [
      { x: 62, y: 56 },   // 100% (topY)
      { x: 166, y: 304 }, // 0% (botY)
      { x: 270, y: 68 },  // 95% (near topY)
      { x: 374, y: 304 }, // 0%
    ];
    const pathD = sb.VentureSpline.monotoneCubicSplineToSvgPath(pts);
    const segRegex = /C\s*([-\d.]+)\s+([-\d.]+),\s*([-\d.]+)\s+([-\d.]+),\s*([-\d.]+)\s+([-\d.]+)/g;
    let m;
    let segIdx = 0;
    while ((m = segRegex.exec(pathD))) {
      const y0 = pts[segIdx].y;
      const cy1 = Number(m[2]);
      const cy2 = Number(m[4]);
      const y3 = Number(m[6]);
      const lo = Math.min(y0, y3) - 1e-4;
      const hi = Math.max(y0, y3) + 1e-4;
      for (let step = 0; step <= 50; step += 1) {
        const t = step / 50;
        const u = 1 - t;
        const by = u * u * u * y0 + 3 * u * u * t * cy1 + 3 * u * t * t * cy2 + t * t * t * y3;
        assert.ok(by >= lo && by <= hi, `BUG-06: Spline segment ${segIdx} overshot [${lo}, ${hi}] with y=${by.toFixed(3)} at t=${t}`);
      }
      segIdx += 1;
    }
    assert.equal(segIdx, pts.length - 1, "Must produce cubic Bezier segment for each adjacent point pair");
  });

  // --------------------------------------------------------------------------
  // 16. BUG-07, BUG-11.2, BUG-11.5, BUG-11.7:
  //     Tasks Graveyard Toggle + ARCHIVED · KILLED + updatedAt/DUE + 3-Way Service/3PL +
  //     ACTIVE LIMITS + demo_tour.js Live Counts
  // --------------------------------------------------------------------------
  await runTest("16. app.js & demo_tour.js BUG-07/11.2/11.5/11.7 Tasks Graveyard, Service 3PL, ACTIVE LIMITS & Banner", async () => {
    const mockDiskState = {
      schemaVersion: 4,
      profile: { ...(meta.founderConstraints.profileDefaults || {}), hardCap: 15000 },
      selfGraph: {
        id: "default",
        capitalCeiling: 15000,
        runwayMonths: 9,
        weeklyHoursAvailable: 18,
        paybackHorizonDays: 45,
        riskTolerance: "balanced",
        verifiableSkills: [{ id: "sk1", name: "Python" }],
        ownedAssets: [],
        socialAgency: [],
        interests: [],
        antiGoals: [{ id: "ag1", name: "Commercial warehouse lease" }],
      },
      candidates: [
        {
          id: "opp-soc2-drift",
          name: "Automated SOC2 Monitor",
          track: "SaaS & Workflow",
          oppStatus: "validating",
          reviewStatus: "shortlisted",
          whatItIs: "Compliance automation.",
          buyer: "CTOs",
          econ: { sellPrice: 650, landedBom: 35, capex: 800, targetMonthlyUnits: 10 },
        },
        {
          id: "opp-ecom-returns",
          name: "Boutique E-Commerce Reverse Logistics",
          track: "Marketplace & Distribution",
          oppStatus: "killed",
          reviewStatus: "dismissed",
          killReason: "Warehouse lease floor destroys margin.",
          whatItIs: "Reverse logistics fulfillment and 3PL courier hub.",
          buyer: "Shopify apparel brands",
          econ: { sellPrice: 300, landedBom: 120, capex: 8000, targetMonthlyUnits: 10 },
        },
        {
          id: "opp-cold-iot",
          name: "Cold-chain Pharma IoT Sensor Logistics",
          track: "Marketplace & Distribution",
          oppStatus: "exploring",
          reviewStatus: "inbox",
          flags: {},
          whatItIs: "Connected cold-chain sensor kit for clinic logistics.",
          buyer: "Specialty pharmacies",
          econ: { sellPrice: 500, landedBom: 180, capex: 2000, targetMonthlyUnits: 10 },
        },
      ],
      evidenceLedger: [
        { id: "ev-a", opportunityId: "opp-soc2-drift", opportunityIds: ["opp-soc2-drift"], claim: "CTOs pay $650/mo", category: "pricing", confidence: "Unknown", riskWeight: 5, evidenceMode: "market" },
      ],
      validationBets: [
        {
          id: "bet-active",
          opportunityId: "opp-soc2-drift",
          evidenceId: "ev-a",
          hypothesis: "Call 5 CTOs",
          successMetric: ">=2 pay",
          status: "running",
          updatedAt: "2026-12-01T10:00:00Z",
          deadline: "2026-12-28",
        },
        {
          id: "bet-killed-ecom",
          opportunityId: "opp-ecom-returns",
          evidenceId: "",
          hypothesis: "Test 3PL SLA with apparel brands",
          successMetric: ">=3 signed",
          status: "failed",
          updatedAt: "2026-12-02T10:00:00Z",
          deadline: "2026-12-29",
        },
        {
          id: "bet-cold-iot",
          opportunityId: "opp-cold-iot",
          evidenceId: "",
          hypothesis: "Bench test cold-chain IoT sensor calibration",
          successMetric: ">=2 clinics trial",
          status: "planned",
          updatedAt: "2026-12-03T10:00:00Z",
          deadline: "2026-12-30",
        },
      ],
      thoughts: [
        { id: "th-1", title: "Spark 1", status: "raw" },
        { id: "th-2", title: "Spark 2", status: "raw" },
      ],
      ideaLinks: [],
      buyers: [],
      experiments: [],
      entities: [],
      resources: [],
      ledger: [],
      ideaNotes: [],
      beliefUpdates: [],
      safeguards: [],
      circuitBreakerQuestions: [],
      coherenceAudit: [],
      outreachScripts: [],
      weeklyRetros: [],
      focusLog: { knowledgeHrs: 0, validationHrs: 0, entries: [] },
    };

    const sb = createSandbox({
      fetchHandler: async (url) => {
        if (url === "/api/health") return { ok: true, status: 200, json: async () => ({ ok: true, mode: "local-disk" }) };
        if (url.startsWith("/api/meta")) return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ ok: true, meta }) };
        if (url.startsWith("/api/capabilities")) return { ok: true, status: 200, json: async () => ({ ok: true, capabilities: {} }) };
        if (url.startsWith("/api/hygiene/report")) return { ok: true, status: 200, json: async () => ({ ok: false, available: false }) };
        if (url.startsWith("/api/state")) return { ok: true, status: 200, headers: { get: () => '"etag-t16"' }, json: async () => ({ ok: true, exists: true, state: mockDiskState }) };
        if (url.startsWith("/api/research-cursor")) return { ok: true, status: 200, json: async () => ({ ok: false }) };
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      },
    });
    runScripts(sb, ["spline.js", "engine.js", "seed_data.js", "atlas.js", "idea_detail.js", "resources.js", "ecosystem.js", "decision_ui.js", "knowledge_ui.js", "demo_tour.js", "app.js"]);
    for (let i = 0; i < 40; i += 1) {
      await new Promise((r) => setImmediate(r));
      if (sb.document.getElementById("dashProfileChips")?.children?.length) break;
    }

    // BUG-11.7: ACTIVE LIMITS renders live Self-Graph limits & anti-goals
    const chipsText = sb.document.getElementById("dashProfileChips").textContent;
    assert.match(chipsText, /Budget ≤ \$15,000/);
    assert.match(chipsText, /Hours ≤ 18h\/wk/);
    assert.match(chipsText, /Payback ≤ 45d/);
    assert.match(chipsText, /Avoid: Commercial warehouse lease/);

    // BUG-11.2: EXAMPLE ACTIVE banner renders dynamic live counts (2 thoughts · 2 active ideas · 1 graveyard)
    const bannerTxt = sb.document.getElementById("welcomeQuickstartBar").textContent;
    assert.match(bannerTxt, /2 thoughts · 2 active ideas · 1 graveyard/);
    assert.ok(!bannerTxt.includes("5 thoughts · 4 ideas"), "BUG-11.2: Must not render hardcoded 5 thoughts / 4 ideas");

    // Gate 2 fix: #navTaskCount excludes killed Graveyard bet (2 active bets, NOT 3) even after renderOverview() runs
    assert.equal(sb.document.getElementById("navTaskCount").textContent, "2", "#navTaskCount must exclude killed Graveyard tasks after renderOverview()");
    sb.VentureAppHooks().switchTab("overview");
    assert.equal(sb.document.getElementById("navTaskCount").textContent, "2", "#navTaskCount must stay free of killed Graveyard tasks after switching to overview");

    // BUG-07 & BUG-11.5: Tasks default hides killed bet, shows updatedAt (2026-12-01) + DUE (2026-12-28)
    sb.VentureAppHooks().switchTab("tasks");
    const taskBody = sb.document.getElementById("taskMatrixBody");
    assert.ok(taskBody.querySelector('tr[data-task-row-key="bet:bet-active"]'));
    assert.equal(taskBody.querySelector('tr[data-task-row-key="bet:bet-killed-ecom"]'), null, "BUG-07: Killed bet must be hidden by default");
    const activeRowHtml = taskBody.querySelector('tr[data-task-row-key="bet:bet-active"]').textContent;
    assert.match(activeRowHtml, /2026-12-01/);
    assert.match(activeRowHtml, /DUE 2026-12-28/);

    // Gate 2 fix: classifyIdeaTrack classifies "Cold-chain Pharma IoT Sensor Logistics" (track: Marketplace & Distribution, flags: {}) as hardware (VENDOR RFQ)
    const coldRow = taskBody.querySelector('tr[data-task-row-key="bet:bet-cold-iot"]');
    assert.ok(coldRow);
    coldRow.querySelector('[data-prep-key="bet:bet-cold-iot"]').click();
    assert.match(sb.document.getElementById("taskOutreachWorkbench").textContent, /VENDOR RFQ/, "IoT Sensor Logistics must classify as hardware (VENDOR RFQ)");

    // Check #taskShowGraveyardToggle -> reveals bet-killed-ecom with ARCHIVED · KILLED & Service/3PL outreach
    const grvToggle = sb.document.getElementById("taskShowGraveyardToggle");
    grvToggle.checked = true;
    grvToggle.dispatchEvent(new MockEvent("change", { bubbles: true, target: grvToggle }));
    const killedRow = taskBody.querySelector('tr[data-task-row-key="bet:bet-killed-ecom"]');
    assert.ok(killedRow, "BUG-07: Checking #taskShowGraveyardToggle must reveal killed bet");
    assert.match(killedRow.textContent, /ARCHIVED · KILLED/);

    killedRow.querySelector('[data-prep-key="bet:bet-killed-ecom"]').click();
    const wb = sb.document.getElementById("taskOutreachWorkbench");
    assert.match(wb.textContent, /PARTNER \/ 3PL SLA & PILOT QUOTE/, "BUG-11.5: Service/Logistics task must emit 3PL SLA outreach, not hardware BOM RFQ");
  });

  // --------------------------------------------------------------------------
  // 17. BUG-07 & Circuit / Constellation Graph:
  //     blindSpotPatterns Excludes Killed Ideas, 4-Mode Canvas & Weighted Closeness
  // --------------------------------------------------------------------------
  await runTest("17. knowledge_ui.js BUG-07 blindSpotPatterns excludes killed & 4-mode Circuit/Constellation Canvas", () => {
    const sb = createSandbox();
    runScripts(sb, ["spline.js", "engine.js", "circuit_graph.js", "decision_ui.js", "knowledge_ui.js"]);
    sb.VentureEngine.configureMeta(meta);

    const ctx = makeSampleDecisionContext(sb, {
      candidates: [
        { id: "opp-live-1", name: "Live Active Idea", track: "SaaS & Workflow", oppStatus: "exploring", whatItIs: "Live", buyer: "CTOs", leverageTags: ["compliance"], econ: { sellPrice: 500, landedBom: 20, capex: 500, targetMonthlyUnits: 10 } },
        { id: "opp-live-2", name: "Distant Linked Idea", track: "SaaS & Workflow", oppStatus: "exploring", whatItIs: "Weakly linked", buyer: "Ops", econ: { sellPrice: 450, landedBom: 20, capex: 500, targetMonthlyUnits: 10 } },
        { id: "opp-dead-1", name: "Dead Graveyard Idea", track: "AI & Automation", oppStatus: "killed", reviewStatus: "dismissed", killReason: "Blocked", whatItIs: "Dead", buyer: "Clinics", econ: { sellPrice: 400, landedBom: 20, capex: 500, targetMonthlyUnits: 10 } },
      ],
      evidenceLedger: [
        { id: "ev-live-gap", opportunityId: "opp-live-1", opportunityIds: ["opp-live-1"], claim: "Live gap", category: "pricing", confidence: "Unknown", riskWeight: 5 },
        { id: "ev-dead-gap", opportunityId: "opp-dead-1", opportunityIds: ["opp-dead-1"], claim: "Dead gap", category: "regulatory", confidence: "Contradicted", riskWeight: 5 },
      ],
      thoughts: [
        { id: "th-kg-1", title: "Spark A", status: "promoted", tags: ["compliance"], linkedIdeaIds: ["opp-live-1"] },
      ],
      ideaLinks: [
        { id: "lk-kg-strong", sourceType: "thought", sourceId: "th-kg-1", targetType: "idea", targetId: "opp-live-1", relation: "inspired_by", strength: 5 },
        { id: "lk-kg-weak", sourceType: "idea", sourceId: "opp-live-1", targetType: "idea", targetId: "opp-live-2", relation: "synergizes_with", strength: 1 },
      ],
    });

    sb.VentureKnowledgeUI.renderPatternsView(ctx, {});
    const patEl = sb.document.getElementById("patternsViewHost");
    const patText = patEl.textContent;
    assert.match(patText, /pricing/i);
    assert.ok(!patText.includes("regulatory"), "BUG-07: Client fallback blindSpotPatterns must exclude killed idea's regulatory gap");

    // Default landing mode is Circuit Flow (#kgCanvasStage[data-kg-mode="circuit"])
    const stageEl = patEl.querySelector("#kgCanvasStage");
    const cyHost = patEl.querySelector("#kgCyContainer");
    assert.ok(stageEl && cyHost, "#kgCanvasStage and #kgCyContainer must render");
    assert.equal(stageEl.getAttribute("data-kg-mode"), "circuit", "#patternsViewHost must default to Circuit Flow mode");

    // Switch to Ecosystem Constellation mode for weighted spring distances, compound containers & shared #theme hubs
    const constBtn = patEl.querySelector("#kgModeConstellationBtn");
    assert.ok(constBtn, "#kgModeConstellationBtn must render");
    constBtn.click();
    assert.equal(patEl.querySelector("#kgCanvasStage").getAttribute("data-kg-mode"), "constellation");
    assert.ok(patEl.querySelectorAll(".kg-compound-box").length >= 1, "Constellation mode must render collapsible .kg-compound-box containers");

    const mirror = patEl.querySelector(".kg-semantic-mirror");
    assert.ok(mirror.querySelector(".kg-edge-lbl"), "Edge labels must render in semantic mirror");
    const thNode = mirror.querySelector('[data-kg-key="thought:th-kg-1"]');
    const strongIdeaNode = mirror.querySelector('[data-kg-key="idea:opp-live-1"]');
    const weakIdeaNode = mirror.querySelector('[data-kg-key="idea:opp-live-2"]');
    const themeNode = mirror.querySelector('[data-kg-type="theme"]');
    assert.ok(thNode && strongIdeaNode && weakIdeaNode && themeNode, "Thought, Idea, and shared Theme nodes must render");
    const dist = (a, b) => Math.hypot(
      Number(a.getAttribute("data-kg-x")) - Number(b.getAttribute("data-kg-x")),
      Number(a.getAttribute("data-kg-y")) - Number(b.getAttribute("data-kg-y"))
    );
    const strongDist = dist(thNode, strongIdeaNode);
    const weakDist = dist(strongIdeaNode, weakIdeaNode);
    assert.ok(
      strongDist < weakDist,
      `Stronger edge (5/5, ${strongDist.toFixed(1)}px) must be shorter than weaker edge (1/5, ${weakDist.toFixed(1)}px)`
    );

    // Zoom & Reset controls
    const zoomInBtn = patEl.querySelector("#kgZoomInBtn");
    const zoomResetBtn = patEl.querySelector("#kgZoomResetBtn");
    const zoomLbl = patEl.querySelector("#kgZoomLabel");
    assert.ok(zoomInBtn && zoomResetBtn && zoomLbl, "Zoom controls must render");
    zoomInBtn.click();
    assert.notEqual(zoomLbl.textContent, "100%", "Clicking zoom in must increase zoom readout");
    zoomResetBtn.click();
    assert.equal(zoomLbl.textContent, "100%", "Clicking reset must return zoom to 100%");

    // Multi-dimensional controls + Semantic Clustering (SHOW x CLUSTER)
    assert.ok(patEl.querySelector("#kgColorBySelect") && patEl.querySelector("#kgSizeBySelect") && patEl.querySelector("#kgMinStrengthSelect") && patEl.querySelector("#kgInspectorBar"));
    const nodeFilterSel = patEl.querySelector("#kgNodeFilterSelect");
    const clusterBySel = patEl.querySelector("#kgClusterBySelect");
    assert.ok(nodeFilterSel && clusterBySel, "SHOW and CLUSTER selectors must render inside HUD");

    // Cluster Ideas by Theme (#compliance)
    clusterBySel.value = "theme";
    clusterBySel.dispatchEvent(new sb.Event("change"));
    const nf2 = patEl.querySelector("#kgNodeFilterSelect");
    nf2.value = "ideas";
    nf2.dispatchEvent(new sb.Event("change"));
    assert.equal(patEl.querySelectorAll('[data-kg-type="thought"]').length, 0, "SHOW: ideas must hide thoughts");
    assert.match(patEl.querySelector(".kg-compound-layer").textContent, /#compliance/, "CLUSTER: theme must label #compliance compound box");

    // Cluster Thoughts by Theme
    const nf3 = patEl.querySelector("#kgNodeFilterSelect");
    nf3.value = "thoughts";
    nf3.dispatchEvent(new sb.Event("change"));
    assert.equal(patEl.querySelectorAll('[data-kg-type="idea"]').length, 0, "SHOW: thoughts must hide ideas");
    assert.equal(patEl.querySelectorAll('[data-kg-type="thought"]').length, 1, "SHOW: thoughts must keep thought nodes");

    // Reset SHOW to All and switch to Feasibility Quadrants mode
    const nf4 = patEl.querySelector("#kgNodeFilterSelect");
    nf4.value = "all";
    nf4.dispatchEvent(new sb.Event("change"));
    const quadBtn = patEl.querySelector("#kgModeQuadBtn");
    assert.ok(quadBtn, "Feasibility Quadrants toggle must render");
    quadBtn.click();
    assert.equal(patEl.querySelector("#kgCanvasStage").getAttribute("data-kg-mode"), "quadrants");
    assert.ok(patEl.querySelector(".kg-quad-backdrop"), "Feasibility Quadrants backdrop must render in quadrants mode");
    assert.match(patEl.querySelector(".kg-quad-backdrop").textContent, /FEASIBLE SWEET SPOT/);
    assert.ok(patEl.querySelector("#kgXAxisSelect") && patEl.querySelector("#kgYAxisSelect"), "X and Y axis selectors must appear in quadrants mode");

    // Switch to Single-Idea Circuit Focus mode
    const focusBtn = patEl.querySelector("#kgModeFocusBtn");
    assert.ok(focusBtn, "#kgModeFocusBtn must render");
    focusBtn.click();
    assert.equal(patEl.querySelector("#kgCanvasStage").getAttribute("data-kg-mode"), "focus");
    assert.ok(patEl.querySelector("#kgFocusBreadcrumb") && patEl.querySelector("#kgFocusPnLBar"), "Focus mode must render #kgFocusBreadcrumb and #kgFocusPnLBar");
  });

  // --------------------------------------------------------------------------
  // 18. P2-1: 20-Idea / 200-Atom Scale Test (Top-5/Focused Strand Pills,
  //     #ovToggleAllStrandsBtn, 2D Label Relaxation, rAF Throttling)
  // --------------------------------------------------------------------------
  await runTest("18. P2-1 20-idea / 200-atom scale rendering, top-5 pill cap, 2D relaxation & rAF throttling", async () => {
    const candidates20 = Array.from({ length: 20 }, (_, i) => ({
      id: `opp-20-${String(i + 1).padStart(2, "0")}`,
      name: `Scale Idea ${i + 1} Telemetry`,
      track: i % 2 === 0 ? "SaaS & Workflow" : "Connected Hardware & IoT",
      oppStatus: "exploring",
      reviewStatus: "inbox",
      timeToCash: `${15 + i} days`,
      paybackDays: 15 + i,
      requiredWeeklyHours: 10 + (i % 5),
      whatItIs: "High-density scale portfolio item.",
      buyer: "Ops teams ($500/mo)",
      scores: { bleedingBudget: 14 + (i % 6), speedToCash: 10 + (i % 5), channelReach: 10, unitEcon: 8, blackBoxPurity: 8, gate0SpeedCost: 8, ipPilotFit: 4, softwareAiMoat: 7, volumeSafety: 4 },
      econ: { sellPrice: 500 + i * 20, landedBom: 30 + i * 4, capex: 600 + i * 100, initialInventory: 0, targetMonthlyUnits: 10 },
    }));
    const atoms200 = [];
    for (let i = 0; i < 20; i += 1) {
      const oid = candidates20[i].id;
      for (let j = 0; j < 10; j += 1) {
        atoms200.push({
          id: `ev-200-${i}-${j}`,
          opportunityId: oid,
          opportunityIds: [oid],
          claim: `Scale claim ${i}-${j}`,
          category: j % 2 === 0 ? "pricing" : "demand",
          confidence: j === 0 ? "Unknown" : "Verified",
          riskWeight: 4,
          evidenceMode: j % 2 === 0 ? "market" : "desk",
        });
      }
    }

    const sb = createSandbox();
    runScripts(sb, ["spline.js", "engine.js", "decision_ui.js"]);
    sb.VentureEngine.configureMeta(meta);
    const ctx = makeSampleDecisionContext(sb, {
      candidates: candidates20,
      evidenceLedger: atoms200,
      selfGraph: { capitalCeiling: 25000, weeklyHoursAvailable: 20, paybackHorizonDays: 60 },
    });
    const DecisionUI = sb.VentureDecisionUI;

    // Default showAllStrands=false caps right-edge pills to <= 6 (top-5 + optional focused) and strands to 8
    DecisionUI.renderOverviewParallelAxes(ctx, {});
    const toggleBtn = sb.document.getElementById("ovToggleAllStrandsBtn");
    assert.ok(toggleBtn && toggleBtn.textContent.includes("All (20)"));
    const defaultPills = sb.document.querySelectorAll("#matrixContainer rect.ov-strand-pill-bg");
    assert.ok(defaultPills.length <= 6 && defaultPills.length >= 5, `P2-1: Default >8 ideas must cap strand pills to top-5/focused, got ${defaultPills.length}`);

    // Clicking #ovToggleAllStrandsBtn shows all 20 strand pills cleanly
    toggleBtn.click();
    const allPills = sb.document.querySelectorAll("#matrixContainer rect.ov-strand-pill-bg");
    assert.equal(allPills.length, 20, "P2-1: Toggling All (20) must render all 20 strand pills");

    // 2D Cluster renders all 20 bubbles without NaN label coords or overlapping label bounding boxes (clustered + spread)
    const assertZero2dLabelOverlaps = (radarCtx, label) => {
      DecisionUI.filterState.overviewPlotMode = "cluster2d";
      DecisionUI.renderOpportunityRadar(radarCtx, {});
      const bubbleLabels = sb.document.querySelectorAll("#matrixContainer svg.ov-radar-svg text.matrix-dot-label");
      assert.equal(bubbleLabels.length, 20, `${label}: expected 20 bubble labels`);
      const boxes = bubbleLabels.map((lbl) => {
        const lx = Number(lbl.getAttribute("x"));
        const ly = Number(lbl.getAttribute("y"));
        assert.ok(Number.isFinite(lx) && Number.isFinite(ly), `${label}: label coords must be finite`);
        const anchor = lbl.getAttribute("text-anchor") || "start";
        const boxW = Math.max(48, String(lbl.textContent || "").length * 6.4 + 4);
        const x1 = anchor === "end" ? lx - boxW : anchor === "middle" ? lx - boxW * 0.5 : lx;
        return { x1, x2: x1 + boxW, y1: ly - 10, y2: ly + 3, txt: lbl.textContent };
      });
      for (let i = 0; i < boxes.length; i += 1) {
        for (let j = i + 1; j < boxes.length; j += 1) {
          const a = boxes[i];
          const b = boxes[j];
          const overlap = a.x1 < b.x2 && a.x2 > b.x1 && a.y1 < b.y2 && a.y2 > b.y1;
          assert.ok(!overlap, `${label}: 2D label collision between "${a.txt}" and "${b.txt}"`);
        }
      }
    };
    assertZero2dLabelOverlaps(ctx, "spread-20");

    // Tightly clustered 20-idea distribution (all sharing top-right scores) -> 0 overlaps
    const clustered20 = candidates20.map((c, idx) => ({
      ...c,
      id: `opp-clus-${idx + 1}`,
      name: `Clustered Idea ${idx + 1}`,
      scores: { bleedingBudget: 18, speedToCash: 14, channelReach: 13, unitEcon: 9, blackBoxPurity: 9, gate0SpeedCost: 9, ipPilotFit: 4, softwareAiMoat: 9, volumeSafety: 4 },
      econ: { sellPrice: 800, landedBom: 30, capex: 800, initialInventory: 0, targetMonthlyUnits: 12 },
    }));
    const clusCtx = makeSampleDecisionContext(sb, {
      candidates: clustered20,
      evidenceLedger: [],
      selfGraph: { capitalCeiling: 25000, weeklyHoursAvailable: 20, paybackHorizonDays: 60 },
    });
    assertZero2dLabelOverlaps(clusCtx, "clustered-20");

    // rAF throttling check in app.js on slider drag (deferRaf=true coalesces burst slider inputs)
    const mockDiskState = {
      schemaVersion: 4,
      profile: { ...(meta.founderConstraints.profileDefaults || {}), hardCap: 15000 },
      selfGraph: { id: "default", capitalCeiling: 15000, runwayMonths: 9, weeklyHoursAvailable: 18, paybackHorizonDays: 45, riskTolerance: "balanced", verifiableSkills: [], ownedAssets: [], socialAgency: [], interests: [], antiGoals: [] },
      candidates: candidates20,
      evidenceLedger: atoms200,
      validationBets: [], thoughts: [], ideaLinks: [], buyers: [], experiments: [], entities: [], resources: [], ledger: [], ideaNotes: [], beliefUpdates: [], safeguards: [], circuitBreakerQuestions: [], coherenceAudit: [], outreachScripts: [], weeklyRetros: [], focusLog: { knowledgeHrs: 0, validationHrs: 0, entries: [] },
    };
    const sbRaf = createSandbox({
      deferRaf: true,
      fetchHandler: async (url) => {
        if (url === "/api/health") return { ok: true, status: 200, json: async () => ({ ok: true, mode: "local-disk" }) };
        if (url.startsWith("/api/meta")) return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ ok: true, meta }) };
        if (url.startsWith("/api/capabilities")) return { ok: true, status: 200, json: async () => ({ ok: true, capabilities: {} }) };
        if (url.startsWith("/api/hygiene/report")) return { ok: true, status: 200, json: async () => ({ ok: false, available: false }) };
        if (url.startsWith("/api/state")) return { ok: true, status: 200, headers: { get: () => '"etag-raf"' }, json: async () => ({ ok: true, exists: true, state: mockDiskState }) };
        if (url.startsWith("/api/research-cursor")) return { ok: true, status: 200, json: async () => ({ ok: false }) };
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      },
    });
    runScripts(sbRaf, ["spline.js", "engine.js", "seed_data.js", "atlas.js", "idea_detail.js", "resources.js", "ecosystem.js", "decision_ui.js", "knowledge_ui.js", "demo_tour.js", "app.js"]);
    for (let i = 0; i < 40; i += 1) {
      await new Promise((r) => setImmediate(r));
      if (sbRaf.document.getElementById("cfbCapRange")) break;
    }
    sbRaf._flushRafs();
    const rafBefore = sbRaf._getRafCount();
    const sld = sbRaf.document.getElementById("cfbCapRange");
    for (const v of ["16000", "17000", "18000", "19000", "20000"]) {
      sld.value = v;
      sld.dispatchEvent(new MockEvent("input", { bubbles: true, target: sld }));
    }
    const rafAdded = sbRaf._getRafCount() - rafBefore;
    assert.equal(rafAdded, 1, `P2-1: 5 rapid slider drags must coalesce into 1 rAF redraw, got ${rafAdded}`);
    sbRaf._flushRafs();
    assert.equal(sbRaf.VentureDecisionUI.filterState.capitalCeiling, 20000);
  });

  // 12. Research Queue UI, Dual-Lane Controls & 1-Click Enqueue Wiring
  await runTest("12. Research Queue UI, Dual-Lane Controls & 1-Click Enqueue", async () => {
    const enqueuedPayloads = [];
    const sb = createSandbox({
      fetchHandler: async (url, opts) => {
        if (url === "/api/research/queue" && opts?.method === "POST") {
          const body = JSON.parse(opts.body || "{}");
          enqueuedPayloads.push(body);
          return {
            ok: true,
            status: 201,
            json: async () => ({
              ok: true,
              deduplicated: false,
              job: { id: "job-ui-test-1", status: "queued", targetRunner: body.targetRunner || "gemini_app" },
            }),
          };
        }
        if (url.startsWith("/api/research/queue")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              ok: true,
              jobs: [
                {
                  id: "job-ui-test-1",
                  jobType: "research_gap",
                  status: "queued",
                  targetRunner: "gemini_app",
                  opportunityId: "opp-1",
                  opportunityTitle: "Test Idea",
                  evidenceId: "ev-1",
                  priority: 88,
                  outboxRelPath: "outbox/pending/job-ui-test-1__test.md",
                  attempts: 0,
                  maxAttempts: 3,
                  alerts: [],
                  commitSummary: {},
                },
              ],
              summary: {
                queued: 1,
                leased: 0,
                running: 0,
                completed: 0,
                failed: 0,
                deadLetter: 0,
                active: 1,
                unreadAlerts: 0,
                highAlerts: 0,
                byRunner: { gemini_app: 1, antigravity: 0, any: 0 },
                todayTotal: 1,
                todayAntigravity: 0,
              },
              autopilotConfig: {
                enabled: false,
                defaultTargetRunner: "gemini_app",
                maxJobsPerDay: 12,
                maxAntigravityJobsPerDay: 3,
                maxChainDepth: 2,
              },
              unreadAlerts: [],
              geminiAppBatchPrompt: "Process outbox/pending/ into inbox/",
            }),
          };
        }
        if (url.startsWith("/api/research/workers")) {
          return { ok: true, status: 200, json: async () => ({ ok: true, workers: [] }) };
        }
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      },
    });

    runScripts(sb, ["spline.js", "engine.js", "decision_ui.js", "queue_ui.js"]);
    sb.VentureEngine.configureMeta(meta);
    assert.ok(sb.VentureQueueUI, "VentureQueueUI must register on global");
    assert.ok(sb.document.getElementById("headerResearchQueueBtn"), "Header Research Queue pill must exist");
    assert.ok(sb.document.getElementById("navQueueCount"), "Header queue counter must exist");
    assert.ok(sb.document.getElementById("tab-queue"), "Research Queue tab panel must exist");

    const ctx = makeSampleDecisionContext(sb, {
      candidates: [{ id: "opp-1", name: "Test Idea", track: "SaaS & Workflow", buyer: "SMBs", oppStatus: "exploring", econ: {} }],
      evidenceLedger: [{ id: "ev-1", opportunityId: "opp-1", opportunityIds: ["opp-1"], claim: "Buyers pay $200/mo", category: "pricing", confidence: "Unknown", riskWeight: 5, evidenceMode: "desk" }],
      selfGraph: { capitalCeiling: 25000, weeklyHoursAvailable: 20, paybackHorizonDays: 60 },
    });

    // Render Queue view
    await sb.VentureQueueUI.renderQueueView(ctx, {});
    const hostHtml = sb.document.getElementById("queueViewHost").innerHTML;
    assert.ok(hostHtml.includes("job-ui-test-1"), "Queue view must render queued job card");
    assert.ok(hostHtml.includes("Copy Gemini App Prompt"), "Queue view must include Gemini Mac App batch prompt button");
    assert.ok(hostHtml.includes("GEMINI APP (OUTBOX)"), "Queue view must label Gemini App outbox lane");

    // 1-click enqueue from NBA card
    sb.VentureDecisionUI.renderNextBestActionQueue(ctx, {});
    const nbaResearchBtn = sb.document.querySelector("[data-nba-research]");
    const nbaInspectBtn = sb.document.querySelector("[data-nba-inspect]");
    assert.ok(nbaResearchBtn, "NBA card must have 1-click research button");
    assert.ok(nbaInspectBtn, "NBA card must retain inspect prompt button");
    nbaResearchBtn.click();
    await new Promise((r) => setImmediate(r));
    assert.equal(enqueuedPayloads.length, 1, "Clicking NBA research button must POST /api/research/queue");
    assert.equal(enqueuedPayloads[0].opportunityId, "opp-1");
    assert.equal(enqueuedPayloads[0].evidenceId, "ev-1");
  });

  // 20. Constellation Zoom, Feasibility Quadrants & Multi-Dimensional Controls
  await runTest("20. Constellation Graph zoom, feasibility quadrants & multi-dimensional controls", () => {
    const sb = createSandbox();
    runScripts(sb, ["spline.js", "engine.js", "circuit_graph.js", "decision_ui.js", "knowledge_ui.js"]);
    sb.VentureEngine.configureMeta(meta);

    const ctx = makeSampleDecisionContext(sb, {
      candidates: [
        { id: "opp-q-1", name: "High-Fit SaaS Wedge", track: "SaaS & Workflow", oppStatus: "validating", whatItIs: "Fast wedge", buyer: "CTOs", leverageTags: ["ai"], econ: { sellPrice: 600, landedBom: 30, capex: 500, targetMonthlyUnits: 12 } },
        { id: "opp-q-2", name: "Heavy CapEx Hardware", track: "Connected Hardware & IoT", oppStatus: "exploring", whatItIs: "Capital heavy", buyer: "Plants", leverageTags: ["ai"], econ: { sellPrice: 1500, landedBom: 900, capex: 80000, targetMonthlyUnits: 2 } },
      ],
      evidenceLedger: [
        { id: "ev-q-1", opportunityId: "opp-q-1", opportunityIds: ["opp-q-1"], claim: "CTOs signed LOIs", category: "demand", confidence: "Verified", riskWeight: 5, evidenceMode: "market" },
      ],
      thoughts: [
        { id: "th-q-1", title: "AI compliance spark", status: "incubating", tags: ["ai"], linkedIdeaIds: ["opp-q-1"] },
      ],
      ideaLinks: [
        { id: "lk-q-strong", sourceType: "thought", sourceId: "th-q-1", targetType: "idea", targetId: "opp-q-1", relation: "inspired_by", strength: 5 },
        { id: "lk-q-weak", sourceType: "idea", sourceId: "opp-q-1", targetType: "idea", targetId: "opp-q-2", relation: "synergy", strength: 2 },
      ],
      selfGraph: { capitalCeiling: 25000, weeklyHoursAvailable: 20, paybackHorizonDays: 60 },
    });

    sb.VentureKnowledgeUI.renderPatternsView(ctx, {});
    const patEl = sb.document.getElementById("patternsViewHost");
    const zoomInBtn = patEl.querySelector("#kgZoomInBtn");
    const zoomResetBtn = patEl.querySelector("#kgZoomResetBtn");
    const zoomLabel = patEl.querySelector("#kgZoomLabel");
    assert.ok(zoomInBtn && zoomResetBtn && zoomLabel, "Zoom controls must render");
    assert.equal(zoomLabel.textContent, "100%");

    zoomInBtn.click();
    assert.notEqual(zoomLabel.textContent, "100%", "Zoom In must increase zoom readout");

    zoomResetBtn.click();
    assert.equal(zoomLabel.textContent, "100%", "Reset/Fit must restore 100% zoom");

    // Switch to Feasibility Quadrants mode
    const quadBtn = patEl.querySelector("#kgModeQuadBtn");
    assert.ok(quadBtn, "Feasibility Quadrants mode button must exist");
    quadBtn.click();
    assert.equal(patEl.querySelector("#kgCanvasStage").getAttribute("data-kg-mode"), "quadrants");
    assert.ok(patEl.querySelectorAll(".kg-quad-lbl").length >= 4, "Quadrants mode must render 4 quadrant labels");
    assert.ok(patEl.querySelector("#kgXAxisSelect") && patEl.querySelector("#kgYAxisSelect"), "Quadrants mode must expose X/Y axis pickers");

    // Multi-dimensional encoders & link strength filter
    const colorSel = patEl.querySelector("#kgColorBySelect");
    const sizeSel = patEl.querySelector("#kgSizeBySelect");
    const linkSel = patEl.querySelector("#kgMinStrengthSelect");
    assert.ok(colorSel && sizeSel && linkSel, "Color, Size, and Min Link selectors must exist");
    colorSel.value = "feasibility";
    colorSel.dispatchEvent(new MockEvent("change", { bubbles: true, target: colorSel }));
    sizeSel.value = "confidence";
    sizeSel.dispatchEvent(new MockEvent("change", { bubbles: true, target: sizeSel }));
    linkSel.value = "4";
    linkSel.dispatchEvent(new MockEvent("change", { bubbles: true, target: linkSel }));
    assert.ok(patEl.querySelector("#kgInspectorBar"), "Live inspector bar must render");
  });

  // 21. In-App Documentation Wiki Page (#/wiki) & Markdown Renderer
  await runTest("21. In-app Documentation Wiki page (#/wiki), TOC, Markdown tables/code & search", async () => {
    const sampleMd = [
      "# Aibo Master Wiki",
      "> Local-first Entrepreneur OS",
      "## 1. Architecture",
      "| Layer | File |",
      "| :--- | :--- |",
      "| Server | `server.py` |",
      "```bash",
      "python3 server.py --port 8790",
      "```",
      "See [Data Safety](DATA_SAFETY_CONTRACT.md) for invariants.",
    ].join("\n");

    const sb = createSandbox({
      fetchHandler: async (url) => {
        if (url === "/api/docs") {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              ok: true,
              docs: [
                { slug: "wiki", title: "Complete Reference Manual & Wiki", path: "WIKI.md", badge: "MASTER WIKI", exists: true, sizeBytes: 42000 },
                { slug: "data-safety", title: "Data Safety Contract", path: "DATA_SAFETY_CONTRACT.md", badge: "SAFETY", exists: true, sizeBytes: 1200 },
              ],
            }),
          };
        }
        if (url === "/api/docs/wiki") {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              ok: true,
              doc: { slug: "wiki", title: "Complete Reference Manual & Wiki", path: "WIKI.md", badge: "MASTER WIKI", markdown: sampleMd, sizeBytes: sampleMd.length },
            }),
          };
        }
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      },
    });

    runScripts(sb, ["wiki_ui.js"]);
    assert.ok(sb.VentureWikiUI, "VentureWikiUI must register on global");
    assert.ok(sb.document.getElementById("headerWikiBtn"), "Top bar Wiki button must exist");
    assert.ok(sb.document.getElementById("tab-wiki"), "In-app Wiki tab panel must exist");

    await sb.VentureWikiUI.renderWikiView({}, {}, "wiki");
    const hostHtml = sb.document.getElementById("wikiViewHost").innerHTML;
    assert.ok(hostHtml.includes("Aibo Master Wiki"), "Wiki must render H1 title");
    assert.ok(hostHtml.includes("wiki-toc-item"), "Wiki sidebar TOC must render");
    assert.ok(hostHtml.includes("wiki-table"), "Wiki must render GFM Markdown tables");
    assert.ok(hostHtml.includes("data-wiki-copy-code"), "Wiki code blocks must include Copy button");
    assert.ok(hostHtml.includes('data-wiki-doc="data-safety"'), "Internal .md links must resolve to in-app Wiki doc buttons");

    const searchInp = sb.document.getElementById("wikiSearchInput");
    assert.ok(searchInp, "In-page Wiki search input must exist");
    searchInp.value = "server.py";
    searchInp.dispatchEvent(new MockEvent("input", { bubbles: true, target: searchInp }));
    assert.match(sb.document.getElementById("wikiSearchStatus").textContent, /matching block/);
  });

  // 21b. Wiki Markdown Image Rendering, docPath Resolution, XSS/Traversal Guards & CSS Tokens
  await runTest("21b. Wiki Markdown image rendering, docPath resolution, XSS/traversal guards & CSS figure tokens", async () => {
    const sb = createSandbox({
      fetchHandler: async (url) => {
        if (url === "/api/docs") {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              ok: true,
              docs: [
                { slug: "recipes", title: "Use Cases & Recipes", path: "docs/USE_CASES_AND_RECIPES.md", badge: "RECIPES", exists: true, sizeBytes: 2048 },
              ],
            }),
          };
        }
        if (url === "/api/docs/recipes") {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              ok: true,
              doc: {
                slug: "recipes",
                title: "Use Cases & Recipes",
                path: "docs/USE_CASES_AND_RECIPES.md",
                badge: "RECIPES",
                markdown: "# Recipes\n\n![Patterns](screenshots/patterns-dark.png \"Patterns Studio\")",
                sizeBytes: 128,
              },
            }),
          };
        }
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      },
    });
    runScripts(sb, ["wiki_ui.js"]);
    const { renderMarkdown, renderWikiView } = sb.VentureWikiUI;

    const parseFragment = (fragmentHtml) => {
      const box = sb.document.createElement("div");
      box.innerHTML = fragmentHtml;
      return box;
    };

    // 1) Standalone image line with title renders semantic <figure class="wiki-figure"> + loading="eager" + <figcaption>
    const standaloneMd = [
      "Intro paragraph before image.",
      '![Overview Dark](docs/screenshots/overview-dark.png "Obsidian Studio")',
      "Follow-up paragraph after image.",
      "![Patterns Graph](docs/screenshots/patterns-dark.png)",
    ].join("\n");
    const standaloneOut = renderMarkdown(standaloneMd);
    const standaloneDom = parseFragment(standaloneOut.html);
    const figures = standaloneDom.querySelectorAll("figure.wiki-figure");
    assert.equal(figures.length, 2, "Standalone image lines must render two <figure class=\"wiki-figure\"> elements");

    const fig1Img = figures[0].querySelector("img.wiki-img");
    const fig1Cap = figures[0].querySelector("figcaption.wiki-figcaption");
    assert.ok(fig1Img, "First figure must contain <img class=\"wiki-img\">");
    assert.equal(fig1Img.getAttribute("src"), "/docs/screenshots/overview-dark.png");
    assert.equal(fig1Img.getAttribute("alt"), "Overview Dark");
    assert.equal(fig1Img.getAttribute("title"), "Obsidian Studio");
    assert.equal(fig1Img.getAttribute("loading"), "eager");
    assert.equal(fig1Img.getAttribute("decoding"), "async");
    assert.equal(fig1Cap?.textContent, "Obsidian Studio");

    const fig2Img = figures[1].querySelector("img.wiki-img");
    const fig2Cap = figures[1].querySelector("figcaption.wiki-figcaption");
    assert.equal(fig2Img?.getAttribute("src"), "/docs/screenshots/patterns-dark.png");
    assert.equal(fig2Cap?.textContent, "Patterns Graph", "Figure without explicit title must fall back figcaption to alt text");

    const paras = standaloneDom.querySelectorAll("p.wiki-p");
    assert.equal(paras.length, 2, "Standalone image must break surrounding paragraphs instead of being swallowed into <p>");
    assert.equal(paras[0].querySelectorAll("img").length, 0);
    assert.equal(paras[1].querySelectorAll("img").length, 0);

    // 2) docPath relative resolution (nested docs/ markdown -> /docs/... and ../assets/... -> /assets/...)
    const relOut = renderMarkdown(
      "![Patterns](screenshots/patterns-dark.png)\n\n![Logo](../assets/aibo-logo.svg)",
      { docPath: "docs/USE_CASES_AND_RECIPES.md" }
    );
    const relImgs = parseFragment(relOut.html).querySelectorAll("img");
    assert.equal(relImgs.length, 2, "Expected 2 resolved images from docPath test");
    assert.equal(relImgs[0].getAttribute("src"), "/docs/screenshots/patterns-dark.png");
    assert.equal(relImgs[1].getAttribute("src"), "/assets/aibo-logo.svg");

    // Also verify renderWikiView automatically propagates doc.path to renderMarkdown
    await renderWikiView({}, {}, "recipes");
    const liveWikiImg = sb.document.querySelector("#wikiArticleBody figure.wiki-figure img.wiki-img");
    assert.equal(liveWikiImg?.getAttribute("src"), "/docs/screenshots/patterns-dark.png");

    // 3) Inline images with titles inside GFM table cells (no <em> corruption, no double-escaping)
    const tableMd = [
      "| Dark | Light |",
      "| :--- | :--- |",
      '| ![Dark](docs/screenshots/overview-dark.png "Dark *Studio*") | ![Light & Clear](docs/screenshots/overview-light.png "Light & \'Alabaster\'") |',
      "",
      "Compare [Rel Note](docs/notes.md) inline.",
    ].join("\n");
    const tableOut = renderMarkdown(tableMd);
    assert.doesNotMatch(tableOut.html, /<em>Studio<\/em>/, "Asterisks inside image title must NOT become <em> tags");
    assert.doesNotMatch(tableOut.html, /&amp;amp;|&amp;#39;|&amp;quot;/, "Image attributes must not be double-escaped");
    const tableDom = parseFragment(tableOut.html);
    const inlineImgs = tableDom.querySelectorAll("table.wiki-table img.wiki-inline-img");
    assert.equal(inlineImgs.length, 2, "GFM table cells must render <img class=\"wiki-inline-img\">");
    assert.equal(inlineImgs[0].getAttribute("src"), "/docs/screenshots/overview-dark.png");
    assert.equal(inlineImgs[0].getAttribute("title"), "Dark *Studio*");
    assert.equal(inlineImgs[0].getAttribute("loading"), "eager");
    assert.equal(inlineImgs[1].getAttribute("src"), "/docs/screenshots/overview-light.png");
    assert.equal(inlineImgs[1].getAttribute("alt"), "Light & Clear");
    assert.equal(inlineImgs[1].getAttribute("title"), "Light & 'Alabaster'");
    assert.ok(tableDom.querySelector("span.wiki-inline-code"), "Non-catalog relative Markdown links must keep wiki-inline-code fallback");

    // 4) Inline code protection: `![alt](path)` must stay .wiki-inline-code and NOT convert to <img>
    const codeMd = "Syntax example: `![alt](docs/screenshots/overview-dark.png)` in Markdown.";
    const codeOut = renderMarkdown(codeMd);
    assert.doesNotMatch(codeOut.html, /<img\b/i, "Inline code Markdown image example must NOT render <img>");
    const codeDom = parseFragment(codeOut.html);
    const codeEl = codeDom.querySelector(".wiki-inline-code");
    assert.ok(codeEl, "Inline code span must render with .wiki-inline-code");
    assert.equal(codeEl.textContent, "![alt](docs/screenshots/overview-dark.png)");

    // 4b) Regression: backticks inside inline image alt/title must NOT inject <code ...> HTML inside attributes
    const altCodeOut = renderMarkdown('Inline ![Click `here`](docs/screenshots/overview-dark.png "Title `v2`") text.');
    assert.doesNotMatch(altCodeOut.html, /<code\b/i, "Backticks inside inline image alt/title must NOT inject <code> HTML into attributes");
    const altCodeImgs = parseFragment(altCodeOut.html).querySelectorAll("img.wiki-inline-img");
    assert.equal(altCodeImgs.length, 1, "Inline image with backticks in alt/title must render exactly 1 <img>");
    assert.equal(altCodeImgs[0].getAttribute("loading"), "eager", "<img> attributes after alt/title must not be broken by injected quotes");
    assert.ok(altCodeImgs[0].getAttribute("alt")?.includes("here"), "Inline image alt text must remain intact");
    assert.ok(altCodeImgs[0].getAttribute("title")?.includes("v2"), "Inline image title text must remain intact");

    // 5) Security / XSS / path traversal guards (standalone and inline)
    const maliciousMd = [
      "![xss1](javascript:alert(1))",
      "![xss2](data:image/png;base64,AAA)",
      "![xss3](//evil.example/x.png)",
      "![trav1](../../etc/passwd)",
      "![trav2](%2e%2e/%2e%2e/etc/passwd)",
      "Inline ![bad1](javascript:alert(1)) and ![bad2](data:image/png;base64,AAA) and ![bad3](//evil.example/x.png) and ![bad4](../../etc/passwd).",
      '<img src="javascript:alert(1)" onerror="alert(1)">',
    ].join("\n\n");
    const maliciousOut = renderMarkdown(maliciousMd, { docPath: "docs/USE_CASES_AND_RECIPES.md" });
    assert.doesNotMatch(maliciousOut.html, /<img\b/i, "Malicious schemes, protocol-relative URLs, root-escaping traversal, and raw HTML <img> must NEVER emit <img src=...>");
    assert.equal(parseFragment(maliciousOut.html).querySelectorAll("img").length, 0, "Parsed DOM must contain 0 <img> elements for malicious inputs");
    assert.doesNotMatch(maliciousOut.html, /\bsrc\s*=\s*["']?(?:javascript:|data:|\/\/|\.\.)/i, "Unsafe src attributes must never appear");
    assert.match(maliciousOut.html, /&lt;img\b/, "Raw HTML <img> tag in Markdown must remain escaped text");

    // 6) styles/view-telemetry-wiki.css defines .wiki-figure, .wiki-img, .wiki-inline-img, .wiki-figcaption with CSS tokens
    const wikiCss = readAppFile("styles/view-telemetry-wiki.css").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const selector of [".wiki-figure", ".wiki-img", ".wiki-inline-img", ".wiki-figcaption"]) {
      assert.ok(wikiCss.includes(selector), `styles/view-telemetry-wiki.css must define ${selector}`);
    }
    const figureBlock = wikiCss.slice(wikiCss.indexOf(".wiki-figure"), wikiCss.indexOf(".wiki-doc-link"));
    assert.match(figureBlock, /var\(--surface\)/, ".wiki-figure must use var(--surface)");
    assert.match(figureBlock, /var\(--border-strong\)/, ".wiki-figure must use var(--border-strong)");
    assert.match(figureBlock, /var\(--muted\)/, ".wiki-figcaption must use var(--muted)");
    assert.equal(figureBlock.match(/#[0-9a-fA-F]{3,8}\b/g)?.length || 0, 0, "Wiki image styles must have 0 hardcoded hex colors");
    assert.equal(figureBlock.match(/\brgba?\s*\(/gi)?.length || 0, 0, "Wiki image styles must have 0 hardcoded rgb()/rgba() colors");
    for (const m of figureBlock.matchAll(/font-size\s*:\s*([^;]+);/gi)) {
      const val = m[1].trim();
      if (!/\bvar\(/i.test(val)) {
        for (const r of val.matchAll(/([\d.]+)rem\b/gi)) assert.ok(Number(r[1]) >= 0.72, `Wiki figure font-size must be >= 0.72rem, got ${val}`);
        for (const p of val.matchAll(/([\d.]+)px\b/gi)) assert.ok(Number(p[1]) >= 11, `Wiki figure font-size must be >= 11px, got ${val}`);
      }
    }
  });

  // --------------------------------------------------------------------------
  // 22. WCAG 2.1 AA Contrast Gate (Dark & Light Themes)
  // --------------------------------------------------------------------------
  await runTest("22. WCAG 2.1 AA contrast gate across Dark & Light tokens", () => {
    const tokensCss = readAppFile("styles/tokens.css").replace(/\/\*[\s\S]*?\*\//g, "");
    const rawTokens = new Map();
    for (const m of tokensCss.matchAll(/(--[a-zA-Z0-9-]+)\s*:\s*([^;]+);/g)) {
      rawTokens.set(m[1], m[2].trim());
    }

    const parseColor = (expr, theme, depth = 0) => {
      assert.ok(depth < 10, `Circular token reference in ${expr}`);
      const s = expr.trim();
      if (s.startsWith("light-dark(") && s.endsWith(")")) {
        const inner = s.slice(11, -1);
        let parens = 0;
        let splitIdx = -1;
        for (let i = 0; i < inner.length; i += 1) {
          if (inner[i] === "(") parens += 1;
          else if (inner[i] === ")") parens -= 1;
          else if (inner[i] === "," && parens === 0) {
            splitIdx = i;
            break;
          }
        }
        assert.ok(splitIdx > 0, `Could not parse light-dark(): ${s}`);
        const lightPart = inner.slice(0, splitIdx).trim();
        const darkPart = inner.slice(splitIdx + 1).trim();
        return parseColor(theme === "light" ? lightPart : darkPart, theme, depth + 1);
      }
      if (s.startsWith("var(") && s.endsWith(")")) {
        const ref = s.slice(4, -1).split(",")[0].trim();
        assert.ok(rawTokens.has(ref), `Missing CSS token: ${ref}`);
        return parseColor(rawTokens.get(ref), theme, depth + 1);
      }
      const hexM = s.match(/^#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/);
      if (hexM) {
        const h = hexM[1].length === 3
          ? hexM[1].split("").map((c) => c + c).join("")
          : hexM[1];
        return [
          parseInt(h.slice(0, 2), 16),
          parseInt(h.slice(2, 4), 16),
          parseInt(h.slice(4, 6), 16),
          1,
        ];
      }
      const rgbaM = s.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i);
      if (rgbaM) {
        return [
          Number(rgbaM[1]),
          Number(rgbaM[2]),
          Number(rgbaM[3]),
          rgbaM[4] !== undefined ? Number(rgbaM[4]) : 1,
        ];
      }
      const mixM = s.match(/^color-mix\(\s*in\s+\w+\s*,\s*(#[0-9a-fA-F]{3,6})\s+([\d.]+)%\s*,\s*transparent\s*\)$/i);
      if (mixM) {
        const [r, g, b] = parseColor(mixM[1], theme, depth + 1);
        return [r, g, b, Number(mixM[2]) / 100];
      }
      throw new Error(`Unsupported color expression: ${s}`);
    };

    const composite = (fg, bg) => {
      const a = fg[3] ?? 1;
      return [
        fg[0] * a + bg[0] * (1 - a),
        fg[1] * a + bg[1] * (1 - a),
        fg[2] * a + bg[2] * (1 - a),
        1,
      ];
    };
    const lin = (c) => {
      const v = c / 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    const relLum = (rgb) => 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2]);
    const contrastRatio = (c1, c2) => {
      const l1 = relLum(c1);
      const l2 = relLum(c2);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    };

    const resolve = (name, theme) => parseColor(rawTokens.get(name), theme);

    for (const theme of ["dark", "light"]) {
      const bg = resolve("--bg", theme);
      const surface = resolve("--surface", theme);
      const elevated = resolve("--elevated", theme);

      const checkPair = (label, fgColor, bgColor, minRatio = 4.5) => {
        const fgSolid = (fgColor[3] ?? 1) < 1 ? composite(fgColor, bgColor) : fgColor;
        const ratio = contrastRatio(fgSolid, bgColor);
        assert.ok(
          ratio >= minRatio,
          `WCAG AA fail [${theme}] ${label}: ${ratio.toFixed(2)}:1 < ${minRatio}:1`
        );
      };

      // Primary & muted text on bg, surface, elevated
      for (const tok of ["--ink", "--muted", "--chart-text", "--chart-text-muted"]) {
        const c = resolve(tok, theme);
        checkPair(`${tok} on --bg`, c, bg, 4.5);
        checkPair(`${tok} on --surface`, c, surface, 4.5);
        checkPair(`${tok} on --elevated`, c, elevated, 4.5);
      }

      // Accents on surface & elevated, plus soft-fill pills on surface & elevated
      const accentPairs = [
        ["--cyan", "--cyan-soft"],
        ["--emerald", "--emerald-soft"],
        ["--amber", "--amber-soft"],
        ["--crimson", "--crimson-soft"],
        ["--violet", "--violet-soft"],
        ["--ai-accent", "--ai-soft"],
      ];
      for (const [accentTok, softTok] of accentPairs) {
        const fg = resolve(accentTok, theme);
        const soft = resolve(softTok, theme);
        checkPair(`${accentTok} on --surface`, fg, surface, 4.5);
        checkPair(`${accentTok} on --elevated`, fg, elevated, 4.5);
        checkPair(`${accentTok} on ${softTok}@surface`, fg, composite(soft, surface), 4.5);
        checkPair(`${accentTok} on ${softTok}@elevated`, fg, composite(soft, elevated), 4.5);
      }

      // Button ink/background pairs
      checkPair("--cyan-ink on --cyan", resolve("--cyan-ink", theme), resolve("--cyan", theme), 4.5);
      checkPair("--danger-ink on --danger-bg", resolve("--danger-ink", theme), resolve("--danger-bg", theme), 4.5);
      checkPair("--ai-ink on --ai-accent", resolve("--ai-ink", theme), resolve("--ai-accent", theme), 4.5);

      // Cluster ink palette on surface and soft cluster fill
      for (let i = 0; i < 10; i += 1) {
        const ink = resolve(`--cl-${i}-ink`, theme);
        const fill = resolve(`--cl-${i}-fill`, theme);
        checkPair(`--cl-${i}-ink on --surface`, ink, surface, 4.5);
        checkPair(`--cl-${i}-ink on --cl-${i}-fill@surface`, ink, composite(fill, surface), 4.5);
      }

      // WCAG 2.1 Non-Text UI Control Boundary (>= 3.0:1)
      const borderCtrl = resolve("--border-control", theme);
      checkPair("--border-control on --surface", borderCtrl, surface, 3.0);
    }
  });

  // --------------------------------------------------------------------------
  // 23. Modern-Only Zero-Fallback & Zero-Hardcoded-Color Hygiene
  // --------------------------------------------------------------------------
  await runTest("23. Modern-only zero-fallback CSS & zero-hardcoded-color hygiene", () => {
    const stylesDir = path.join(APP_DIR, "styles");
    const cssFiles = fs.readdirSync(stylesDir).filter((f) => f.endsWith(".css")).sort();
    assert.equal(cssFiles.length, 12, `Expected 12 modular CSS files in styles/, got ${cssFiles.length}`);

    const nonTokenFiles = cssFiles.filter((f) => f !== "tokens.css");
    assert.equal(nonTokenFiles.length, 11, "Expected 11 non-token CSS files");

    for (const file of cssFiles) {
      const stripped = readAppFile(path.join("styles", file)).replace(/\/\*[\s\S]*?\*\//g, "");

      if (file !== "tokens.css") {
        const hexHits = stripped.match(/#[0-9a-fA-F]{3,8}\b/g) || [];
        const rgbaHits = stripped.match(/\brgba?\s*\(/gi) || [];
        assert.equal(hexHits.length, 0, `styles/${file} must have 0 hardcoded hex colors, found: ${hexHits.join(", ")}`);
        assert.equal(rgbaHits.length, 0, `styles/${file} must have 0 hardcoded rgb()/rgba() colors, found ${rgbaHits.length}`);
      }

      assert.doesNotMatch(
        stripped,
        /@supports\s+not\s*\(\s*color:\s*light-dark/i,
        `styles/${file} must not contain legacy @supports not (color: light-dark) fallback blocks`
      );
      assert.doesNotMatch(
        stripped,
        /0\.001ms\s*!important/i,
        `styles/${file} must not contain global 0.001ms !important reduced-motion kill-switches`
      );
      assert.doesNotMatch(
        stripped,
        /\btransition\s*:[^;]*allow-discrete/i,
        `styles/${file} must not put allow-discrete inside transition: shorthands (use transition-behavior: allow-discrete)`
      );
    }

    const appJs = readAppFile("app.js");
    assert.doesNotMatch(appJs, /\bdata-closing\b/, "app.js must contain 0 legacy data-closing dialog shims");
  });

  // --------------------------------------------------------------------------
  // 24. Zero Raw OS Emojis Across index.html & All UI JS Modules (incl. circuit_graph.js)
  // --------------------------------------------------------------------------
  await runTest("24. Zero raw OS emojis across index.html and all UI JS modules", () => {
    const emojiRx = /[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/gu;
    const uiFiles = [
      "index.html",
      "app.js",
      "atlas.js",
      "circuit_graph.js",
      "decision_ui.js",
      "demo_tour.js",
      "ecosystem.js",
      "idea_detail.js",
      "knowledge_ui.js",
      "queue_ui.js",
      "resources.js",
      "wiki_ui.js",
    ];
    const violations = [];
    for (const rel of uiFiles) {
      const src = readAppFile(rel);
      const hits = [...src.matchAll(emojiRx)].map((m) => m[0]).filter((ch) => ch !== "⌘");
      if (hits.length > 0) {
        violations.push(`${rel} (${hits.length}: ${[...new Set(hits)].join(" ")})`);
      }
    }
    assert.equal(
      violations.length,
      0,
      `Found raw OS emojis in UI modules (use AiboIcons.svg instead): ${violations.join("; ")}`
    );
  });

  // --------------------------------------------------------------------------
  // 25. Circuit & Constellation Canvas Bounds + Quadrant Non-Overlap
  // --------------------------------------------------------------------------
  await runTest("25. Circuit & Constellation bounds [0..960]x[0..560] & quadrant label dispersion", () => {
    const sb = createSandbox();
    runScripts(sb, ["icons.js", "spline.js", "engine.js", "circuit_graph.js", "decision_ui.js", "knowledge_ui.js"]);
    sb.VentureEngine.configureMeta(meta);

    const ctx = makeSampleDecisionContext(sb, {
      candidates: [
        { id: "opp-c-1", name: "SOC2 Continuous Drift Monitor", track: "SaaS & Workflow", oppStatus: "validating", whatItIs: "Cloud audit", buyer: "CTOs", leverageTags: ["compliance", "cloud"], econ: { sellPrice: 650, landedBom: 30, capex: 500, targetMonthlyUnits: 10 } },
        { id: "opp-c-2", name: "HIPAA Vendor Questionnaire Bot", track: "AI & Automation", oppStatus: "exploring", whatItIs: "Security review", buyer: "CISOs", leverageTags: ["compliance", "ai"], econ: { sellPrice: 500, landedBom: 25, capex: 400, targetMonthlyUnits: 10 } },
        { id: "opp-c-3", name: "IAM Least-Privilege Diff CLI", track: "Developer & Data Tools", oppStatus: "exploring", whatItIs: "IAM audit CLI", buyer: "Infra leads", leverageTags: ["cloud", "ai"], econ: { sellPrice: 400, landedBom: 20, capex: 300, targetMonthlyUnits: 12 } },
        { id: "opp-c-4", name: "Audit Evidence Vault Sync", track: "SaaS & Workflow", oppStatus: "exploring", whatItIs: "Evidence vault", buyer: "Compliance", leverageTags: ["compliance"], econ: { sellPrice: 550, landedBom: 25, capex: 600, targetMonthlyUnits: 10 } },
        // Isolated singleton node with no links and no shared tags
        { id: "opp-solo-1", name: "Isolated Marine Sonar Calibrator", track: "Connected Hardware & IoT", oppStatus: "exploring", whatItIs: "Marine sensor", buyer: "Boatyards", leverageTags: ["marine"], econ: { sellPrice: 1200, landedBom: 350, capex: 3000, targetMonthlyUnits: 4 } },
      ],
      thoughts: [
        { id: "th-c-1", title: "Zero-Egress Audit Spark", status: "promoted", tags: ["compliance", "cloud"], linkedIdeaIds: ["opp-c-1"] },
        { id: "th-c-2", title: "Automated Security Questionnaire Note", status: "incubating", tags: ["compliance", "ai"], linkedIdeaIds: ["opp-c-2"] },
        { id: "th-solo-1", title: "Unlinked Ceramics Kiln Controller", status: "raw", tags: ["ceramics"], linkedIdeaIds: [] },
      ],
      ideaLinks: [
        { id: "lk-c-1", sourceType: "thought", sourceId: "th-c-1", targetType: "idea", targetId: "opp-c-1", relation: "inspired_by", strength: 5 },
        { id: "lk-c-2", sourceType: "idea", sourceId: "opp-c-1", targetType: "idea", targetId: "opp-c-2", relation: "shared_buyer", strength: 4 },
        { id: "lk-c-3", sourceType: "idea", sourceId: "opp-c-2", targetType: "idea", targetId: "opp-c-3", relation: "shared_tech", strength: 3 },
        { id: "lk-c-4", sourceType: "idea", sourceId: "opp-c-1", targetType: "idea", targetId: "opp-c-4", relation: "synergizes_with", strength: 4 },
        { id: "lk-c-5", sourceType: "thought", sourceId: "th-c-2", targetType: "idea", targetId: "opp-c-2", relation: "inspired_by", strength: 5 },
      ],
    });

    sb.VentureKnowledgeUI.renderPatternsView(ctx, {});
    const patEl = sb.document.getElementById("patternsViewHost");
    patEl.querySelector("#kgModeConstellationBtn")?.click();
    const stageEl = patEl.querySelector("#kgCanvasStage");
    assert.ok(stageEl && stageEl.querySelector("#kgCyContainer"), "#kgCanvasStage & #kgCyContainer must render");

    const W = 960;
    const H = 560;
    const nodes = stageEl.querySelectorAll(".kg-semantic-mirror [data-kg-key]");
    assert.ok(nodes.length >= 8, `Expected >= 8 constellation nodes (cluster + isolated), got ${nodes.length}`);

    for (const n of nodes) {
      const x = Number(n.getAttribute("data-kg-x"));
      const y = Number(n.getAttribute("data-kg-y"));
      const key = n.getAttribute("data-kg-key");
      assert.ok(Number.isFinite(x) && Number.isFinite(y), `Node ${key} must have finite coordinates`);
      assert.ok(x >= 40 && x <= W - 40, `Node ${key} x=${x} out of [40..${W - 40}]`);
      assert.ok(y >= 40 && y <= H - 40, `Node ${key} y=${y} out of [40..${H - 40}]`);
    }

    // Quadrants mode pairwise node separation >= 35px after repulsion pass
    patEl.querySelector("#kgModeQuadBtn")?.click();
    const quadNodes = patEl.querySelectorAll(".kg-semantic-mirror [data-kg-key]");
    assert.ok(quadNodes.length >= 8, "Quadrants mode must render all nodes");
    for (let i = 0; i < quadNodes.length; i += 1) {
      for (let j = i + 1; j < quadNodes.length; j += 1) {
        const ax = Number(quadNodes[i].getAttribute("data-kg-x"));
        const ay = Number(quadNodes[i].getAttribute("data-kg-y"));
        const bx = Number(quadNodes[j].getAttribute("data-kg-x"));
        const by = Number(quadNodes[j].getAttribute("data-kg-y"));
        const d = Math.hypot(bx - ax, by - ay);
        assert.ok(d >= 30, `Quadrant nodes ${quadNodes[i].getAttribute("data-kg-key")} and ${quadNodes[j].getAttribute("data-kg-key")} too close (${d.toFixed(1)}px)`);
      }
    }
  });

  // --------------------------------------------------------------------------
  // 26. Guided Demo Tour DOM Target Integrity & Contextual Constraint Ribbon
  // --------------------------------------------------------------------------
  await runTest("26. Guided Demo Tour DOM target integrity & contextual Constraint Ribbon visibility", async () => {
    const doc = new MockDocument(html);
    const demoTourSrc = readAppFile("demo_tour.js");

    // 1) Verify every dialog ID in TOUR_DIALOG_IDS exists in index.html
    const dlgBlock = demoTourSrc.match(/TOUR_DIALOG_IDS\s*=\s*\[([\s\S]*?)\]/);
    assert.ok(dlgBlock, "demo_tour.js must define TOUR_DIALOG_IDS");
    const dlgIds = [...dlgBlock[1].matchAll(/["']([a-zA-Z0-9_-]+)["']/g)].map((m) => m[1]);
    assert.ok(dlgIds.length >= 5, "TOUR_DIALOG_IDS must list tour dialogs");
    for (const id of dlgIds) {
      assert.ok(doc.getElementById(id), `demo_tour.js dialog ID #${id} must exist in index.html`);
    }

    // 2) Verify every #id spotlight target referenced in demo_tour.js exists in index.html (or dynamically rendered by UI modules)
    const knowledgeUiSrc = readAppFile("knowledge_ui.js");
    const spotlightIds = new Set();
    for (const m of demoTourSrc.matchAll(/_spotlight\(\s*["']#([a-zA-Z0-9_-]+)/g)) {
      spotlightIds.add(m[1]);
    }
    assert.ok(spotlightIds.size >= 4, "demo_tour.js must define spotlight #id targets");
    for (const id of spotlightIds) {
      const existsInHtml = Boolean(doc.getElementById(id));
      const existsInDynamicHost = knowledgeUiSrc.includes(`id="${id}"`);
      assert.ok(
        existsInHtml || existsInDynamicHost,
        `demo_tour.js spotlight target #${id} must exist in index.html or dynamically rendered view hosts`
      );
    }

    // 3) Verify contextual Constraint Ribbon hides #constraintBarShell on #/wiki & #/queue, shows on #/overview & #/ideas
    const mockDiskState = {
      schemaVersion: 4,
      profile: { ...(meta.founderConstraints.profileDefaults || {}), hardCap: 15000 },
      selfGraph: {
        id: "default",
        capitalCeiling: 15000,
        runwayMonths: 9,
        weeklyHoursAvailable: 18,
        paybackHorizonDays: 45,
        riskTolerance: "balanced",
        verifiableSkills: [],
        ownedAssets: [],
        socialAgency: [],
        interests: [],
        antiGoals: [],
      },
      candidates: [],
      evidenceLedger: [],
      validationBets: [],
      thoughts: [],
      ideaLinks: [],
      buyers: [],
      experiments: [],
      entities: [],
      resources: [],
      ledger: [],
      ideaNotes: [],
      beliefUpdates: [],
      safeguards: [],
      circuitBreakerQuestions: [],
      coherenceAudit: [],
      outreachScripts: [],
      weeklyRetros: [],
      focusLog: { knowledgeHrs: 0, validationHrs: 0, entries: [] },
    };

    const sb = createSandbox({
      fetchHandler: async (url) => {
        if (url === "/api/health") return { ok: true, status: 200, json: async () => ({ ok: true, mode: "local-disk" }) };
        if (url.startsWith("/api/meta")) return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ ok: true, meta }) };
        if (url.startsWith("/api/capabilities")) return { ok: true, status: 200, json: async () => ({ ok: true, capabilities: {} }) };
        if (url.startsWith("/api/hygiene/report")) return { ok: true, status: 200, json: async () => ({ ok: false, available: false }) };
        if (url.startsWith("/api/state")) return { ok: true, status: 200, headers: { get: () => '"etag-t26"' }, json: async () => ({ ok: true, exists: true, state: mockDiskState }) };
        if (url.startsWith("/api/research/queue")) return { ok: true, status: 200, json: async () => ({ ok: true, jobs: [], summary: {}, autopilotConfig: {}, unreadAlerts: [] }) };
        if (url.startsWith("/api/research/workers")) return { ok: true, status: 200, json: async () => ({ ok: true, workers: [] }) };
        if (url === "/api/docs") return { ok: true, status: 200, json: async () => ({ ok: true, docs: [] }) };
        if (url.startsWith("/api/research-cursor")) return { ok: true, status: 200, json: async () => ({ ok: false }) };
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      },
    });

    runScripts(sb, [
      "icons.js",
      "spline.js",
      "engine.js",
      "seed_data.js",
      "atlas.js",
      "idea_detail.js",
      "resources.js",
      "ecosystem.js",
      "decision_ui.js",
      "knowledge_ui.js",
      "queue_ui.js",
      "wiki_ui.js",
      "demo_tour.js",
      "app.js",
    ]);
    for (let i = 0; i < 40; i += 1) {
      await new Promise((r) => setImmediate(r));
      if (sb.VentureAppHooks) break;
    }

    const shell = sb.document.getElementById("constraintBarShell");
    assert.ok(shell, "#constraintBarShell must exist");

    sb.VentureAppHooks().switchTab("wiki");
    assert.ok(shell.classList.contains("cfb-context-hidden"), "#constraintBarShell must be hidden (.cfb-context-hidden) on #/wiki");

    sb.VentureAppHooks().switchTab("queue");
    assert.ok(shell.classList.contains("cfb-context-hidden"), "#constraintBarShell must be hidden (.cfb-context-hidden) on #/queue");

    sb.VentureAppHooks().switchTab("overview");
    assert.ok(!shell.classList.contains("cfb-context-hidden"), "#constraintBarShell must be visible on #/overview");

    sb.VentureAppHooks().switchTab("ideas");
    assert.ok(!shell.classList.contains("cfb-context-hidden"), "#constraintBarShell must be visible on #/ideas");
  });

  // --------------------------------------------------------------------------
  // 27. Studio Shell UX: Clickable Home Logo, Top-Right Modal X, NBA Categories & Filter Bar
  // --------------------------------------------------------------------------
  await runTest("27. Studio shell UX: clickable Aibo home logo, top-right modal X close, and Next-Best Action categories & filter bar", () => {
    const doc = new MockDocument(html);

    // 1) Clickable Aibo home logo (#brandHomeLink)
    const brandLink = doc.getElementById("brandHomeLink");
    assert.ok(brandLink, "#brandHomeLink must exist in index.html");
    assert.equal(brandLink.tagName, "A", "#brandHomeLink must be an <a> anchor element");
    assert.equal(brandLink.getAttribute("href"), "#/overview", '#brandHomeLink must have href="#/overview"');

    // 2) Universal top-right X close on #helpGlossaryDialog and all .help-dialog-head dialogs
    const helpDlg = doc.getElementById("helpGlossaryDialog");
    assert.ok(helpDlg, "#helpGlossaryDialog must exist in index.html");
    const helpCloseX = helpDlg.querySelector(".help-dialog-head .dialog-close-x[data-close-dialog]");
    assert.ok(helpCloseX, "#helpGlossaryDialog header must contain a .dialog-close-x[data-close-dialog] button");

    const helpHeads = doc.querySelectorAll(".help-dialog-head");
    assert.ok(helpHeads.length >= 6, `Expected >= 6 .help-dialog-head headers, got ${helpHeads.length}`);
    for (const head of helpHeads) {
      const closeBtn = head.querySelector(".dialog-close-x[data-close-dialog]");
      assert.ok(closeBtn, "Every .help-dialog-head must have a .dialog-close-x[data-close-dialog] button");
      assert.ok(
        closeBtn.querySelector("svg.aibo-ico") || closeBtn.textContent.trim() === "×",
        "Top-right modal close button must render an X SVG icon or '×'"
      );
      assert.equal(closeBtn.getAttribute("title"), "Close (Esc)", 'Top-right modal close button must have title="Close (Esc)"');
    }

    const legacyEscBtns = doc.querySelectorAll("button").filter((btn) => /ESC\s*\/\s*CLOSE/i.test(btn.textContent || ""));
    assert.equal(
      legacyEscBtns.length,
      0,
      `Expected 0 legacy 'ESC / CLOSE' buttons remaining, found ${legacyEscBtns.length}`
    );

    // 3) Next-Best Action categories (Research / Reach Out / Decide) & interactive #nbaCategoryFilterBar
    const sb = createSandbox();
    runScripts(sb, ["icons.js", "spline.js", "engine.js", "decision_ui.js"]);
    sb.VentureEngine.configureMeta(meta);

    const ctx = makeSampleDecisionContext(sb, {
      evidenceLedger: [
        {
          id: "ev-nba-desk-1",
          opportunityId: "opp-soc2-drift",
          opportunityIds: ["opp-soc2-drift"],
          claim: "Verify SOC2 Type II auditor API pricing across top 3 compliance platforms.",
          category: "pricing",
          confidence: "Unknown",
          riskWeight: 4,
          evidenceMode: "desk",
        },
        {
          id: "ev-nba-market-1",
          opportunityId: "opp-soc2-drift",
          opportunityIds: ["opp-soc2-drift"],
          claim: "Confirm 5 Seed/Series A CTOs will pay $650/mo for continuous drift alerts.",
          category: "demand",
          confidence: "Assumed",
          riskWeight: 4,
          evidenceMode: "market",
        },
        {
          id: "ev-nba-decide-1",
          opportunityId: "opp-dental-denials",
          opportunityIds: ["opp-dental-denials"],
          claim: "Independent dental billing offices already receive automated appeal drafting free from clearinghouses.",
          category: "competition",
          confidence: "Contradicted",
          riskWeight: 5,
          evidenceMode: "desk",
        },
      ],
    });

    sb.VentureDecisionUI.renderNextBestActionQueue(ctx, {});

    const filterBar = sb.document.getElementById("nbaCategoryFilterBar");
    const listEl = sb.document.getElementById("actionQueueList");
    assert.ok(filterBar, "#nbaCategoryFilterBar must exist");
    assert.ok(listEl, "#actionQueueList must exist");

    // Category pills rendered on cards
    const allCards = listEl.querySelectorAll("li.nba-card");
    assert.equal(allCards.length, 3, `Expected 3 NBA cards initially, got ${allCards.length}`);
    const researchPills = listEl.querySelectorAll(".nba-cat-pill.nba-cat-research");
    const reachOutPills = listEl.querySelectorAll(".nba-cat-pill.nba-cat-reachout");
    const decidePills = listEl.querySelectorAll(".nba-cat-pill.nba-cat-decide");
    assert.equal(researchPills.length, 2, "Expected 2 Research category pills on desk actions");
    assert.equal(reachOutPills.length, 1, "Expected 1 Reach Out category pill on market action");
    assert.equal(decidePills.length, 1, "Expected 1 Decide badge on high-risk contradicted action");
    assert.match(researchPills[0].textContent, /Research/);
    assert.match(reachOutPills[0].textContent, /Reach Out/);
    assert.match(decidePills[0].textContent, /Decide/);

    // Filter bar buttons present
    assert.ok(filterBar.querySelector('[data-nba-cat="all"]'), "Filter bar must render All button");
    assert.ok(filterBar.querySelector('[data-nba-cat="research"]'), "Filter bar must render Research button");
    assert.ok(filterBar.querySelector('[data-nba-cat="reach_out"]'), "Filter bar must render Reach Out button");
    assert.ok(filterBar.querySelector('[data-nba-cat="decide"]'), "Filter bar must render Decide button");

    // Click Research -> only 2 desk items shown
    filterBar.querySelector('[data-nba-cat="research"]').click();
    const researchCards = listEl.querySelectorAll("li.nba-card");
    assert.equal(researchCards.length, 2, `Expected 2 cards after clicking Research, got ${researchCards.length}`);
    assert.equal(listEl.querySelectorAll(".nba-cat-pill.nba-cat-reachout").length, 0, "Research filter must hide Reach Out cards");

    // Click Reach Out -> only 1 market item shown
    filterBar.querySelector('[data-nba-cat="reach_out"]').click();
    const reachOutCards = listEl.querySelectorAll("li.nba-card");
    assert.equal(reachOutCards.length, 1, `Expected 1 card after clicking Reach Out, got ${reachOutCards.length}`);
    assert.equal(listEl.querySelectorAll(".nba-cat-pill.nba-cat-research").length, 0, "Reach Out filter must hide Research cards");
    assert.equal(listEl.querySelectorAll(".nba-cat-pill.nba-cat-reachout").length, 1, "Reach Out filter must show Reach Out card");

    // Click Decide -> only 1 high-risk contradicted item shown
    filterBar.querySelector('[data-nba-cat="decide"]').click();
    const decideCards = listEl.querySelectorAll("li.nba-card");
    assert.equal(decideCards.length, 1, `Expected 1 card after clicking Decide, got ${decideCards.length}`);
    assert.equal(listEl.querySelectorAll(".nba-cat-pill.nba-cat-decide").length, 1, "Decide filter must show high-risk contradicted card");

    // Click All -> restores all 3 items
    filterBar.querySelector('[data-nba-cat="all"]').click();
    const restoredCards = listEl.querySelectorAll("li.nba-card");
    assert.equal(restoredCards.length, 3, `Expected all 3 cards restored after clicking All, got ${restoredCards.length}`);
  });

  // --------------------------------------------------------------------------
  // 28. Typography Floor (>= 11px / 0.72rem) & Inline-Style Hygiene
  // --------------------------------------------------------------------------
  await runTest("28. Typography floor (--text-2xs >= 11px) & zero sub-0.72rem CSS / inline JS font-size", () => {
    const tokensCss = readAppFile("styles/tokens.css").replace(/\/\*[\s\S]*?\*\//g, "");
    const text2xsMatch = tokensCss.match(/--text-2xs\s*:\s*([^;]+);/);
    assert.ok(text2xsMatch, "styles/tokens.css must define --text-2xs");
    const text2xsVal = text2xsMatch[1].trim();
    const remFloor = Number(text2xsVal.match(/([\d.]+)rem/)?.[1] || 0);
    const pxFloor = Number(text2xsVal.match(/([\d.]+)px/)?.[1] || 0);
    assert.ok(
      remFloor >= 0.72 && (pxFloor === 0 || pxFloor >= 11),
      `--text-2xs must enforce >= 11px / >= 0.72rem floor, got: ${text2xsVal}`
    );

    const stylesDir = path.join(APP_DIR, "styles");
    const cssFiles = fs.readdirSync(stylesDir).filter((f) => f.endsWith(".css")).sort();
    const cssViolations = [];
    for (const file of cssFiles) {
      const stripped = readAppFile(path.join("styles", file)).replace(/\/\*[\s\S]*?\*\//g, "");
      for (const m of stripped.matchAll(/font-size\s*:\s*([^;]+);/gi)) {
        const val = m[1].trim();
        if (/\b(?:clamp|max|min|var)\s*\(/i.test(val)) continue;
        for (const r of val.matchAll(/([\d.]+)rem\b/gi)) {
          if (Number(r[1]) < 0.72) cssViolations.push(`styles/${file}: ${val}`);
        }
        for (const p of val.matchAll(/([\d.]+)px\b/gi)) {
          if (Number(p[1]) < 11) cssViolations.push(`styles/${file}: ${val}`);
        }
      }
    }
    assert.equal(cssViolations.length, 0, `Found sub-0.72rem / sub-11px CSS font-size declarations: ${cssViolations.join("; ")}`);

    const jsModules = [
      "circuit_graph.js",
      "decision_ui.js",
      "atlas.js",
      "idea_detail.js",
      "knowledge_ui.js",
      "ecosystem.js",
      "resources.js",
      "queue_ui.js",
      "wiki_ui.js",
      "demo_tour.js",
      "app.js",
    ];
    const jsViolations = [];
    for (const rel of jsModules) {
      const src = readAppFile(rel);
      for (const m of src.matchAll(/style\s*=\s*(?:"([^"]*)"|'([^']*)'|`([^`]*)`)/gi)) {
        const styleAttr = m[1] ?? m[2] ?? m[3] ?? "";
        if (!/font-size\s*:/i.test(styleAttr)) continue;
        const fsMatch = styleAttr.match(/font-size\s*:\s*([^;]+)/i);
        const fsVal = (fsMatch?.[1] || "").trim();
        if (/^var\(--text-/i.test(fsVal)) continue;
        const remM = fsVal.match(/([\d.]+)rem\b/i);
        const pxM = fsVal.match(/([\d.]+)px\b/i);
        if ((remM && Number(remM[1]) < 0.72) || (pxM && Number(pxM[1]) < 11) || (!remM && !pxM)) {
          jsViolations.push(`${rel}: style="...font-size:${fsVal}..."`);
        }
      }
    }
    assert.equal(jsViolations.length, 0, `Found sub-11px inline style font-size in JS modules: ${jsViolations.join("; ")}`);
  });

  // --------------------------------------------------------------------------
  // 29. Shell, Responsive & Non-Overlapping Patterns Bar Contracts
  // --------------------------------------------------------------------------
  await runTest("29. Shell @media 1280px #syncPill clamp, #taskMatrixTable responsive hide & .kg-bar-top above #kgCanvasStage", () => {
    const shellCss = readAppFile("styles/shell.css").replace(/\/\*[\s\S]*?\*\//g, "");
    assert.match(
      shellCss,
      /@media\s*\(max-width:\s*1280px\)\s*\{[\s\S]*?#syncPill\s*\{[^}]*max-width:\s*\d+px;[^}]*overflow:\s*hidden;/s,
      "styles/shell.css must clamp #syncPill max-width inside @media (max-width: 1280px)"
    );

    const componentsCss = readAppFile("styles/components.css").replace(/\/\*[\s\S]*?\*\//g, "");
    assert.match(componentsCss, /\.filter-btn\s*\{[^}]*gap:\s*[\d.]+px;/s, "styles/components.css .filter-btn must define gap");
    assert.match(componentsCss, /\.filter-count-pill\s*\{/s, "styles/components.css must define .filter-count-pill");

    const tasksCss = readAppFile("styles/view-tasks-eco.css").replace(/\/\*[\s\S]*?\*\//g, "");
    assert.match(tasksCss, /#taskMatrixTable\s*\{[^}]*min-width:\s*0;/s, "#taskMatrixTable must set min-width: 0");
    assert.match(
      tasksCss,
      /@container\s*\(width\s*<\s*760px\)\s*\{[\s\S]*?#taskMatrixTable\s+th:nth-child\(6\)[\s\S]*?#taskMatrixTable\s+td:nth-child\(6\)\s*\{\s*display:\s*none;\s*\}/s,
      "#taskMatrixTable must hide col 6 (UPDATED) inside @container (width < 760px)"
    );

    const knowledgeCss = readAppFile("styles/view-knowledge.css").replace(/\/\*[\s\S]*?\*\//g, "");
    assert.doesNotMatch(knowledgeCss, /\.kg-hud-top\b/, "styles/view-knowledge.css must migrate .kg-hud-top to .kg-bar-top");
    assert.match(knowledgeCss, /\.kg-bar-top\s*\{/s, "styles/view-knowledge.css must define .kg-bar-top");

    const sb = createSandbox();
    runScripts(sb, ["spline.js", "engine.js", "circuit_graph.js", "decision_ui.js", "knowledge_ui.js"]);
    sb.VentureEngine.configureMeta(meta);
    const ctx = makeSampleDecisionContext(sb, {
      thoughts: [{ id: "th-kg-1", title: "Compliance spark", status: "incubating", tags: ["soc2"], linkedIdeaIds: ["opp-soc2-drift"] }],
      ideaLinks: [{ id: "lk-kg-1", sourceType: "thought", sourceId: "th-kg-1", targetType: "idea", targetId: "opp-soc2-drift", relation: "inspired_by", strength: 4 }],
    });
    sb.VentureKnowledgeUI.renderPatternsView(ctx, {});

    const patEl = sb.document.getElementById("patternsViewHost");
    const barTop = patEl.querySelector(".kg-bar-top");
    const stageEl = patEl.querySelector("#kgCanvasStage");
    const cyEl = patEl.querySelector("#kgCyContainer");
    assert.ok(barTop, "#patternsViewHost must render .kg-bar-top");
    assert.equal(patEl.querySelectorAll(".kg-hud-top").length, 0, "#patternsViewHost must NOT render legacy .kg-hud-top");
    assert.ok(stageEl && cyEl, "#patternsViewHost must render #kgCanvasStage and #kgCyContainer");
    assert.ok(
      patEl.innerHTML.indexOf("kg-bar-top") < patEl.innerHTML.indexOf("kgCanvasStage"),
      ".kg-bar-top must precede #kgCanvasStage in DOM order"
    );
    for (const id of [
      "kgModeCircuitBtn",
      "kgModeConstellationBtn",
      "kgModeQuadBtn",
      "kgModeFocusBtn",
      "kgColorBySelect",
      "kgSizeBySelect",
      "kgMinStrengthSelect",
      "kgToggleThemesBtn",
      "kgToggleKilledBtn",
      "kgInspectorBar",
      "kgAutoLayoutResetBtn",
    ]) {
      assert.ok(patEl.querySelector(`#${id}`), `#${id} must remain mounted in #patternsViewHost DOM`);
    }
  });

  // --------------------------------------------------------------------------
  // 30. Progressive Disclosure Drawers & State Persistence Across Re-Renders
  // --------------------------------------------------------------------------
  await runTest("30. Progressive disclosure drawers, ::details-content CSS, state persistence & Ecosystem/Atlas/Overview filters", async () => {
    // 1) CSS ::details-content transitions & static HTML drawers
    const motionCss = readAppFile("styles/overlays-motion.css").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const cls of [
      "dossier-drawer",
      "telemetry-drawer",
      "limits-leverage-drawer",
      "graveyard-details",
      "atlas-insp-more",
      "thought-composer-more",
    ]) {
      assert.match(
        motionCss,
        new RegExp(`\\.${cls}::details-content`),
        `styles/overlays-motion.css must include .${cls}::details-content transition`
      );
    }

    const staticDoc = new MockDocument(html);
    for (const id of ["telemetryCalibrationDrawer", "telemetryControlsDrawer", "telemetryAuditDrawer"]) {
      const det = staticDoc.getElementById(id);
      assert.ok(det && det.tagName === "DETAILS" && det.classList.contains("telemetry-drawer"), `#${id} must be <details class="telemetry-drawer"> in index.html`);
    }
    const sgDlg = staticDoc.getElementById("selfGraphDialog");
    assert.ok(sgDlg?.querySelector("details.limits-leverage-drawer"), "#selfGraphDialog must contain <details class=\"limits-leverage-drawer\">");
    const ecoFilter = staticDoc.getElementById("ecoOutreachFilter");
    assert.ok(ecoFilter && ecoFilter.tagName === "SELECT", "index.html must contain <select id=\"ecoOutreachFilter\">");

    // 2) Idea Detail: <details class="dossier-drawer"> open state persists across re-renders
    const sb = createSandbox();
    runScripts(sb, ["spline.js", "engine.js", "decision_ui.js", "idea_detail.js", "atlas.js", "knowledge_ui.js", "ecosystem.js"]);
    sb.VentureEngine.configureMeta(meta);
    const ctx = makeSampleDecisionContext(sb, {
      thoughts: [
        { id: "th-prom-1", title: "SOC2 Drift Monitor", status: "promoted", kind: "spark", energyScore: 5, tags: ["soc2"], promotedIdeaId: "opp-soc2-drift", linkedIdeaIds: ["opp-soc2-drift"] },
      ],
      candidates: [
        ...makeSampleDecisionContext(sb).state.candidates,
        {
          id: "opp-killed-grv",
          name: "Killed Legacy Hardware",
          track: "Connected Hardware & IoT",
          oppStatus: "killed",
          reviewStatus: "dismissed",
          killReason: "Heavy CapEx failure",
          whatItIs: "Old bench rig",
          buyer: "Labs",
          econ: { sellPrice: 1200, landedBom: 400, capex: 50000, targetMonthlyUnits: 3 },
        },
      ],
      entities: [
        { id: "ent-buyer-ns", name: "Acme SaaS CTO", role: "Buyer", status: "Not Sent", priceScore: 70, reliabilityScore: 70, responsivenessScore: 70, moqFlexScore: 70, proximitySafetyScore: 70, linkedIdeaIds: ["opp-soc2-drift"] },
        { id: "ent-buyer-ver", name: "Beta Pilot CTO", role: "Buyer", status: "Pilot / LOI", priceScore: 90, reliabilityScore: 90, responsivenessScore: 90, moqFlexScore: 90, proximitySafetyScore: 90, linkedIdeaIds: ["opp-soc2-drift"] },
      ],
    });

    sb.VentureIdeaDetail.renderIdeaDetail(ctx, "opp-soc2-drift");
    const detHost = sb.document.getElementById("ideaDetailRoot");
    const costDrawer = detHost.querySelector('details.dossier-drawer[data-dossier-drawer="opp-soc2-drift:cost"]');
    assert.ok(costDrawer, "renderIdeaDetail must render Cost Breakdown dossier-drawer");
    assert.equal(costDrawer.open, false, "Cost Breakdown drawer defaults closed");
    costDrawer.open = true;
    costDrawer.dispatchEvent(new MockEvent("toggle", { bubbles: false, target: costDrawer }));
    sb.VentureIdeaDetail.renderIdeaDetail(ctx, "opp-soc2-drift");
    const costDrawerAfter = detHost.querySelector('details.dossier-drawer[data-dossier-drawer="opp-soc2-drift:cost"]');
    assert.equal(costDrawerAfter.open, true, "dossier-drawer open state must persist across re-renders");

    // 3) Atlas Inspector: <details class="atlas-insp-more"> persists across re-renders
    sb.VentureAtlas.renderAtlas(ctx);
    const inspMore = sb.document.getElementById("atlasInspMoreDetails");
    assert.ok(inspMore && inspMore.classList.contains("atlas-insp-more"), "Atlas Inspector must render <details class=\"atlas-insp-more\">");
    assert.equal(inspMore.open, false, "atlas-insp-more defaults closed");
    inspMore.open = true;
    inspMore.dispatchEvent(new MockEvent("toggle", { bubbles: false, target: inspMore }));
    sb.VentureAtlas.renderAtlas(ctx);
    assert.equal(sb.document.getElementById("atlasInspMoreDetails")?.open, true, "atlas-insp-more open state must persist across re-renders");

    // 4) Thoughts: single .thought-promoted-pill + persisted <details class="thought-composer-more">
    sb.VentureKnowledgeUI.renderThoughtsView(ctx, {});
    const thHost = sb.document.getElementById("thoughtsViewHost");
    const promCard = thHost.querySelector(".thought-card");
    assert.ok(promCard, "Promoted thought card must render");
    assert.equal(promCard.querySelectorAll(".thought-promoted-pill").length, 1, "Promoted thought must render exactly 1 .thought-promoted-pill");
    const cardTopTags = promCard.querySelector(".thought-card-top")?.textContent || "";
    assert.doesNotMatch(cardTopTags, /\bPromoted\b/i, "Promoted thought top bar must not render duplicate PROMOTED pill");

    const compMore = sb.document.getElementById("thoughtComposerMore");
    assert.ok(compMore && compMore.classList.contains("thought-composer-more"), "Thoughts view must render <details class=\"thought-composer-more\">");
    compMore.open = true;
    compMore.dispatchEvent(new MockEvent("toggle", { bubbles: false, target: compMore }));
    sb.VentureKnowledgeUI.renderThoughtsView(ctx, {});
    assert.equal(sb.document.getElementById("thoughtComposerMore")?.open, true, "thought-composer-more open state must persist across re-renders");

    // 5) Graveyard: <details class="graveyard-details"> persists across re-renders
    sb.VentureDecisionUI.renderGraveyardView(ctx, {});
    const grvDet = sb.document.querySelector('details.graveyard-details[data-grv-details="opp-killed-grv"]');
    assert.ok(grvDet, "renderGraveyardView must render <details class=\"graveyard-details\">");
    grvDet.open = true;
    grvDet.dispatchEvent(new MockEvent("toggle", { bubbles: false, target: grvDet }));
    sb.VentureDecisionUI.renderGraveyardView(ctx, {});
    assert.equal(
      sb.document.querySelector('details.graveyard-details[data-grv-details="opp-killed-grv"]')?.open,
      true,
      "graveyard-details open state must persist across re-renders"
    );

    // 6) Overview: #ovRangeToggleBtn toggles .ov-range-mini visibility
    sb.VentureDecisionUI.renderOverviewParallelAxes(ctx, {});
    assert.ok(sb.document.getElementById("ovRangeMiniRow")?.classList.contains("hidden"), ".ov-range-mini must default hidden");
    sb.document.getElementById("ovRangeToggleBtn")?.click();
    assert.ok(!sb.document.getElementById("ovRangeMiniRow")?.classList.contains("hidden"), "Clicking #ovRangeToggleBtn must reveal .ov-range-mini");
    sb.document.getElementById("ovRangeToggleBtn")?.click();
    assert.ok(sb.document.getElementById("ovRangeMiniRow")?.classList.contains("hidden"), "Clicking #ovRangeToggleBtn again must hide .ov-range-mini");

    // 7) Ecosystem: <select id="ecoOutreachFilter"> filters rows via change
    sb.VentureEcosystem.renderEcosystem(ctx);
    const ecoSel = sb.document.getElementById("ecoOutreachFilter");
    const ecoBody = sb.document.getElementById("ecosystemTableBody");
    assert.equal(ecoBody.querySelectorAll("tr").length, 2, "Ecosystem initially shows 2 buyer rows");
    ecoSel.value = "verified";
    ecoSel.dispatchEvent(new MockEvent("change", { bubbles: true, target: ecoSel }));
    assert.equal(ecoBody.querySelectorAll("tr").length, 1, "Filtering ecoOutreachFilter=verified must show 1 row");
    assert.match(ecoBody.textContent, /Beta Pilot CTO/);
    ecoSel.value = "not_sent";
    ecoSel.dispatchEvent(new MockEvent("change", { bubbles: true, target: ecoSel }));
    assert.equal(ecoBody.querySelectorAll("tr").length, 1, "Filtering ecoOutreachFilter=not_sent must show 1 row");
    assert.match(ecoBody.textContent, /Acme SaaS CTO/);

    // 8) Full app.js delegation across #candFilterPills + #atlasFilterDrawer updates #atlasActiveFilterBadge
    const mockState = {
      schemaVersion: 4,
      profile: { ...(meta.founderConstraints.profileDefaults || {}), hardCap: 25000 },
      selfGraph: ctx.state.selfGraph,
      candidates: [
        {
          id: "opp-auto-1",
          name: "Hybrid Sensor Node",
          track: "Connected Hardware & IoT",
          oppStatus: "exploring",
          reviewStatus: "inbox",
          timeToCash: "25 days",
          paybackDays: 25,
          requiredWeeklyHours: 10,
          whatItIs: "Hybrid software appliance.",
          buyer: "Plants",
          flags: { isHybridSoftwareAppliance: true },
          scores: { bleedingBudget: 16, speedToCash: 12, channelReach: 11, unitEcon: 8, blackBoxPurity: 8, gate0SpeedCost: 8, ipPilotFit: 4, softwareAiMoat: 8, volumeSafety: 4 },
          econ: { sellPrice: 600, landedBom: 50, capex: 800, targetMonthlyUnits: 10 },
          killCriteria: [],
        },
        {
          id: "opp-plain-2",
          name: "Plain Compliance SaaS",
          track: "SaaS & Workflow",
          oppStatus: "exploring",
          reviewStatus: "inbox",
          timeToCash: "20 days",
          paybackDays: 20,
          requiredWeeklyHours: 10,
          whatItIs: "SaaS workflow.",
          buyer: "CTOs",
          scores: { bleedingBudget: 17, speedToCash: 13, channelReach: 12, unitEcon: 9, blackBoxPurity: 9, gate0SpeedCost: 9, ipPilotFit: 4, softwareAiMoat: 9, volumeSafety: 4 },
          econ: { sellPrice: 650, landedBom: 30, capex: 500, targetMonthlyUnits: 12 },
          killCriteria: [],
        },
      ],
      evidenceLedger: [],
      validationBets: [],
      thoughts: [],
      ideaLinks: [],
      buyers: [],
      experiments: [],
      entities: [],
      resources: [],
      ledger: [],
      ideaNotes: [],
      beliefUpdates: [],
      safeguards: [],
      circuitBreakerQuestions: [],
      coherenceAudit: [],
      outreachScripts: [],
      weeklyRetros: [],
      focusLog: { knowledgeHrs: 0, validationHrs: 0, entries: [] },
    };
    const sbApp = createSandbox({
      fetchHandler: async (url) => {
        if (url === "/api/health") return { ok: true, status: 200, json: async () => ({ ok: true, mode: "local-disk" }) };
        if (url.startsWith("/api/meta")) return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ ok: true, meta }) };
        if (url.startsWith("/api/capabilities")) return { ok: true, status: 200, json: async () => ({ ok: true, capabilities: {} }) };
        if (url.startsWith("/api/hygiene/report")) return { ok: true, status: 200, json: async () => ({ ok: false, available: false }) };
        if (url.startsWith("/api/state")) return { ok: true, status: 200, headers: { get: () => '"etag-t30"' }, json: async () => ({ ok: true, exists: true, state: mockState }) };
        if (url.startsWith("/api/research-cursor")) return { ok: true, status: 200, json: async () => ({ ok: false }) };
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      },
    });
    runScripts(sbApp, ["spline.js", "engine.js", "seed_data.js", "atlas.js", "idea_detail.js", "resources.js", "ecosystem.js", "decision_ui.js", "knowledge_ui.js", "queue_ui.js", "wiki_ui.js", "demo_tour.js", "app.js"]);
    for (let i = 0; i < 40; i += 1) {
      await new Promise((r) => setImmediate(r));
      if (sbApp.document.getElementById("cfbCapRange")) break;
    }
    sbApp.VentureAppHooks().switchTab("ideas");
    const autoBtn = sbApp.document.querySelector('#atlasFilterDrawer [data-filter="automation"]');
    assert.ok(autoBtn, "#atlasFilterDrawer must hold [data-filter='automation']");
    autoBtn.click();
    assert.equal(sbApp.document.getElementById("atlasActiveFilterBadge")?.textContent, "(1)", "#atlasActiveFilterBadge must show (1) when drawer track filter is active");
    assert.ok(autoBtn.classList.contains("active"), "Drawer track filter must get .active on click");
    assert.match(sbApp.document.getElementById("atlasInspector")?.textContent || "", /Hybrid Sensor Node/);
    assert.doesNotMatch(sbApp.document.getElementById("atlasInspector")?.textContent || "", /Plain Compliance SaaS/);

    sbApp.document.querySelector('#candFilterPills [data-filter="all"]')?.click();
    assert.equal(sbApp.document.getElementById("atlasActiveFilterBadge")?.textContent, "", "#atlasActiveFilterBadge must clear when returning to All");
  });

  // --------------------------------------------------------------------------
  // 31. Humanized Copy (Zero Raw SNAKE_CASE Leaks) & Core UX Flows
  // --------------------------------------------------------------------------
  await runTest("31. Humanized copy (zero raw SNAKE_CASE leaks on key surfaces) & preserved core UX flows", async () => {
    const doc = new MockDocument(html);

    // 1) Zero raw SNAKE_CASE / legacy prefix leaks in index.html & resources.js & idea_detail.js
    const sortOptionsText = doc.getElementById("candSortSelect")?.textContent || "";
    assert.doesNotMatch(sortOptionsText, /FIT_TIER|CONSERVATIVE_SURPLUS|CAPITAL_SAFETY|RAW_FEASIBILITY|TIME_TO_CASH|EVIDENCE_TIER/);
    assert.match(sortOptionsText, /Best Decision Fit/);

    for (const rel of ["index.html", "resources.js", "idea_detail.js", "app.js", "decision_ui.js", "atlas.js", "knowledge_ui.js"]) {
      const src = readAppFile(rel);
      assert.doesNotMatch(src, /MOM_TEST_EVIDENCE_GATE/, `${rel} must not contain raw MOM_TEST_EVIDENCE_GATE`);
      assert.doesNotMatch(src, /SYS\.03R\s*\/\//, `${rel} must not contain raw SYS.03R //`);
      assert.doesNotMatch(src, /00\s*\/\/\s*EXECUTIVE BRIEF/, `${rel} must not contain raw 00 // EXECUTIVE BRIEF`);
    }

    // 2) Break-Even Simulator #simAsymBadge & #simOutputGrid show "Living Floor" (never raw LIVING_FLOOR)
    //    and WIP banner / humanizeLabel maps WIP_CAP_LOCKED -> "Shortlist Full"
    const sb = createSandbox({
      fetchHandler: async (url) => {
        if (url === "/api/health") return { ok: true, status: 200, json: async () => ({ ok: true, mode: "local-disk" }) };
        if (url.startsWith("/api/meta")) return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ ok: true, meta }) };
        if (url.startsWith("/api/capabilities")) return { ok: true, status: 200, json: async () => ({ ok: true, capabilities: {} }) };
        if (url.startsWith("/api/hygiene/report")) return { ok: true, status: 200, json: async () => ({ ok: false, available: false }) };
        if (url.startsWith("/api/state")) {
          return {
            ok: true,
            status: 200,
            headers: { get: () => '"etag-t31"' },
            json: async () => ({
              ok: true,
              exists: true,
              state: {
                schemaVersion: 4,
                profile: { ...(meta.founderConstraints.profileDefaults || {}), hardCap: 25000, targetIncomeMonthly: 6000 },
                selfGraph: { id: "default", capitalCeiling: 25000, runwayMonths: 9, weeklyHoursAvailable: 20, paybackHorizonDays: 60, riskTolerance: "balanced", verifiableSkills: [], ownedAssets: [], socialAgency: [], interests: [], antiGoals: [] },
                candidates: [],
                evidenceLedger: [],
                validationBets: [],
                thoughts: [],
                ideaLinks: [],
                buyers: [],
                experiments: [],
                entities: [],
                resources: [],
                ledger: [],
                ideaNotes: [],
                beliefUpdates: [],
                safeguards: [],
                circuitBreakerQuestions: [],
                coherenceAudit: [],
                outreachScripts: [],
                weeklyRetros: [],
                focusLog: { knowledgeHrs: 0, validationHrs: 0, entries: [] },
              },
            }),
          };
        }
        if (url.startsWith("/api/research-cursor")) return { ok: true, status: 200, json: async () => ({ ok: false }) };
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      },
    });
    runScripts(sb, ["spline.js", "engine.js", "seed_data.js", "atlas.js", "idea_detail.js", "resources.js", "ecosystem.js", "decision_ui.js", "knowledge_ui.js", "queue_ui.js", "wiki_ui.js", "demo_tour.js", "app.js"]);
    for (let i = 0; i < 40; i += 1) {
      await new Promise((r) => setImmediate(r));
      if (sb.VentureAppHooks) break;
    }

    sb.document.getElementById("simDraw").value = "0";
    sb.document.getElementById("simLifeline").value = "2000";
    sb.document.getElementById("simOverhead").value = "200";
    sb.document.getElementById("simSell").value = "500";
    sb.document.getElementById("simBom").value = "20";
    sb.document.getElementById("simMfg").value = "0";
    sb.document.getElementById("simPkg").value = "0";
    sb.document.getElementById("simScrap").value = "0";
    sb.document.getElementById("simUnits").value = "6";
    sb.document.getElementById("simSell").dispatchEvent(new MockEvent("input", { bubbles: true, target: sb.document.getElementById("simSell") }));

    const asymText = sb.document.getElementById("simAsymBadge")?.textContent || "";
    const outText = sb.document.getElementById("simOutputGrid")?.textContent || "";
    assert.match(asymText, /Living Floor/, `#simAsymBadge must display humanized "Living Floor", got "${asymText}"`);
    assert.doesNotMatch(asymText, /LIVING_FLOOR/, `#simAsymBadge must not leak raw LIVING_FLOOR, got "${asymText}"`);
    assert.match(outText, /Living Floor/, `#simOutputGrid must display humanized "Living Floor", got "${outText}"`);
    assert.doesNotMatch(outText, /LIVING_FLOOR/, `#simOutputGrid must not leak raw LIVING_FLOOR, got "${outText}"`);

    const appJsSrc = readAppFile("app.js");
    assert.match(appJsSrc, /WIP_CAP_LOCKED:\s*"Shortlist Full"/, "app.js must map WIP_CAP_LOCKED to 'Shortlist Full'");
    assert.doesNotMatch(sb.document.body.textContent, /WIP_CAP_LOCKED|MOM_TEST_EVIDENCE_GATE|SYS\.03R\s*\/\/|00\s*\/\/\s*EXECUTIVE BRIEF/);

    // 3) Preserved Core UX Flows: #brandHomeLink, .dialog-close-x, #nbaCategoryFilterBar, Demo/Wiki outside top-level .view-tabs
    assert.equal(doc.getElementById("brandHomeLink")?.getAttribute("href"), "#/overview");
    const navList = doc.getElementById("navList");
    assert.ok(navList, "#navList (.view-tabs) must exist");
    assert.equal(navList.contains(doc.getElementById("headerDemoBtn")), false, "#headerDemoBtn must stay outside top-level #navList");
    assert.equal(navList.contains(doc.getElementById("headerWikiBtn")), false, "#headerWikiBtn must stay outside top-level #navList");
    assert.ok(doc.getElementById("headerMoreMenu")?.contains(doc.getElementById("headerDemoBtn")), "#headerDemoBtn must stay inside #headerMoreMenu");
    assert.ok(doc.getElementById("headerMoreMenu")?.contains(doc.getElementById("headerWikiBtn")), "#headerWikiBtn must stay inside #headerMoreMenu");
    assert.ok(doc.querySelectorAll("dialog .dialog-close-x[data-close-dialog]").length >= 6, "All modal headers must preserve .dialog-close-x[data-close-dialog]");
    assert.ok(doc.getElementById("nbaCategoryFilterBar"), "#nbaCategoryFilterBar must exist");
  });

  await runTest("32. Savant retirement overhaul contracts (P0 queue, SSoT, charts, provenance, safe deletes, CSS hygiene)", async () => {
    const serverPy = readAppFile("server.py");
    const postIdx = serverPy.indexOf("def do_POST(self)");
    assert.ok(postIdx > 0, "server.py must define do_POST");
    const postBody = serverPy.slice(postIdx);
    assert.doesNotMatch(postBody, /db\.list_research_jobs\(/, "do_POST must not contain shadowed GET list_research_jobs handler");
    assert.match(serverPy, /Cache-Control.*no-cache/, "server.py must send Cache-Control: no-cache on static assets");

    const queueJs = readAppFile("queue_ui.js");
    assert.match(queueJs, /!out\.job\s*\|\|\s*!out\.job\.id/, "queue_ui.js must validate out.job.id before success toast");
    assert.match(queueJs, /oppMap\.get\(j\.opportunityId\)/, "queue_ui.js must resolve human opportunity titles");

    const splineSb = createSandbox();
    runScripts(splineSb, ["spline.js"]);
    const boundedPath = splineSb.VentureSpline.monotoneCubicSplineToSvgPath(
      [{ x: 0, y: 10 }, { x: 100, y: 10 }, { x: 200, y: 200 }, { x: 300, y: 10 }],
      { bounds: { minY: 10, maxY: 200 } }
    );
    const nums = boundedPath.match(/-?\d+(\.\d+)?/g).map(Number);
    for (let i = 1; i < nums.length; i += 2) {
      assert.ok(nums[i] >= 10 && nums[i] <= 200, `Bounded spline Y=${nums[i]} must stay within [10, 200]`);
    }

    const atlasJs = readAppFile("atlas.js");
    assert.match(atlasJs, /cleanClusterLabel\(grp\.label\)/, "atlas.js must strip CLUSTER // prefix in legend & hulls");

    const decJs = readAppFile("decision_ui.js");
    assert.doesNotMatch(decJs, /matchBtn\.disabled\s*=\s*isCluster2d/, "Match Chart must stay enabled in 2D Cluster mode");
    assert.match(decJs, /ovRadarXSel/, "2D Cluster mode must provide X/Y/Color axis switcher");
    assert.match(decJs, /const initialLimit = 3;/, "Overview NBA list must default to top 3 cards above the fold");
    assert.doesNotMatch(decJs, /Contradicts \[\$\{_esc\(ctx, conflictingAtom\.id\)\}\]/, "Kill Tree must format provenance chips instead of raw [ev-...]");

    const cgJs = readAppFile("circuit_graph.js");
    assert.match(cgJs, /text-background-color/, "Circuit Canvas must render frosted label backdrops");
    assert.match(cgJs, /themeMember\s*\?\s*themeMember\.label/, "Circuit Canvas must deduplicate compound cluster vs inner theme label");

    const appJs = readAppFile("app.js");
    const ecoJs = readAppFile("ecosystem.js");
    const detJs = readAppFile("idea_detail.js");
    assert.match(appJs, /btn-row-danger/, "app.js must use calm .btn-row-danger on inline row deletes");
    assert.match(ecoJs, /btn-row-danger/, "ecosystem.js must use calm .btn-row-danger on entity delete");
    assert.match(detJs, /btn-row-danger/, "idea_detail.js must use calm .btn-row-danger on unlink/note delete");
    assert.match(appJs, /num-nowrap/, "app.js Telemetry must wrap currency values in .num-nowrap");

    const cssShell = readAppFile("styles/shell.css");
    const cssComp = readAppFile("styles/components.css");
    const cssKnow = readAppFile("styles/view-knowledge.css");
    const cssTasks = readAppFile("styles/view-tasks-eco.css");
    const cssWiki = readAppFile("styles/view-telemetry-wiki.css");
    assert.match(cssShell, /min-width:\s*278px/, ".header-more-dropdown must be widened to 278px");
    assert.match(cssComp, /\.btn-row-danger\.is-armed/, "components.css must style armed .btn-row-danger state");
    assert.match(cssComp, /\.num-nowrap/, "components.css must define .num-nowrap");
    assert.match(cssKnow, /\.kg-lbl-pill/, "view-knowledge.css must define .kg-lbl-pill");
    assert.match(cssTasks, /\.graveyard-grid[\s\S]*align-items:\s*start/, ".graveyard-grid must align items to start");
    assert.match(cssWiki, /\.wiki-layout[\s\S]*margin-inline:\s*auto/, ".wiki-layout must center on wide screens");
  });

  await runTest("33. AGY CLI tweak-and-retry modal, live model picker & Gemma Anti-Goal verification contracts", () => {
    const html = readAppFile("index.html");
    const queueJs = readAppFile("queue_ui.js");
    const decJs = readAppFile("decision_ui.js");
    const serverPy = readAppFile("server.py");
    const workerPy = readAppFile("scripts/research_worker.py");

    assert.match(html, /id="tweakResearchJobDialog"/, "index.html must define #tweakResearchJobDialog");
    assert.match(html, /id="trjModelInput"/, "index.html must define #trjModelInput input");
    assert.match(html, /id="trjEffortSelect"/, "index.html must define #trjEffortSelect select");
    assert.match(html, /id="trjModeSelect"/, "index.html must define #trjModeSelect select");
    assert.match(html, /id="trjTimeoutInput"/, "index.html must define #trjTimeoutInput input");
    assert.match(html, /id="trjCliRunnerSelect"/, "index.html must define #trjCliRunnerSelect select");
    assert.match(html, /id="trjDisableSlashCheck"/, "index.html must define #trjDisableSlashCheck checkbox");

    assert.match(queueJs, /agyModelsDatalist/, "queue_ui.js must render #agyModelsDatalist for live AGY model selection");
    assert.match(queueJs, /data-rq-tweak=/, "queue_ui.js must render Tweak & Retry / Params buttons on jobs");
    assert.match(queueJs, /openTweakJobModal/, "queue_ui.js must expose openTweakJobModal handler");

    assert.match(decJs, /data-kt-audit-ag=/, "decision_ui.js must render Verify w/ Gemma action in Kill Tree");
    assert.match(decJs, /\/api\/gemma\/audit-anti-goals/, "decision_ui.js must call POST /api/gemma/audit-anti-goals");
    assert.match(decJs, /antiGoalAudit/, "decision_ui.js must reconcile Kill Tree advisories with hygieneReport.antiGoalAudit");

    assert.match(serverPy, /\/api\/gemma\/audit-anti-goals/, "server.py must expose POST /api/gemma/audit-anti-goals");
    assert.match(serverPy, /\/params"\)/, "server.py must expose POST /api/research/queue/<id>/params");
    assert.match(workerPy, /def resolve_default_agy_model/, "research_worker.py must auto-resolve AGY model when override is blank");
    assert.match(workerPy, /def parse_cli_error/, "research_worker.py must parse AGY_ERROR JSON and respect retryable:false");
  });

  await runTest("34. New Star-Child & Gemini-Star brand identity, theme-adaptive favicons & zero legacy A-mark", () => {
    const requiredAssets = [
      "favicon.svg",
      "favicon.ico",
      "assets/favicon-32.png",
      "assets/apple-touch-icon.png",
      "assets/aibo-logo.svg",
      "assets/aibo-mark.svg",
      "assets/aibo_logo.svg",
    ];
    for (const rel of requiredAssets) {
      const fp = path.join(APP_DIR, rel);
      assert.ok(fs.existsSync(fp) && fs.statSync(fp).size > 0, `${rel} must exist and be non-empty`);
    }

    const legacyPaths = [/M32 13L15 49/, /M16 7L7\.5 24\.5/, /M26 16\.5L15\.5 39/];
    for (const rel of ["index.html", "favicon.svg", "assets/aibo-logo.svg", "assets/aibo-mark.svg"]) {
      const txt = readAppFile(rel);
      for (const rx of legacyPaths) {
        assert.doesNotMatch(txt, rx, `${rel} must not contain legacy geometric A-mark path ${rx}`);
      }
    }

    const indexHtml = readAppFile("index.html");
    assert.match(indexHtml, /rel="icon"[^>]+href="favicon\.svg/, "index.html must link favicon.svg");
    assert.match(indexHtml, /rel="icon"[^>]+href="assets\/favicon-32\.png"/, "index.html must link assets/favicon-32.png");
    assert.match(indexHtml, /rel="apple-touch-icon"[^>]+href="assets\/apple-touch-icon\.png"/, "index.html must link assets/apple-touch-icon.png");
    assert.match(indexHtml, /id="brandHomeLink"[\s\S]*aibo-brand-svg/, "#brandHomeLink must render .aibo-brand-svg");

    const tokensCss = readAppFile("styles/tokens.css");
    for (const tok of ["--logo-badge-bg", "--logo-arc-edge", "--logo-arc-mid", "--logo-glow-color"]) {
      assert.ok(tokensCss.includes(tok), `styles/tokens.css must define ${tok}`);
    }

    const sb = createSandbox();
    runScripts(sb, ["icons.js"]);
    const m1 = sb.AiboIcons.brandMark(24);
    const m2 = sb.AiboIcons.brandMark(24);
    const id1 = (m1.match(/id="(abm\d+Star)"/) || [])[1];
    const id2 = (m2.match(/id="(abm\d+Star)"/) || [])[1];
    assert.ok(id1 && id2 && id1 !== id2, "AiboIcons.brandMark must generate unique gradient IDs per call");
    assert.match(m1, /var\(--logo-arc-mid\)/, "AiboIcons.brandMark must use theme-adaptive --logo-arc-mid token");
    assert.match(sb.AiboIcons.brandBadge(36), /brand-emblem-badge/, "AiboIcons.brandBadge must wrap mark in .brand-emblem-badge");
  });

  await runTest("35. First-Class Resources Hub, Swap Pools & Patterns Constellation Resource Integration", () => {
    const doc = new MockDocument(html);
    const navList = doc.getElementById("navList");
    assert.ok(navList, "#navList must exist");
    const resNavBtn = navList.querySelector('button[data-tab="resources"]');
    assert.ok(resNavBtn, "Top-level Resources tab must be promoted into #navList");
    assert.ok(doc.getElementById("navResTabCount"), "#navResTabCount must exist");

    for (const dlgId of ["resourceAssetDialog", "equivalenceClassDialog", "stageReuseDialog"]) {
      const dlg = doc.getElementById(dlgId);
      assert.ok(dlg, `#${dlgId} must exist in index.html`);
      assert.equal(dlg.getAttribute("closedby"), "any", `#${dlgId} must declare closedby="any"`);
      assert.ok(dlg.querySelector(".dialog-close-x[data-close-dialog]"), `#${dlgId} must include .dialog-close-x[data-close-dialog]`);
    }

    const sb = createSandbox();
    runScripts(sb, ["icons.js", "spline.js", "engine.js", "circuit_graph.js", "resources.js", "decision_ui.js", "knowledge_ui.js"]);
    sb.VentureEngine.configureMeta(meta);

    const sampleGraph = {
      ok: true,
      units: [
        {
          unitKey: "entity:ent-cnc-1",
          unitType: "entity",
          id: "ent-cnc-1",
          name: "Apex 5-Axis CNC Works",
          roleOrCategory: "Vendor",
          roleGroup: "supply",
          resourceDomain: "operational",
          capabilities: [{ id: "cap-1", direction: "provides", category: "manufacturing", name: "5-Axis CNC Machining" }],
          needs: [],
          equivalenceClasses: [{ id: "eq-cnc", name: "CNC Vendors", domainKind: "provider", memberCount: 2, swappablePeerCount: 1, isSpof: false }],
          associatedIdeas: [{ ideaId: "opp-1", ideaTitle: "Spindle Monitor", stages: [{ assignmentId: "sa-1", stage: "prototype", sequenceStep: 2, equivalenceClassId: "eq-cnc" }, { assignmentId: "sa-2", stage: "build", sequenceStep: 4, equivalenceClassId: "eq-cnc" }], repeatCount: 2 }],
          ideaCount: 1,
          totalStageUsages: 2,
          multiStageIdeaCount: 1,
          reuseTier: "single",
        },
        {
          unitKey: "resource:res-fin-1",
          unitType: "resource",
          id: "res-fin-1",
          name: "Working Capital Line",
          roleOrCategory: "capital_facility",
          roleGroup: "finance",
          resourceDomain: "financial",
          unitCost: 25000,
          isStandalone: true,
          capabilities: [],
          needs: [],
          equivalenceClasses: [],
          associatedIdeas: [{ ideaId: "opp-1", ideaTitle: "Spindle Monitor", stages: [{ assignmentId: "", stage: "finance", sequenceStep: 3 }], repeatCount: 1 }],
          ideaCount: 1,
          totalStageUsages: 1,
          multiStageIdeaCount: 0,
          reuseTier: "single",
        },
      ],
      entities: [{ id: "ent-cnc-1", name: "Apex 5-Axis CNC Works", role: "Vendor" }],
      resources: [{ id: "res-fin-1", name: "Working Capital Line", category: "capital_facility", resourceDomain: "financial", isStandalone: true }],
      equivalenceClasses: [{ id: "eq-cnc", name: "CNC Vendors", domainKind: "provider", members: [{ memberType: "entity", memberId: "ent-cnc-1" }, { memberType: "entity", memberId: "ent-cnc-2" }] }],
      stageAssignments: [],
      correlations: {
        reusableCapabilityMatches: [{ entityId: "ent-cnc-1", entityName: "Apex 5-Axis CNC Works", capabilityId: "cap-1", capabilityName: "5-Axis CNC Machining", targetIdeaId: "opp-2", targetIdeaTitle: "Calibration Rig", reason: "Capability overlap" }],
        buyerNeedMatches: [],
        supplyDemandMatches: [],
        coOccurrencePairs: [],
        multiStageAnchors: [{ unitKey: "entity:ent-cnc-1", unitName: "Apex 5-Axis CNC Works", ideaId: "opp-1", ideaTitle: "Spindle Monitor", repeatCount: 2, stages: ["prototype", "build"] }],
        equivalenceSwapPools: [{ id: "eq-cnc", name: "CNC Vendors", domainKind: "provider", memberCount: 2, isSpof: false, members: [{ memberType: "entity", memberId: "ent-cnc-1", name: "Apex 5-Axis CNC Works" }] }],
      },
      spofAlerts: [],
      clustersByCategory: {
        role_group: [{ key: "rg::supply", label: "Supply & Fulfillment", unitKeys: ["entity:ent-cnc-1"], unitCount: 1, ideaCount: 1, spofCount: 0 }],
        equivalence_class: [{ key: "eq::eq-cnc", label: "CNC Vendors", unitKeys: ["entity:ent-cnc-1"], unitCount: 1, ideaCount: 1, spofCount: 0 }],
        capability_need: [{ key: "cap::manufacturing", label: "Provides: Manufacturing", unitKeys: ["entity:ent-cnc-1"], unitCount: 1, ideaCount: 1, spofCount: 0 }],
        idea_stage: [{ key: "st::prototype", label: "Prototype", unitKeys: ["entity:ent-cnc-1"], unitCount: 1, ideaCount: 1, spofCount: 0 }],
        reuse_tier: [{ key: "rt::single", label: "Single-Idea", unitKeys: ["entity:ent-cnc-1"], unitCount: 1, ideaCount: 1, spofCount: 0 }],
        asset_domain: [{ key: "dom::financial", label: "Financial", unitKeys: ["resource:res-fin-1"], unitCount: 1, ideaCount: 1, spofCount: 0 }],
      },
      summaryKpis: { totalUnits: 2, participantsCount: 1, physicalAssetsCount: 0, financialAssetsCount: 1, digitalAssetsCount: 0, capabilitiesCount: 1, needsCount: 0, swapPoolsCount: 1, spofCount: 0, sharedUnitsCount: 0, benchUnitsCount: 0, multiStageAnchorsCount: 1, reuseMatchesCount: 1 },
    };

    const ctx = makeSampleDecisionContext(sb, {
      candidates: [
        { id: "opp-1", name: "Spindle Monitor", track: "Connected Hardware & IoT", oppStatus: "validating", whatItIs: "CNC monitor", buyer: "Job shops", econ: { sellPrice: 1200, landedBom: 300, capex: 2000, targetMonthlyUnits: 5 } },
        { id: "opp-2", name: "Calibration Rig", track: "Connected Hardware & IoT", oppStatus: "exploring", whatItIs: "Sensor rig", buyer: "Labs", econ: { sellPrice: 1500, landedBom: 400, capex: 2500, targetMonthlyUnits: 4 } },
      ],
      entities: sampleGraph.entities,
      resources: sampleGraph.resources,
      equivalenceClasses: sampleGraph.equivalenceClasses,
      thoughts: [{ id: "th-1", title: "Sensor spark", status: "raw", tags: ["hardware"] }],
      ideaLinks: [],
    });
    ctx.resourceGraph = sampleGraph;

    // 1) Render Unified Resources Hub + Standalone Unit Dossier
    sb.VentureResources.renderResources(ctx, { selectedUnitKey: "entity:ent-cnc-1" });
    const resHost = sb.document.getElementById("resourcesRoot");
    assert.ok(resHost.querySelectorAll("[data-res-hub-tab]").length === 5, "Resources Hub must render all 5 tabs");
    assert.ok(resHost.querySelector("#resDrilldownPanel"), "Standalone Unit Dossier must render when a unit is selected");
    assert.match(resHost.textContent, /5-Axis CNC Machining/, "Dossier must show exhaustive capabilities");
    assert.match(resHost.textContent, /2x stages in same idea/, "Dossier must highlight intra-idea multi-stage repeats");

    // 2) Render Patterns View with default-on first-party Resources in Circuit Canvas + 6-category Clustering Studio
    sb.VentureKnowledgeUI.renderPatternsView(ctx, {});
    const patHost = sb.document.getElementById("patternsViewHost");
    const stageEl = patHost.querySelector("#kgCanvasStage");
    const cyHost = patHost.querySelector("#kgCyContainer");
    assert.ok(stageEl && cyHost, "Patterns Circuit Canvas (#kgCanvasStage / #kgCyContainer) must render");
    assert.equal(stageEl.getAttribute("data-kg-mode"), "circuit");
    assert.ok(stageEl.querySelector('[data-kg-type="entity"]'), "Canvas must render first-party entity node by default");
    assert.ok(stageEl.querySelector('[data-kg-type="resource"]'), "Canvas must render first-party resource node by default");
    assert.ok(patHost.querySelector("#kgToggleResourcesBtn"), "#kgToggleResourcesBtn must exist in Canvas controls");
    const studio = patHost.querySelector("#patResourceClusterStudio");
    assert.ok(studio, "#patResourceClusterStudio must render in Patterns");
    assert.equal(studio.querySelectorAll("[data-pat-res-cat]").length, 6, "Resource Clustering Studio must expose all 6 clustering categories");
  });

  // --------------------------------------------------------------------------
  // 36. Phase 2 Canvas Authoring: Floating Action Pill Bar, #kgNodeDrawer,
  //     #kgWireFlowPopover, Swap Preview & 4-Mode Collapse
  // --------------------------------------------------------------------------
  await runTest("36. Phase 2 Canvas authoring: #kgFloatingActionBar, #kgNodeDrawer, #kgWireFlowPopover & Focus P&L", async () => {
    const sb = createSandbox();
    runScripts(sb, ["icons.js", "spline.js", "engine.js", "circuit_graph.js", "decision_ui.js", "knowledge_ui.js"]);
    sb.VentureEngine.configureMeta(meta);

    const wiredPayloads = [];
    const swapPreviewCalls = [];
    const ctx = makeSampleDecisionContext(sb, {
      entities: [
        { id: "ent-sup-1", name: "Precision CNC Shop", role: "Vendor", leadTimeDays: 5, minUnitPrice: 40, capabilities: [{ id: "c1", name: "CNC Milling" }], needs: [] },
        { id: "ent-sup-2", name: "Backup Mold Co", role: "Vendor", leadTimeDays: 4, minUnitPrice: 25, capabilities: [{ id: "c2", name: "CNC Milling" }], needs: [] },
        { id: "ent-buy-1", name: "SaaS CTO Cohort", role: "Buyer", leadTimeDays: 1, minUnitPrice: 0 },
      ],
      resources: [
        { id: "res-1", name: "Bench Rig", category: "equipment", resourceDomain: "physical", unitCost: 800, isStandalone: true },
      ],
      equivalenceClasses: [
        { id: "eq-cnc", name: "CNC Pool", domainKind: "provider", members: [{ memberType: "entity", memberId: "ent-sup-1" }, { memberType: "entity", memberId: "ent-sup-2" }] },
      ],
      stageAssignments: [
        { id: "sa-1", ideaId: "opp-soc2-drift", stage: "build", assigneeType: "entity", assigneeId: "ent-sup-1", equivalenceClassId: "eq-cnc", sequenceStep: 1 },
        { id: "sa-2", ideaId: "opp-soc2-drift", stage: "distribution", assigneeType: "entity", assigneeId: "ent-buy-1", sequenceStep: 2 },
      ],
      circuitFlows: [
        { id: "cf-1", ideaId: "opp-soc2-drift", fromNodeType: "entity", fromNodeId: "ent-sup-1", toNodeType: "idea", toNodeId: "opp-soc2-drift", flowType: "material", stage: "build", unitValueUsd: 40, latencyDays: 5 },
      ],
      thoughts: [
        { id: "th-1", title: "Sensor spark", status: "raw", kind: "spark", energyScore: 4, tags: ["iot"], linkedResourceKeys: ["entity:ent-sup-1"] },
      ],
      ctxExtras: {
        wireCircuitFlow: async (payload) => { wiredPayloads.push(payload); return { ok: true }; },
        previewCircuitSwap: async (saId, newId, newType, scope) => {
          swapPreviewCalls.push({ saId, newId, newType, scope });
          return {
            ok: true,
            assignmentId: saId,
            cascadeScope: scope,
            newAssignee: { type: newType, id: newId },
            wouldCreateCycle: false,
            before: { verdict: "CLOSED_PROFITABLE" },
            after: { verdict: "CLOSED_PROFITABLE" },
            deltas: { capexDelta: 0, variableCostDelta: -15, leadTimeDelta: -1 },
          };
        },
      },
    });

    sb.VentureKnowledgeUI.renderPatternsView(ctx, {});
    const patEl = sb.document.getElementById("patternsViewHost");
    const pillBar = patEl.querySelector("#kgFloatingActionBar");
    const drawer = patEl.querySelector("#kgNodeDrawer");
    assert.ok(pillBar && drawer, "#kgFloatingActionBar and #kgNodeDrawer must exist");
    assert.equal(pillBar.hidden, true, "Floating Action Pill Bar starts hidden when nothing selected");
    assert.equal(drawer.hidden, true, "Node Drawer starts hidden");

    // 1) Select single entity resource -> 5 contextual pills + Swap Preview in drawer
    patEl.querySelector('.kg-node[data-kg-key="entity:ent-sup-1"]').click();
    assert.equal(pillBar.hidden, false);
    assert.equal(drawer.hidden, false);
    for (const act of ["add-thought", "derive-idea", "investigate", "wire-flow", "swap-equiv"]) {
      assert.ok(pillBar.querySelector(`[data-kg-act="${act}"]`), `Resource selection must show [data-kg-act="${act}"]`);
    }
    assert.ok(drawer.querySelector("#kgDrawerSwapPreviewBtn"), "Resource in swap pool must show #kgDrawerSwapPreviewBtn");
    drawer.querySelector("#kgDrawerSwapPreviewBtn").click();
    await new Promise((r) => setImmediate(r));
    assert.equal(swapPreviewCalls.length, 1, "Clicking #kgDrawerSwapPreviewBtn must trigger previewCircuitSwap");
    assert.ok(drawer.querySelector("#kgDrawerSwapApplyBtn"), "Swap preview result must expose #kgDrawerSwapApplyBtn");

    // 2) Wire Flow -> opens #kgWireFlowPopover with Target Idea <select> (#kgWireIdeaContextSelect)
    pillBar.querySelector('[data-kg-act="wire-flow"]').click();
    const wirePop = patEl.querySelector("#kgWireFlowPopover");
    assert.equal(wirePop.hidden, false, "Clicking Wire Flow -> must open #kgWireFlowPopover");
    const ideaCtxSel = wirePop.querySelector("#kgWireIdeaContextSelect");
    assert.ok(ideaCtxSel && ideaCtxSel.tagName === "SELECT" && ideaCtxSel.options.length >= 1, "#kgWireIdeaContextSelect must be a populated <select>");
    wirePop.querySelector("#kgWireTargetSelect").value = "idea:opp-soc2-drift";
    wirePop.querySelector("#kgWireFlowForm").dispatchEvent(new MockEvent("submit", { bubbles: true, cancelable: true }));
    await new Promise((r) => setImmediate(r));
    assert.equal(wiredPayloads.length, 1, "Submitting #kgWireFlowForm must invoke wireCircuitFlow");
    assert.equal(wiredPayloads[0].fromNodeId, "ent-sup-1");
    assert.equal(wiredPayloads[0].toNodeId, "opp-soc2-drift");

    // 3) Select single Idea -> 5 contextual idea pills
    patEl.querySelector('.kg-node[data-kg-key="idea:opp-soc2-drift"]').click();
    for (const act of ["open-circuit", "use-sub-idea", "derive-idea", "investigate", "add-thought"]) {
      assert.ok(pillBar.querySelector(`[data-kg-act="${act}"]`), `Idea selection must show [data-kg-act="${act}"]`);
    }

    // 4) Select single Thought -> 3 contextual thought pills
    patEl.querySelector('.kg-node[data-kg-key="thought:th-1"]').click();
    for (const act of ["promote-thought", "attach-resource", "investigate"]) {
      assert.ok(pillBar.querySelector(`[data-kg-act="${act}"]`), `Thought selection must show [data-kg-act="${act}"]`);
    }
    assert.ok(drawer.querySelector("#kgDrawerAttachResourceSelect"), "Thought drawer must render #kgDrawerAttachResourceSelect");

    // 5) Shift+Click 2+ nodes -> multi-select pills
    patEl.querySelector('.kg-node[data-kg-key="entity:ent-sup-1"]').dispatchEvent(new MockEvent("click", { bubbles: true, shiftKey: true }));
    for (const act of ["derive-from-selection", "group-swap-pool", "investigate-subgraph"]) {
      assert.ok(pillBar.querySelector(`[data-kg-act="${act}"]`), `Multi-select must show [data-kg-act="${act}"]`);
    }

    // 6) Compound collapse toggle in Constellation mode
    patEl.querySelector("#kgModeConstellationBtn").click();
    const compBtn = patEl.querySelector(".kg-compound-box");
    assert.ok(compBtn, "Constellation mode must render .kg-compound-box");
    assert.equal(compBtn.getAttribute("data-kg-collapsed"), "false");
    compBtn.click();
    assert.equal(patEl.querySelector(".kg-compound-box")?.getAttribute("data-kg-collapsed"), "true", "Clicking .kg-compound-box must toggle collapsed=true");
  });

  // --------------------------------------------------------------------------
  // 37. Phase 2 Idea Detail Circuit Panel, 9 Canonical Stages (#srStage) & Thought Resource Tagging
  // --------------------------------------------------------------------------
  await runTest("37. Phase 2 Idea Detail #detCircuitEconPanel, #srStage 9 stages & #thoughtComposerMore resource tags", async () => {
    const doc = new MockDocument(html);
    const srStage = doc.getElementById("srStage");
    assert.ok(srStage && srStage.tagName === "SELECT", "index.html must contain #srStage");
    const stageValues = srStage.options.map((o) => o.value);
    assert.deepEqual(
      stageValues,
      ["discovery", "sourcing", "prototype", "build", "pilot", "fulfillment", "distribution", "finance", "support"],
      "#srStage must list all 9 canonical stages in order"
    );

    const sb = createSandbox();
    runScripts(sb, ["icons.js", "spline.js", "engine.js", "idea_detail.js", "knowledge_ui.js"]);
    sb.VentureEngine.configureMeta(meta);

    let syncedIdeaId = "";
    const ctx = makeSampleDecisionContext(sb, {
      entities: [{ id: "ent-sup-1", name: "CNC Shop", role: "Vendor", leadTimeDays: 4 }],
      resources: [{ id: "res-1", name: "Test Rig", category: "equipment", resourceDomain: "physical", unitCost: 400 }],
      stageAssignments: [{ id: "sa-1", ideaId: "opp-soc2-drift", stage: "build", assigneeType: "entity", assigneeId: "ent-sup-1", sequenceStep: 1 }],
      ctxExtras: {
        syncCircuitEcon: async (iid) => { syncedIdeaId = iid; },
      },
    });

    // Idea Detail panel assertions
    sb.VentureIdeaDetail.renderIdeaDetail(ctx, "opp-soc2-drift");
    const detRoot = sb.document.getElementById("ideaDetailRoot");
    assert.ok(detRoot.querySelector("#detCircuitEconPanel"), "Idea Detail must render #detCircuitEconPanel");
    assert.ok(detRoot.querySelector("#detSyncCircuitEconBtn"), "Idea Detail must render #detSyncCircuitEconBtn");
    assert.ok(detRoot.querySelector("#detOutputDeclForm"), "Idea Detail must render #detOutputDeclForm");
    detRoot.querySelector("#detSyncCircuitEconBtn").click();
    await new Promise((r) => setImmediate(r));
    assert.equal(syncedIdeaId, "opp-soc2-drift", "Clicking #detSyncCircuitEconBtn must invoke ctx.syncCircuitEcon");

    // Thought Inbox resource tagging inside #thoughtComposerMore
    sb.VentureKnowledgeUI.renderThoughtsView(ctx, {});
    const thHost = sb.document.getElementById("thoughtsViewHost");
    const compMore = thHost.querySelector("#thoughtComposerMore");
    assert.ok(compMore, "#thoughtComposerMore must render in Thought Inbox");
    assert.ok(compMore.querySelector("[data-th-composer-res]"), "#thoughtComposerMore must expose [data-th-composer-res] resource tagging chips");
  });

  // --------------------------------------------------------------------------
  // 38. Regression: Compound XSS Escaping, light-dark() Token Probe,
  //     Quick-Thought Escaping & Drawer/Popover Post-Action Sync
  // --------------------------------------------------------------------------
  await runTest("38. Regression: compound XSS escaping, light-dark() probe, drawer escaping & post-action sync", async () => {
    const sb = createSandbox();
    // Override getComputedStyle to return unresolved light-dark(...) on root and resolved rgb(...) on probe span
    sb.getComputedStyle = (el) => {
      if (el && el.tagName === "SPAN") {
        const col = el.style?.color || "";
        return {
          color: col.includes("--") ? "rgb(34, 211, 238)" : "rgb(230, 237, 243)",
          getPropertyValue: () => "",
        };
      }
      return {
        color: "",
        getPropertyValue: (prop) => (prop ? "light-dark(#0f172a, #e6edf3)" : ""),
      };
    };

    runScripts(sb, ["icons.js", "spline.js", "engine.js", "circuit_graph.js", "decision_ui.js", "knowledge_ui.js"]);
    sb.VentureEngine.configureMeta(meta);

    const xssName = 'Pool "><img src=x onerror=alert(1)>';
    const xssNodeName = 'Vendor "><img src=y onerror=alert(2)>';

    // Verify mountOrUpdate escapes compound labels and resolves light-dark() via probe
    const stageEl = sb.document.createElement("div");
    stageEl.id = "kgCanvasStage";
    sb.document.body.appendChild(stageEl);

    let capturedThemeTokens = null;
    sb.cytoscape = (cfg) => {
      capturedThemeTokens = cfg.style;
      const noopCol = {
        length: 0,
        filter: () => noopCol,
        lock: () => {},
        unlock: () => {},
        not: () => noopCol,
        addClass: () => noopCol,
        removeClass: () => noopCol,
        toggleClass: () => noopCol,
        forEach: () => {},
        map: () => [],
      };
      return {
        nodes: () => noopCol,
        edges: () => noopCol,
        elements: () => noopCol,
        layout: () => ({ on: () => {}, run: () => {} }),
        on: () => {},
        zoom: () => 1,
        width: () => 800,
        height: () => 500,
        style: () => {},
        fit: () => {},
        center: () => {},
        destroyed: () => false,
        destroy: () => {},
      };
    };

    const model = sb.VentureCircuitGraph.buildCanvasModel(
      {
        state: {
          candidates: [{ id: "idea-xss", name: "Safe Idea", oppStatus: "exploring", econ: { sellPrice: 500, capex: 200 } }],
          entities: [{ id: "ent-xss", name: xssNodeName, role: "Vendor" }],
          resources: [],
          equivalenceClasses: [{ id: "eq-xss", name: xssName, domainKind: "provider", members: [{ memberType: "entity", memberId: "ent-xss" }] }],
          stageAssignments: [{ id: "sa-xss", ideaId: "idea-xss", stage: "build", assigneeType: "entity", assigneeId: "ent-xss", equivalenceClassId: "eq-xss" }],
          circuitFlows: [],
        },
      },
      {},
      { mode: "constellation", clusterBy: "equivalence_class" }
    );
    sb.VentureCircuitGraph.mountOrUpdate(stageEl, model, {});

    assert.equal(stageEl.querySelectorAll("img").length, 0, "_renderCompoundLayerHtml must escape HTML and inject 0 <img> elements");
    const compBtn = stageEl.querySelector('.kg-compound-box[data-kg-compound="eq:eq-xss"]');
    assert.ok(compBtn && compBtn.textContent.includes(xssName), "Escaped compound label must stay as text content without injecting DOM elements");
    assert.ok(Array.isArray(capturedThemeTokens) && capturedThemeTokens.length > 0, "Cytoscape stylesheet must be built");
    const styleJson = JSON.stringify(capturedThemeTokens);
    assert.ok(!styleJson.includes("light-dark("), `Resolved Cytoscape stylesheet must not contain raw light-dark(...): ${styleJson}`);
    assert.ok(styleJson.includes("rgb(34, 211, 238)"), "Cytoscape stylesheet must use probe-resolved rgb() color");

    delete sb.cytoscape;

    // Remove temporary mountOrUpdate stageEl so #patternsViewHost owns the sole #kgCanvasStage
    stageEl.remove();

    // Verify knowledge_ui.js quick-thought escaping & post-action sync
    let reloadCount = 0;
    let swapShouldFail = false;
    let wireShouldFail = false;
    let ctx = null;
    const callbacks = { onReloadDecisionState: async () => { reloadCount += 1; } };
    ctx = makeSampleDecisionContext(sb, {
      entities: [
        { id: "ent-xss", name: xssNodeName, role: "Vendor", leadTimeDays: 4, minUnitPrice: 40 },
        { id: "ent-alt", name: "Clean Alt", role: "Vendor", leadTimeDays: 3, minUnitPrice: 20 },
        { id: "ent-buy", name: "Clean Buyer", role: "Buyer", leadTimeDays: 1 },
      ],
      equivalenceClasses: [
        { id: "eq-clean", name: "Pool", domainKind: "provider", members: [{ memberType: "entity", memberId: "ent-xss" }, { memberType: "entity", memberId: "ent-alt" }] },
      ],
      stageAssignments: [
        { id: "sa-x1", ideaId: "opp-soc2-drift", stage: "build", assigneeType: "entity", assigneeId: "ent-xss", equivalenceClassId: "eq-clean", sequenceStep: 1 },
        { id: "sa-x2", ideaId: "opp-soc2-drift", stage: "distribution", assigneeType: "entity", assigneeId: "ent-buy", sequenceStep: 2 },
      ],
      ctxExtras: {
        deriveIdeaFromNodes: async ({ title }) => {
          sb.VentureKnowledgeUI.renderPatternsView(ctx, callbacks);
          return { ok: true, idea: { id: "opp-derived-1", name: title } };
        },
        wireCircuitFlow: async () => {
          if (wireShouldFail) return { ok: false };
          sb.VentureKnowledgeUI.renderPatternsView(ctx, callbacks);
          return { ok: true };
        },
        previewCircuitSwap: async (saId, newId, newType, scope) => ({
          ok: true,
          assignmentId: saId,
          cascadeScope: scope,
          newAssignee: { type: newType, id: newId },
          wouldCreateCycle: false,
          before: { verdict: "CLOSED_PROFITABLE" },
          after: { verdict: "CLOSED_PROFITABLE" },
          deltas: { capexDelta: 0, variableCostDelta: -20, leadTimeDelta: -1 },
        }),
        applyCircuitSwap: async () => {
          if (swapShouldFail) return false;
          sb.VentureKnowledgeUI.renderPatternsView(ctx, callbacks);
          return true;
        },
      },
    });

    sb.VentureKnowledgeUI.renderPatternsView(ctx, callbacks);
    const patEl = sb.document.getElementById("patternsViewHost");
    patEl.querySelector('.kg-node[data-kg-key="entity:ent-xss"]').click();
    patEl.querySelector('#kgFloatingActionBar [data-kg-act="add-thought"]').click();
    const drawer = patEl.querySelector("#kgNodeDrawer");
    assert.equal(drawer.querySelectorAll("img").length, 0, "Quick thought form in #kgNodeDrawer must escape node label & resource key labels (0 <img>)");
    assert.ok(drawer.querySelector("#kgQuickThoughtForm"), "#kgQuickThoughtForm must render");

    // kgDrawerSwapApplyBtn keeps preview on failure and clears lastSwapPreview on success
    patEl.querySelector('.kg-node[data-kg-key="entity:ent-xss"]').click();
    drawer.querySelector("#kgDrawerSwapPreviewBtn").click();
    await new Promise((r) => setImmediate(r));
    assert.equal(Boolean(patEl.querySelector("#kgNodeDrawer #kgDrawerSwapApplyBtn")), true);
    swapShouldFail = true;
    patEl.querySelector("#kgNodeDrawer #kgDrawerSwapApplyBtn").click();
    await new Promise((r) => setImmediate(r));
    assert.equal(Boolean(patEl.querySelector("#kgNodeDrawer #kgDrawerSwapApplyBtn")), true, "Failed swap apply must restore preview");
    swapShouldFail = false;
    patEl.querySelector("#kgNodeDrawer #kgDrawerSwapApplyBtn").click();
    await new Promise((r) => setImmediate(r));
    assert.equal(Boolean(patEl.querySelector("#kgNodeDrawer #kgDrawerSwapApplyBtn")), false, "Successful swap apply must clear lastSwapPreview");

    // kgWireFlowForm restores popover on failure and closes optimistically on success
    patEl.querySelector('#kgFloatingActionBar [data-kg-act="wire-flow"]').click();
    assert.equal(patEl.querySelector("#kgWireFlowPopover").hidden, false);
    wireShouldFail = true;
    patEl.querySelector("#kgWireFlowPopover #kgWireTargetSelect").value = "idea:opp-soc2-drift";
    patEl.querySelector("#kgWireFlowPopover #kgWireFlowForm").dispatchEvent(new MockEvent("submit", { bubbles: true, cancelable: true }));
    await new Promise((r) => setImmediate(r));
    assert.equal(patEl.querySelector("#kgWireFlowPopover").hidden, false, "Failed wireCircuitFlow must restore #kgWireFlowPopover");
    wireShouldFail = false;
    patEl.querySelector("#kgWireFlowPopover #kgWireTargetSelect").value = "idea:opp-soc2-drift";
    patEl.querySelector("#kgWireFlowPopover #kgWireFlowForm").dispatchEvent(new MockEvent("submit", { bubbles: true, cancelable: true }));
    await new Promise((r) => setImmediate(r));
    assert.equal(patEl.querySelector("#kgWireFlowPopover").hidden, true, "Successful wireCircuitFlow must close #kgWireFlowPopover");

    // kgDeriveIdeaForm switches into focus mode for newly derived idea
    patEl.querySelector('#kgFloatingActionBar [data-kg-act="derive-idea"]').click();
    const deriveForm = patEl.querySelector("#kgDeriveIdeaForm");
    assert.ok(deriveForm, "#kgDeriveIdeaForm must open");
    deriveForm.dispatchEvent(new MockEvent("submit", { bubbles: true, cancelable: true }));
    await new Promise((r) => setImmediate(r));
    assert.equal(patEl.querySelector("#kgCanvasStage")?.getAttribute("data-kg-mode"), "focus", "Successful kgDeriveIdeaForm submit must switch to focus mode");
  });

  // --------------------------------------------------------------------------
  // 39. Regression: #stageReuseDialog Cycle Filter & Swap Preview,
  //     #equivalenceClassDialog memberIdeaIds & #candOutputDomain Default/Clear
  // --------------------------------------------------------------------------
  await runTest("39. Regression: #stageReuseDialog cycle filter + preview, #equivalenceClassDialog memberIdeaIds & #candOutputDomain", async () => {
    const postedUrls = [];
    const postedBodies = [];
    const mockState = {
      schemaVersion: 4,
      profile: { ...(meta.founderConstraints.profileDefaults || {}), hardCap: 25000 },
      selfGraph: { id: "default", capitalCeiling: 25000, runwayMonths: 9, weeklyHoursAvailable: 20, paybackHorizonDays: 60, riskTolerance: "balanced", verifiableSkills: [], ownedAssets: [], socialAgency: [], interests: [], antiGoals: [] },
      candidates: [
        { id: "idea-sub", name: "Sub Idea Leaf", track: "SaaS & Workflow", oppStatus: "exploring", reviewStatus: "inbox", timeToCash: "14–30 days", buyer: "VP Eng", whatItIs: "Leaf capability module", sra: "Validate unit demand", outputCapability: "Leaf Cap", outputDomain: "digital", econ: { sellPrice: 300, landedBom: 20, capex: 300, targetMonthlyUnits: 10 }, killCriteria: [] },
        { id: "idea-mid", name: "Mid Idea Relay", track: "SaaS & Workflow", oppStatus: "exploring", reviewStatus: "inbox", outputCapability: "Mid Cap", outputDomain: "digital", econ: { sellPrice: 500, landedBom: 30, capex: 400, targetMonthlyUnits: 10 }, killCriteria: [] },
        { id: "idea-top", name: "Top Idea Consumer", track: "SaaS & Workflow", oppStatus: "validating", reviewStatus: "shortlisted", outputCapability: "", outputDomain: "", econ: { sellPrice: 900, landedBom: 40, capex: 500, targetMonthlyUnits: 10 }, killCriteria: [] },
      ],
      entities: [
        { id: "ent-v1", name: "Vendor One", role: "Vendor", leadTimeDays: 5, minUnitPrice: 60 },
        { id: "ent-v2", name: "Vendor Two", role: "Vendor", leadTimeDays: 3, minUnitPrice: 30 },
      ],
      resources: [],
      equivalenceClasses: [
        {
          id: "eq-bvb",
          name: "Build-vs-Buy Pool",
          domainKind: "provider",
          members: [
            { memberType: "entity", memberId: "ent-v1" },
            { memberType: "entity", memberId: "ent-v2" },
            { memberType: "idea", memberId: "idea-sub" },
          ],
          memberIdeaIds: ["idea-sub"],
        },
      ],
      stageAssignments: [
        { id: "sa-sub-mid", ideaId: "idea-mid", stage: "build", assigneeType: "idea", assigneeId: "idea-sub", sequenceStep: 1 },
        { id: "sa-mid-top", ideaId: "idea-top", stage: "build", assigneeType: "idea", assigneeId: "idea-mid", sequenceStep: 1 },
        { id: "sa-v1-sub", ideaId: "idea-sub", stage: "sourcing", assigneeType: "entity", assigneeId: "ent-v1", equivalenceClassId: "eq-bvb", sequenceStep: 1 },
      ],
      circuitFlows: [],
      canvasLayouts: {},
      evidenceLedger: [],
      validationBets: [],
      thoughts: [],
      ideaLinks: [],
      buyers: [],
      experiments: [],
      ledger: [],
      ideaNotes: [],
      beliefUpdates: [],
      safeguards: [],
      circuitBreakerQuestions: [],
      coherenceAudit: [],
      outreachScripts: [],
      weeklyRetros: [],
      focusLog: { knowledgeHrs: 0, validationHrs: 0, entries: [] },
    };

    const sb = createSandbox({
      fetchHandler: async (url, opts) => {
        if (opts?.method === "POST" || opts?.method === "PUT") {
          postedUrls.push(String(url));
          postedBodies.push(JSON.parse(opts.body || "{}"));
        }
        if (url === "/api/health") return { ok: true, status: 200, json: async () => ({ ok: true, mode: "local-disk" }) };
        if (url.startsWith("/api/meta")) return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ ok: true, meta }) };
        if (url.startsWith("/api/capabilities")) return { ok: true, status: 200, json: async () => ({ ok: true, capabilities: {} }) };
        if (url.startsWith("/api/hygiene/report")) return { ok: true, status: 200, json: async () => ({ ok: false, available: false }) };
        if (url.startsWith("/api/state")) return { ok: true, status: 200, headers: { get: () => '"etag-t39"' }, json: async () => ({ ok: true, exists: true, state: mockState }) };
        if (url.startsWith("/api/research-cursor")) return { ok: true, status: 200, json: async () => ({ ok: false }) };
        if (url === "/api/stage-assignments/sa-v1-sub/swap/preview") {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              ok: true,
              assignmentId: "sa-v1-sub",
              wouldCreateCycle: true,
              cycleError: "Circular idea composition rejected: idea-sub -> idea-sub",
              affectedAssignmentIds: ["sa-v1-sub"],
              deltas: { variableCostDelta: -30, capexDelta: 0, leadTimeDelta: -2 },
            }),
          };
        }
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      },
    });
    runScripts(sb, ["spline.js", "engine.js", "seed_data.js", "atlas.js", "idea_detail.js", "resources.js", "ecosystem.js", "circuit_graph.js", "decision_ui.js", "knowledge_ui.js", "queue_ui.js", "wiki_ui.js", "demo_tour.js", "app.js"]);
    for (let i = 0; i < 40; i += 1) {
      await new Promise((r) => setImmediate(r));
      if (sb.VentureAppHooks) break;
    }
    const hooks = sb.VentureAppHooks();
    const uiCtx = hooks.buildUiCtx();

    // 1. #stageReuseDialog 'idea' cycle filtering (idea-top cannot supply idea-sub since idea-sub -> idea-mid -> idea-top)
    uiCtx.openStageReuseModal({ mode: "reuse", unitType: "idea", unitId: "idea-top" });
    const srTargetOpts = sb.document.getElementById("srTargetIdea").options.map((o) => o.value);
    assert.ok(!srTargetOpts.includes("idea-sub"), "idea-top must be blocked from supplying ancestor idea-sub");
    assert.ok(!srTargetOpts.includes("idea-mid"), "idea-top must be blocked from supplying ancestor idea-mid");
    assert.ok(!srTargetOpts.includes("idea-top"), "idea-top must be blocked from self-supply");

    // Also test swap mode cycle filtering + #srPreviewSwapBtn rendering deltas & cycleError
    uiCtx.openStageReuseModal({
      mode: "swap",
      assignmentId: "sa-v1-sub",
      equivalenceClassId: "eq-bvb",
      currentAssigneeId: "ent-v1",
      targetIdeaId: "idea-sub",
    });
    const swapOpts = sb.document.getElementById("srSwapTarget").options.map((o) => o.value);
    assert.ok(!swapOpts.includes("idea:idea-sub"), "Swap pool dropdown must filter out cycle-forming self idea-sub");
    assert.ok(swapOpts.includes("entity:ent-v2"), "Swap pool dropdown must keep valid peer entity:ent-v2");
    sb.document.getElementById("srSwapTarget").value = "entity:ent-v2";
    sb.document.getElementById("srPreviewSwapBtn").click();
    await new Promise((r) => setImmediate(r));
    const prevHtml = sb.document.getElementById("srSwapPreviewHost").textContent;
    assert.match(prevHtml, /Cycle Blocked/, "Swap preview must render cycleError state");
    assert.match(prevHtml, /-\$30\/unit/, "Swap preview must render variableCostDelta");

    // 2. #equivalenceClassDialog Build-vs-Buy memberIdeaIds
    uiCtx.openEquivalenceClassModal(null, { preselectedKeys: ["entity:ent-v1", "idea:idea-sub"] });
    const eqChecks = sb.document.querySelectorAll('#eqClassMembersChecklist input[name="eqMemberKey"]');
    assert.ok(eqChecks.some((el) => el.value === "idea:idea-sub" && el.checked), "#equivalenceClassDialog must preselect idea:idea-sub");
    sb.document.getElementById("eqClassName").value = "Mixed BvB Pool";
    sb.document.getElementById("equivalenceClassForm").dispatchEvent(new MockEvent("submit", { bubbles: true, cancelable: true }));
    await new Promise((r) => setImmediate(r));
    const eqIdx = postedUrls.findIndex((u) => u === "/api/equivalence-classes");
    assert.ok(eqIdx >= 0, "Submitting #equivalenceClassForm must POST /api/equivalence-classes");
    assert.deepEqual(postedBodies[eqIdx].memberIdeaIds, ["idea-sub"], "Pool payload must send memberIdeaIds");

    // 3. #candOutputDomain defaults to "" on New Idea & clearing outputCapability persists ""
    sb.document.getElementById("addCandidateBtn").click();
    assert.equal(sb.document.getElementById("candOutputDomain").value, "", "#candOutputDomain must default to '' on New Idea modal");
    sb.location.hash = "#/ideas/idea-sub";
    sb.document.getElementById("detEditBtn").click();
    assert.equal(sb.document.getElementById("candOutputCapability").value, "Leaf Cap");
    sb.document.getElementById("candOutputCapability").value = "";
    sb.document.getElementById("candidateForm").dispatchEvent(new MockEvent("submit", { bubbles: true, cancelable: true }));
    await new Promise((r) => setImmediate(r));
    const editedSub = hooks.getState().candidates.find((c) => c.id === "idea-sub");
    assert.equal(editedSub.outputCapability, "", "Clearing #candOutputCapability must persist '' instead of falling back to existing value");
  });

  // --------------------------------------------------------------------------
  // 40. Phase 3 UI Contracts: Reverse-Circuit Blueprints, CCC Simulator,
  //     Portfolio Leverage + Dual-Sided Dossier, Graveyard Salvage & Rule 4
  // --------------------------------------------------------------------------
  await runTest("40. Phase 3 UI: Reverse-Circuit Blueprints, CCC Simulator, Portfolio Leverage, Salvage & Rule 4", async () => {
    const materializedCalls = [];
    const cccSimCalls = [];
    const recycledCalls = [];
    const restoredCalls = [];
    const autopilotPosts = [];

    const sb = createSandbox({
      fetchHandler: async (url, opts) => {
        if (url.startsWith("/api/research/queue")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              ok: true,
              jobs: [],
              summary: { queued: 0, leased: 0, running: 0, completed: 0, failed: 0, deadLetter: 0, active: 0, unreadAlerts: 0, highAlerts: 0, byRunner: { gemini_app: 0, antigravity: 0, any: 0 }, todayTotal: 0, todayAntigravity: 0 },
              autopilotConfig: {
                enabled: true,
                defaultTargetRunner: "gemini_app",
                maxJobsPerDay: 12,
                maxAntigravityJobsPerDay: 3,
                maxChainDepth: 2,
                autoEnqueueCircuitDefects: true,
                circuitDefectLimit: 4,
              },
              unreadAlerts: [],
              geminiAppBatchPrompt: "",
            }),
          };
        }
        if (url.startsWith("/api/research/workers")) {
          return { ok: true, status: 200, json: async () => ({ ok: true, workers: [], agyModels: [], recommendedAgyModel: "" }) };
        }
        if (url === "/api/research/autopilot" && (opts?.method === "PUT" || opts?.method === "POST")) {
          const parsed = JSON.parse(opts.body || "{}");
          autopilotPosts.push(parsed);
          return { ok: true, status: 200, json: async () => ({ ok: true, autopilotConfig: parsed }) };
        }
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      },
    });
    runScripts(sb, ["icons.js", "spline.js", "engine.js", "circuit_graph.js", "resources.js", "idea_detail.js", "decision_ui.js", "knowledge_ui.js", "queue_ui.js"]);
    sb.VentureEngine.configureMeta(meta);

    const ctx = makeSampleDecisionContext(sb, {
      candidates: [
        {
          id: "opp-ccc-ui",
          name: "Net-120 Hardware Concept",
          track: "Connected Hardware & IoT",
          oppStatus: "validating",
          reviewStatus: "shortlisted",
          timeToCash: "15 days",
          whatItIs: "Industrial pressure monitor.",
          buyer: "OEM Plants ($1,000/u)",
          econ: { sellPrice: 1000, landedBom: 400, scrapPct: 0, capex: 4000, targetMonthlyUnits: 10 },
          killCriteria: [],
        },
        {
          id: "opp-killed-ui",
          name: "Salvageable CNC Jig",
          track: "Connected Hardware & IoT",
          oppStatus: "killed",
          reviewStatus: "dismissed",
          killReason: "Pilot failed unit payback.",
          whatItIs: "CNC fixture monitoring kit.",
          buyer: "Job shops",
          econ: { sellPrice: 700, landedBom: 200, capex: 2000, targetMonthlyUnits: 5 },
          killCriteria: [{ id: "kc-1", criterion: "Payback > 90d", triggered: true }],
          salvageManifest: {
            killedIdeaId: "opp-killed-ui",
            salvagedAssignmentCount: 2,
            freedCapitalUsd: 1400,
            recycledUnits: [
              { unitType: "resource", unitId: "res-bench-ui", name: "CNC Probe Bench", reuseTier: "bench" },
            ],
            newReuseMatches: [
              { blueprintId: "bp-match-1", proposedTitle: "CNC Probe Bench for OEM", preWiredPct: 85 },
            ],
          },
        },
      ],
      entities: [
        {
          id: "ent-prov-bench",
          name: "Unused Calibration Lab",
          role: "Vendor",
          leadTimeDays: 4,
          minUnitPrice: 120,
          capabilities: [{ id: "cap-cal", direction: "provides", name: "CNC Thermal Calibration Fixture", category: "service_capability", resourceDomain: "physical" }],
        },
        {
          id: "ent-buy-bench",
          name: "MedTech OEM Buyer",
          role: "Buyer",
          leadTimeDays: 1,
          needs: [{ id: "need-cal", direction: "needs", name: "CNC Thermal Calibration Fixture", category: "equipment", resourceDomain: "physical", budgetSignal: 500 }],
        },
        {
          id: "ent-dual-ui",
          name: "Dual-Sided Integrator",
          role: "Partner",
          leadTimeDays: 3,
          minUnitPrice: 150,
          capabilities: [{ id: "cap-dual-1", direction: "provides", name: "Sensor Firmware", category: "software_api", resourceDomain: "digital" }],
          needs: [{ id: "need-dual-1", direction: "needs", name: "Aluminum Enclosures", category: "equipment", resourceDomain: "physical", budgetSignal: 600 }],
        },
      ],
      resources: [
        { id: "res-bench-ui", name: "CNC Probe Bench", category: "equipment", resourceDomain: "physical", unitCost: 2000, isStandalone: true, tags: ["salvaged_from:opp-killed-ui"] },
      ],
      stageAssignments: [
        { id: "sa-ccc-sup", ideaId: "opp-ccc-ui", stage: "sourcing", assigneeType: "entity", assigneeId: "ent-dual-ui", costEstimate: 400, paymentTermsDays: 0, upfrontDepositPct: 100, status: "active" },
        { id: "sa-ccc-buy", ideaId: "opp-ccc-ui", stage: "distribution", assigneeType: "entity", assigneeId: "ent-buy-bench", paymentTermsDays: 120, upfrontDepositPct: 0, status: "active" },
      ],
      circuitFlows: [
        { id: "cf-ccc-sup", ideaId: "opp-ccc-ui", fromNodeType: "entity", fromNodeId: "ent-dual-ui", toNodeType: "idea", toNodeId: "opp-ccc-ui", flowType: "material", stage: "sourcing", unitValueUsd: 400, latencyDays: 5, paymentTermsDays: 0, upfrontDepositPct: 100 },
        { id: "cf-ccc-buy", ideaId: "opp-ccc-ui", fromNodeType: "entity", fromNodeId: "ent-buy-bench", toNodeType: "idea", toNodeId: "opp-ccc-ui", flowType: "revenue", stage: "distribution", unitValueUsd: 1000, latencyDays: 1, paymentTermsDays: 120, upfrontDepositPct: 0, billingCadence: "monthly" },
      ],
      ctxExtras: {
        materializeReverseCircuit: async (bpId, opts) => {
          materializedCalls.push({ bpId, opts });
          return { ok: true, ideaId: "opp-mat-ui", blueprintId: bpId };
        },
        simulateIdeaCashCycle: async (ideaId, overrides) => {
          cccSimCalls.push({ ideaId, overrides });
          return sb.VentureEngine.simulateCashConversionCycle(
            ctx.state.candidates[0],
            { ...ctx.state, selfGraph: ctx.selfGraph, meta },
            overrides,
            meta
          );
        },
        onRecycleOpportunity: async (oppId) => {
          recycledCalls.push(oppId);
          return { ok: true, salvageManifest: ctx.state.candidates[1].salvageManifest };
        },
        onRestoreOpportunity: async (oppId) => {
          restoredCalls.push(oppId);
          return { ok: true };
        },
      },
    });

    // Attach portfolioLeverageSummary on resourceGraph
    ctx.resourceGraph = sb.VentureResources.buildClientFallbackGraph(ctx);
    ctx.resourceGraph.portfolioLeverageSummary = {
      agencyCount: 1,
      dualSidedCount: 1,
      moqPoolCount: 1,
      highConcentrationCount: 1,
      agencies: [
        {
          entityId: "ent-dual-ui",
          name: "Dual-Sided Integrator",
          role: "Partner",
          roleGroup: "enabling",
          activeIdeaCount: 2,
          totalStageSlots: 3,
          projectedAnnualSpendUsd: 48000,
          portfolioConcentrationPct: 100.0,
          moqPoolingEligible: true,
          negotiationPlaybook: "Bundle MOQ across 2 ideas for tiered rebates.",
        },
      ],
      dualSidedEntities: [
        {
          entityId: "ent-dual-ui",
          name: "Dual-Sided Integrator",
          role: "Partner",
          supplyRoles: ["Partner (provides)"],
          demandRoles: ["Partner (needs)"],
          warmBridgeRecommendation: "Pair Sensor Firmware supply with Aluminum Enclosures demand.",
        },
      ],
    };

    // 1) P1 & P3 in #/resources Radar + Dual-Sided Dossier
    sb.VentureResources.renderResources(ctx, { hubTab: "radar", selectedUnitKey: "entity:ent-dual-ui" });
    const resHost = sb.document.getElementById("resourcesRoot");
    const revPanel = resHost.querySelector("#resReverseCircuitsPanel");
    assert.ok(revPanel, "#resReverseCircuitsPanel must render in Resources Radar");
    const matBtn = revPanel.querySelector("[data-materialize-bp]");
    assert.ok(matBtn, "Blueprint card must expose [data-materialize-bp]");
    matBtn.click();
    await new Promise((r) => setImmediate(r));
    assert.equal(materializedCalls.length, 1);
    assert.equal(materializedCalls[0].opts.enqueueMissingHopsResearch, false);

    const closeHopsBtn = revPanel.querySelector("[data-close-hops-bp]");
    assert.ok(closeHopsBtn, "Blueprint card must expose [data-close-hops-bp]");
    if (!closeHopsBtn.disabled) {
      closeHopsBtn.click();
      await new Promise((r) => setImmediate(r));
      assert.equal(materializedCalls.length, 2);
      assert.equal(materializedCalls[1].opts.enqueueMissingHopsResearch, true);
    }

    const levStrip = resHost.querySelector("#resPortfolioLeverageStrip");
    assert.ok(levStrip, "#resPortfolioLeverageStrip must render in Resources Radar");
    assert.match(levStrip.textContent, /\$48,000\/yr/, "Portfolio Leverage strip must show projectedAnnualSpendUsd");
    assert.match(levStrip.textContent, /100% concentration/, "Portfolio Leverage strip must show concentration %");
    assert.match(levStrip.textContent, /MOQ Pooling/, "Portfolio Leverage strip must show MOQ Pooling badge");
    assert.match(levStrip.textContent, /Dual-Sided Bridge/, "Portfolio Leverage strip must show Dual-Sided Bridge");

    const dossierPanel = resHost.querySelector("#resDrilldownPanel");
    assert.ok(dossierPanel, "Standalone Unit Dossier must render for entity:ent-dual-ui");
    assert.match(dossierPanel.textContent, /Dual-Sided Bridge/, "Dossier must render Dual-Sided Bridge badge");
    assert.match(dossierPanel.textContent, /Bundle MOQ across 2 ideas/, "Dossier must render portfolio leverage playbook");

    // 2) P1 in #/patterns (#patternsHeading Reverse-Synthesize drawer) + P2 Focus CCC toggle
    sb.VentureKnowledgeUI.setFocusIdea("opp-ccc-ui");
    sb.VentureKnowledgeUI.renderPatternsView(ctx, {});
    const patHost = sb.document.getElementById("patternsViewHost");
    const focusCccBtn = patHost.querySelector("#kgFocusCccToggleBtn");
    assert.ok(focusCccBtn, "#kgFocusCccToggleBtn must render in Focus P&L bar");
    focusCccBtn.click();
    assert.ok(patHost.querySelector("#kgFocusCccDetail"), "Clicking #kgFocusCccToggleBtn expands #kgFocusCccDetail");

    const synthBtn = patHost.querySelector("#kgReverseSynthBtn");
    const synthDrawer = patHost.querySelector("#kgReverseSynthDrawer");
    assert.ok(synthBtn && synthDrawer, "#kgReverseSynthBtn and #kgReverseSynthDrawer must exist in Patterns");
    assert.equal(synthDrawer.hidden, true, "Reverse-Synthesize drawer starts hidden");
    synthBtn.click();
    await new Promise((r) => setImmediate(r));
    assert.equal(patHost.querySelector("#kgReverseSynthDrawer").hidden, false, "Clicking #kgReverseSynthBtn opens #kgReverseSynthDrawer");
    const patMatBtn = patHost.querySelector("#kgReverseSynthDrawer [data-kg-materialize-bp]");
    assert.ok(patMatBtn, "Patterns Reverse-Synthesize drawer must render [data-kg-materialize-bp]");
    patMatBtn.click();
    await new Promise((r) => setImmediate(r));
    assert.ok(materializedCalls.length >= 2, "Materialize inside Patterns drawer must invoke ctx.materializeReverseCircuit");

    // 3) P2 CCC What-If Simulator UI inside #/ideas/<id>
    sb.VentureIdeaDetail.renderIdeaDetail(ctx, "opp-ccc-ui");
    const detRoot = sb.document.getElementById("ideaDetailRoot");
    const cccPanel = detRoot.querySelector("#detCashCyclePanel");
    assert.ok(cccPanel, "#detCashCyclePanel must render in Idea Detail");
    assert.ok(cccPanel.querySelector("svg path"), "CCC panel must render Day 0..90 SVG cash curve");
    assert.match(cccPanel.textContent, /CASH_STALLED/, "Net-120 vs upfront supplier baseline must display CASH_STALLED");

    cccPanel.querySelector('[data-ccc-preset="deposit50"]').click();
    cccPanel.querySelector('[data-ccc-preset="net60credit"]').click();
    await new Promise((r) => setImmediate(r));
    assert.equal(sb.document.getElementById("detCccBuyerDeposit").value, "50");
    assert.equal(sb.document.getElementById("detCccSupplierTerms").value, "60");
    assert.ok(cccSimCalls.length >= 2, "Toggling CCC presets must invoke ctx.simulateIdeaCashCycle");
    assert.ok(!/CASH_STALLED/.test(sb.document.getElementById("detCashCycleLive").textContent), "50% deposit + Net-60 supplier must clear CASH_STALLED");

    const depInput = sb.document.getElementById("detCccBuyerDeposit");
    depInput.value = "60";
    depInput.dispatchEvent(new MockEvent("input", { bubbles: true }));
    await new Promise((r) => setImmediate(r));
    assert.match(sb.document.getElementById("detCashCycleLive").textContent, /Negative Working Capital/, "60% deposit + Net-60 supplier must flip UI badge to Negative Working Capital");

    cccPanel.querySelector('[data-ccc-preset="annualPrepay"]').click();
    assert.equal(sb.document.getElementById("detCccCadence").value, "annual");
    sb.document.getElementById("detCccResetBtn").click();
    assert.match(sb.document.getElementById("detCashCycleLive").textContent, /CASH_STALLED/, "Reset must restore baseline CASH_STALLED");

    // 4) P4 Graveyard Salvage card & actions (including fresh-ctx stateRevision update after async recycle)
    let currentGrvRev = 1;
    let freshGrvCtx = { ...ctx, stateRevision: 1 };
    const grvCallbacks = {
      getFreshCtx: () => freshGrvCtx,
      onRecycleOpportunity: async (oppId) => {
        recycledCalls.push(oppId);
        currentGrvRev = 2;
        const updatedCandidates = freshGrvCtx.state.candidates.map((cand) => (
          cand.id === oppId
            ? {
                ...cand,
                killReason: "Updated via fresh ctx after recycle",
                salvageManifest: { ...cand.salvageManifest, salvagedAssignmentCount: 3, freedCapitalUsd: 2500 },
              }
            : cand
        ));
        freshGrvCtx = makeSampleDecisionContext(sb, {
          candidates: updatedCandidates,
          entities: ctx.state.entities,
          resources: ctx.state.resources,
          stageAssignments: ctx.state.stageAssignments,
          circuitFlows: ctx.state.circuitFlows,
          ctxExtras: { onRestoreOpportunity: ctx.onRestoreOpportunity },
        });
        freshGrvCtx.stateRevision = currentGrvRev;
        return { ok: true, salvageManifest: updatedCandidates[1].salvageManifest };
      },
      onRestoreOpportunity: ctx.onRestoreOpportunity,
    };
    sb.VentureDecisionUI.renderGraveyardView(freshGrvCtx, grvCallbacks);
    const grvRoot = sb.document.getElementById("graveyardRoot");
    assert.match(grvRoot.textContent, /Salvaged Assets & Bench Reuse/, "Graveyard card must show Salvaged Assets & Bench Reuse badge");
    assert.match(grvRoot.textContent, /2 salvaged slots/, "Graveyard card must show salvaged assignment count");
    const recycleBtn = grvRoot.querySelector('[data-recycle-opp="opp-killed-ui"]');
    assert.ok(recycleBtn, "Graveyard card must render [data-recycle-opp]");
    recycleBtn.click();
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(recycledCalls, ["opp-killed-ui"]);
    assert.match(grvRoot.textContent, /Updated via fresh ctx after recycle/, "Post-recycle renderGraveyardView must use fresh ctx/revision");
    assert.match(grvRoot.textContent, /3 salvaged slots/, "Post-recycle renderGraveyardView must use fresh ctx/revision (3 salvaged slots)");
    assert.match(grvRoot.textContent, /\$2,500/, "Post-recycle renderGraveyardView must show fresh freedCapitalUsd ($2,500)");
    const restoreBtn = grvRoot.querySelector('[data-restore-opp="opp-killed-ui"]');
    assert.ok(restoreBtn, "Graveyard card must render [data-restore-opp]");
    restoreBtn.click();
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(restoredCalls, ["opp-killed-ui"]);

    // 5) P5 Auto-Pilot Rule 4 controls in Queue UI
    await sb.VentureQueueUI.renderQueueView(ctx, {});
    const apToggleBtn = sb.document.getElementById("rqAutopilotSettingsBtn");
    assert.ok(apToggleBtn, "#rqAutopilotSettingsBtn must exist in Queue UI");
    apToggleBtn.click();
    for (let i = 0; i < 10; i += 1) {
      await new Promise((r) => setImmediate(r));
      if (sb.document.getElementById("apRuleCircuitDefects")) break;
    }
    const rule4Check = sb.document.getElementById("apRuleCircuitDefects");
    const rule4Limit = sb.document.getElementById("apCircuitDefectLimit");
    assert.ok(rule4Check && rule4Limit, "Queue Auto-Pilot form must include #apRuleCircuitDefects and #apCircuitDefectLimit");
    assert.equal(rule4Check.checked, true);
    assert.equal(rule4Limit.value, "4");
    rule4Limit.value = "6";
    sb.document.getElementById("rqAutopilotForm").dispatchEvent(new MockEvent("submit", { bubbles: true, cancelable: true }));
    await new Promise((r) => setImmediate(r));
    assert.equal(autopilotPosts.length, 1);
    assert.equal(autopilotPosts[0].autoEnqueueCircuitDefects, true);
    assert.equal(autopilotPosts[0].circuitDefectLimit, 6);
  });

  // --------------------------------------------------------------------------
  // 41. Phase 4 UI Contracts: Shock Simulator + Cytoscape Overlay,
  //     Resources Blast Radius, Portfolio Sequencer, Calibration & Templates
  // --------------------------------------------------------------------------
  await runTest("41. Phase 4 UI: Shock Simulator, Blast Radius, Portfolio Sequencer, Calibration & Templates", async () => {
    const shockSimCalls = [];
    const shockApplyCalls = [];
    const seqPlanCalls = [];
    const actualsCalls = [];
    const templateCalls = [];

    const sb = createSandbox({
      fetchHandler: async () => ({ ok: true, status: 200, json: async () => ({ ok: true }) }),
    });
    runScripts(sb, ["icons.js", "spline.js", "engine.js", "circuit_graph.js", "resources.js", "idea_detail.js", "decision_ui.js", "knowledge_ui.js"]);
    sb.VentureEngine.configureMeta(meta);

    let capturedCyStyle = null;
    sb.cytoscape = (cfg) => {
      capturedCyStyle = cfg.style;
      const noopCol = {
        length: 0,
        filter: () => noopCol,
        lock: () => {},
        unlock: () => {},
        not: () => noopCol,
        addClass: () => noopCol,
        removeClass: () => noopCol,
        toggleClass: () => noopCol,
        forEach: () => {},
        map: () => [],
      };
      return {
        nodes: () => noopCol,
        edges: () => noopCol,
        elements: () => noopCol,
        layout: () => ({ on: () => {}, run: () => {} }),
        on: () => {},
        zoom: () => 1,
        width: () => 960,
        height: () => 560,
        style: () => {},
        fit: () => {},
        center: () => {},
        destroyed: () => false,
        destroy: () => {},
      };
    };

    const templateCatalog = [
      { id: "micro_saas_zero_egress", title: "B2B Micro-SaaS Zero-Egress" },
      { id: "hardware_3pl_subscription", title: "Hardware-as-a-Service + 3PL Fulfillment" },
      { id: "concierge_to_software_swap", title: "Concierge Agency -> Internal Software Build-vs.-Buy Swap" },
      { id: "agency_arbitrage_channel", title: "Partner Referral & Service Arbitrage" },
      { id: "platform_enabler_vertical", title: "Reusable Enabler Sub-Idea -> Vertical Stack" },
    ];

    const stateCandidates = [
      {
        id: "opp-p4-1",
        name: "P4 Sensor Rig",
        track: "Connected Hardware & IoT",
        oppStatus: "validating",
        reviewStatus: "shortlisted",
        timeToCash: "14 days",
        requiredWeeklyHours: 8,
        whatItIs: "Sensor rig with CNC housing.",
        buyer: "OEM Ops ($1,200/u)",
        econ: { sellPrice: 1200, landedBom: 200, scrapPct: 0, capex: 2000, targetMonthlyUnits: 10 },
        killCriteria: [],
      },
      {
        id: "opp-p4-2",
        name: "P4 Unmitigated Idea",
        track: "SaaS & Workflow",
        oppStatus: "exploring",
        reviewStatus: "inbox",
        timeToCash: "10 days",
        requiredWeeklyHours: 6,
        whatItIs: "Single-vendor workflow.",
        buyer: "Ops ($600/mo)",
        econ: { sellPrice: 600, landedBom: 50, scrapPct: 0, capex: 800, targetMonthlyUnits: 10 },
        killCriteria: [],
      },
    ];

    const stateAssignments = [
      {
        id: "sa-p4-cnc",
        ideaId: "opp-p4-1",
        stage: "sourcing",
        sequenceStep: 1,
        assigneeType: "entity",
        assigneeId: "ent-p4-cnc",
        equivalenceClassId: "eq-p4-pool",
        costEstimate: 100,
        status: "active",
      },
      {
        id: "sa-p4-buy1",
        ideaId: "opp-p4-1",
        stage: "distribution",
        sequenceStep: 2,
        assigneeType: "entity",
        assigneeId: "ent-p4-buy",
        costEstimate: 0,
        status: "active",
      },
      {
        id: "sa-p4-spof",
        ideaId: "opp-p4-2",
        stage: "sourcing",
        sequenceStep: 1,
        assigneeType: "entity",
        assigneeId: "ent-p4-spof",
        costEstimate: 80,
        status: "active",
      },
      {
        id: "sa-p4-buy2",
        ideaId: "opp-p4-2",
        stage: "distribution",
        sequenceStep: 2,
        assigneeType: "entity",
        assigneeId: "ent-p4-buy",
        costEstimate: 0,
        status: "active",
      },
    ];

    const ctx = makeSampleDecisionContext(sb, {
      candidates: stateCandidates,
      entities: [
        { id: "ent-p4-cnc", name: "Primary CNC Vendor", role: "Vendor", leadTimeDays: 5, minUnitPrice: 100 },
        { id: "ent-p4-bak", name: "Backup CNC Vendor", role: "Vendor", leadTimeDays: 4, minUnitPrice: 110 },
        { id: "ent-p4-spof", name: "SPOF Sole Vendor", role: "Vendor", leadTimeDays: 6, minUnitPrice: 80 },
        { id: "ent-p4-buy", name: "Commercial Buyer", role: "Buyer", leadTimeDays: 1, minUnitPrice: 0 },
      ],
      equivalenceClasses: [
        {
          id: "eq-p4-pool",
          name: "CNC Swap Pool",
          domainKind: "provider",
          members: [
            { memberType: "entity", memberId: "ent-p4-cnc", rankOrder: 1 },
            { memberType: "entity", memberId: "ent-p4-bak", rankOrder: 2 },
          ],
        },
      ],
      stageAssignments: stateAssignments,
      selfGraph: { capitalCeiling: 15000, weeklyHoursAvailable: 20, paybackHorizonDays: 60 },
      ctxExtras: {
        simulateNodeShock: async (nodeType, nodeId, shockType, magnitude, autoFailover) => {
          shockSimCalls.push({ nodeType, nodeId, shockType, magnitude, autoFailover });
          return sb.VentureEngine.simulateNodeShock(nodeType, nodeId, shockType, magnitude, autoFailover, {
            candidates: ctx.state.candidates,
            entities: ctx.state.entities,
            resources: ctx.state.resources,
            equivalenceClasses: ctx.state.equivalenceClasses,
            stageAssignments: ctx.state.stageAssignments,
            circuitFlows: ctx.state.circuitFlows,
            selfGraph: ctx.selfGraph,
            profile: ctx.state.profile,
            meta,
          });
        },
        applyShockFailover: async (nodeType, nodeId, shockType, magnitude) => {
          shockApplyCalls.push({ nodeType, nodeId, shockType, magnitude });
          const sa = ctx.state.stageAssignments.find((s) => s.id === "sa-p4-cnc");
          if (sa) sa.assigneeId = "ent-p4-bak";
          return { ok: true, swappedCount: 1 };
        },
        planPortfolioSequence: async (opts) => {
          seqPlanCalls.push(opts);
          return sb.VentureEngine.computePortfolioSequencePlan(
            {
              candidates: ctx.state.candidates,
              entities: ctx.state.entities,
              resources: ctx.state.resources,
              equivalenceClasses: ctx.state.equivalenceClasses,
              stageAssignments: ctx.state.stageAssignments,
              circuitFlows: ctx.state.circuitFlows,
              selfGraph: ctx.selfGraph,
              profile: ctx.state.profile,
              meta,
            },
            opts,
            meta
          );
        },
        recordStageActuals: async (saId, payload) => {
          actualsCalls.push({ saId, payload });
          const sa = ctx.state.stageAssignments.find((s) => s.id === saId);
          if (sa) {
            if (payload.actualUnitCost !== undefined) sa.actualUnitCost = payload.actualUnitCost;
            if (payload.actualLeadDays !== undefined) sa.actualLeadDays = payload.actualLeadDays;
            if (payload.actualSourceNote !== undefined) sa.actualSourceNote = payload.actualSourceNote;
            sa.actualVerifiedAt = "2026-12-10T15:00:00Z";
          }
          return {
            ok: true,
            assignment: sa,
            variance: {
              ok: true,
              ideaId: sa?.ideaId || "opp-p4-1",
              calibrationPct: 100,
              totalModeledCostUsd: 100,
              totalActualOrEstCostUsd: Number(sa?.actualUnitCost ?? 100),
              netCostDriftPct: Number(sa?.actualUnitCost ?? 100) - 100,
              netLeadTimeDriftDays: 0,
              hops: [
                {
                  assignmentId: saId,
                  modeledCostUsd: 100,
                  actualUnitCost: sa?.actualUnitCost ?? null,
                  actualLeadDays: sa?.actualLeadDays ?? null,
                  actualSourceNote: sa?.actualSourceNote || "",
                  hasActualCost: sa?.actualUnitCost != null,
                  hasActualLead: sa?.actualLeadDays != null,
                  costVariancePct: Number(sa?.actualUnitCost ?? 100) - 100,
                  leadTimeVarianceDays: 0,
                  calibrationStatus: Number(sa?.actualUnitCost ?? 100) > 110 ? "cost_overrun" : "verified_on_track",
                },
              ],
            },
          };
        },
        listCircuitTemplates: async () => ({ ok: true, templates: templateCatalog, count: 5 }),
        instantiateCircuitTemplate: async (tplIdOrPayload) => {
          const tid = typeof tplIdOrPayload === "object" ? tplIdOrPayload.templateId : tplIdOrPayload;
          templateCalls.push(tid);
          const newId = `opp-tpl-${templateCalls.length}`;
          ctx.state.candidates.push({
            id: newId,
            name: (typeof tplIdOrPayload === "object" && tplIdOrPayload.customTitle) || `From ${tid}`,
            track: "SaaS & Workflow",
            oppStatus: "exploring",
            econ: { sellPrice: 500, landedBom: 25, capex: 1200, targetMonthlyUnits: 10 },
          });
          return { ok: true, templateId: tid, ideaId: newId, idea: { id: newId } };
        },
      },
    });

    // 1) Render #/patterns: verify Templates toolbar, Sequence Planner drawer + spline, Cytoscape shock styles & drawer shock panel
    sb.VentureKnowledgeUI.renderPatternsView(ctx, {});
    await new Promise((r) => setImmediate(r));
    const patEl = sb.document.getElementById("patternsViewHost");

    const tplSelect = patEl.querySelector("#kgFromTemplateSelect");
    const tplBtn = patEl.querySelector("#kgFromTemplateBtn");
    assert.ok(tplSelect && tplBtn, "#kgFromTemplateSelect and #kgFromTemplateBtn must render");
    assert.equal(tplSelect.options.length, 5, "Template picker must list all 5 circuit templates");
    tplSelect.value = "micro_saas_zero_egress";
    tplBtn.click();
    await new Promise((r) => setImmediate(r));
    const tplDlg = sb.document.getElementById("templateInstantiateDialog");
    assert.ok(tplDlg && tplDlg.open, "Clicking #kgFromTemplateBtn must open #templateInstantiateDialog pre-instantiation modal");
    const tplTitleIn = sb.document.getElementById("tplIdeaTitle");
    tplTitleIn.value = "Zero-Egress Audit Collector";
    sb.document.getElementById("templateInstantiateForm").dispatchEvent(new MockEvent("submit", { bubbles: true, cancelable: true }));
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(templateCalls, ["micro_saas_zero_egress"], "Submitting #templateInstantiateForm must call ctx.instantiateCircuitTemplate");
    assert.equal(patEl.querySelector("#kgCanvasStage").getAttribute("data-kg-mode"), "focus", "Template instantiation must focus newly created circuit");

    // Switch back to circuit mode to inspect all portfolio nodes
    patEl.querySelector("#kgModeCircuitBtn").click();

    // Check Cytoscape stylesheet shock selectors & zero color-mix()
    assert.ok(Array.isArray(capturedCyStyle) && capturedCyStyle.length > 0, "Cytoscape stylesheet must be captured");
    const cyStyleStr = JSON.stringify(capturedCyStyle);
    assert.ok(cyStyleStr.includes("node.is-shock-tripped"), "Cytoscape style must define node.is-shock-tripped");
    assert.ok(cyStyleStr.includes("node.is-shock-mitigated"), "Cytoscape style must define node.is-shock-mitigated");
    assert.ok(cyStyleStr.includes("edge.is-shock-tripped"), "Cytoscape style must define edge.is-shock-tripped");
    assert.ok(cyStyleStr.includes("edge.is-shock-mitigated"), "Cytoscape style must define edge.is-shock-mitigated");
    assert.ok(!cyStyleStr.includes("color-mix("), "Cytoscape canvas stylesheet must contain zero color-mix() strings");

    // Select SPOF vendor -> trigger Offline shock -> semantic mirror data-kg-shock="tripped"
    patEl.querySelector('.kg-node[data-kg-key="entity:ent-p4-spof"]').click();
    const shockPanel = patEl.querySelector("#kgDrawerShockPanel");
    assert.ok(shockPanel, "#kgDrawerShockPanel must render inside #kgNodeDrawer");
    shockPanel.querySelector('[data-kg-shock="offline"]').click();
    await new Promise((r) => setImmediate(r));
    assert.equal(shockSimCalls.length, 1);
    const trippedMirrorNode = patEl.querySelector('.kg-semantic-mirror .kg-node[data-kg-key="idea:opp-p4-2"]');
    assert.equal(trippedMirrorNode?.getAttribute("data-kg-shock"), "tripped", "Unmitigated SPOF offline shock must mark downstream idea data-kg-shock='tripped'");
    assert.ok(trippedMirrorNode?.classList.contains("is-shock-tripped"), "Mirror node must carry is-shock-tripped class");
    assert.equal(patEl.querySelector("#kgShockApplyFailoverBtn")?.disabled, true, "Apply Failover Swaps must be disabled when failoverPlan is empty");

    // Clear shock overlay, then select CNC vendor with Swap Pool -> mitigated + Apply Failover Swaps
    patEl.querySelector("#kgShockClearBtn").click();
    assert.equal(patEl.querySelector('.kg-semantic-mirror .kg-node[data-kg-shock]'), null, "Clearing shock overlay must remove data-kg-shock attributes");
    patEl.querySelector('.kg-node[data-kg-key="entity:ent-p4-cnc"]').click();
    patEl.querySelector('#kgDrawerShockPanel [data-kg-shock="offline"]').click();
    await new Promise((r) => setImmediate(r));
    const mitigatedMirrorNode = patEl.querySelector('.kg-semantic-mirror .kg-node[data-kg-key="idea:opp-p4-1"]');
    assert.equal(mitigatedMirrorNode?.getAttribute("data-kg-shock"), "mitigated", "Swap-Pool-mitigated node must carry data-kg-shock='mitigated'");
    assert.ok(mitigatedMirrorNode?.classList.contains("is-shock-mitigated"), "Mirror node must carry is-shock-mitigated class");
    const applyFailBtn = patEl.querySelector("#kgShockApplyFailoverBtn");
    assert.ok(applyFailBtn && !applyFailBtn.disabled, "#kgShockApplyFailoverBtn must be enabled when Swap Pool failover exists");
    applyFailBtn.click();
    await new Promise((r) => setImmediate(r));
    assert.equal(shockApplyCalls.length, 1, "Clicking #kgShockApplyFailoverBtn must invoke ctx.applyShockFailover");

    // Verify Idea node drawer shows #kgDrawerCalibrationPill & #kgDrawerLogActualsBtn
    patEl.querySelector('.kg-node[data-kg-key="idea:opp-p4-1"]').click();
    const kgCalPill = patEl.querySelector("#kgDrawerCalibrationPill");
    const kgLogActBtn = patEl.querySelector("#kgDrawerLogActualsBtn");
    assert.ok(kgCalPill, "#kgDrawerCalibrationPill must render in Idea drawer");
    assert.ok(kgLogActBtn, "#kgDrawerLogActualsBtn must render in Idea drawer");
    kgLogActBtn.click();
    assert.ok(patEl.querySelector("#kgDrawerActualsForm"), "Clicking #kgDrawerLogActualsBtn must open #kgDrawerActualsForm");

    // Verify Portfolio Launch Sequencer drawer + controls + spline cash curve
    const seqDrawer = patEl.querySelector("#patSequencePlannerDrawer");
    assert.ok(seqDrawer, "#patSequencePlannerDrawer must render in #/patterns");
    const seqHorizon = seqDrawer.querySelector("#patSeqHorizonSelect");
    const seqMaxConc = seqDrawer.querySelector("#patSeqMaxConcurrentSelect");
    const seqReinvest = seqDrawer.querySelector("#patSeqReinvestToggle");
    assert.ok(seqHorizon && seqMaxConc && seqReinvest, "Sequencer controls must render");
    assert.ok(seqDrawer.querySelector("svg path"), "Sequencer must render cumulative cash curve SVG via spline.js");
    seqHorizon.value = "18";
    seqHorizon.dispatchEvent(new MockEvent("change", { bubbles: true }));
    await new Promise((r) => setImmediate(r));
    assert.ok(seqPlanCalls.some((o) => o.horizonMonths === 18), "Changing #patSeqHorizonSelect must invoke planPortfolioSequence with horizonMonths=18");

    const seqMaxConc2 = patEl.querySelector("#patSeqMaxConcurrentSelect");
    seqMaxConc2.value = "3";
    seqMaxConc2.dispatchEvent(new MockEvent("change", { bubbles: true }));
    await new Promise((r) => setImmediate(r));
    assert.ok(seqPlanCalls.some((o) => o.maxConcurrentIdeas === 3), "Changing #patSeqMaxConcurrentSelect must invoke planPortfolioSequence with maxConcurrentIdeas=3");

    const seqReinvest2 = patEl.querySelector("#patSeqReinvestToggle");
    seqReinvest2.checked = false;
    seqReinvest2.dispatchEvent(new MockEvent("change", { bubbles: true }));
    await new Promise((r) => setImmediate(r));
    assert.ok(seqPlanCalls.some((o) => o.reinvestSurplus === false), "Toggling #patSeqReinvestToggle off must invoke planPortfolioSequence with reinvestSurplus=false");

    // 2) Verify #/resources Unit Dossier #resUnitBlastRadiusBtn -> #resUnitBlastResult
    ctx.resourceGraph = sb.VentureResources.buildClientFallbackGraph(ctx);
    sb.VentureResources.renderResources(ctx, { hubTab: "directory", selectedUnitKey: "entity:ent-p4-spof" });
    const resHost = sb.document.getElementById("resourcesRoot");
    const blastBtn = resHost.querySelector("#resUnitBlastRadiusBtn");
    assert.ok(blastBtn, "#resUnitBlastRadiusBtn must render in #/resources Unit Dossier");
    blastBtn.click();
    await new Promise((r) => setImmediate(r));
    const blastResult = resHost.querySelector("#resUnitBlastResult");
    assert.ok(blastResult, "Clicking #resUnitBlastRadiusBtn must render #resUnitBlastResult");
    assert.match(blastResult.textContent, /Blast Score/i);

    // 3) Verify #/ideas/<id> #detCircuitCalibrationPill & [data-det-actuals-form]
    sb.VentureIdeaDetail.renderIdeaDetail(ctx, "opp-p4-1");
    const detRoot = sb.document.getElementById("ideaDetailRoot");
    const detCalPill = detRoot.querySelector("#detCircuitCalibrationPill");
    assert.ok(detCalPill, "#detCircuitCalibrationPill must render in Idea Detail");
    assert.match(detCalPill.textContent, /Calibration \d+%/);

    const detToggleBtn = detRoot.querySelector('[data-det-actuals-toggle="sa-p4-cnc"]');
    const detForm = detRoot.querySelector('[data-det-actuals-form="sa-p4-cnc"]');
    assert.ok(detToggleBtn && detForm, "Stage row must render actuals toggle and [data-det-actuals-form]");
    assert.equal(detForm.hidden, true, "Actuals form starts hidden");
    detToggleBtn.click();
    assert.equal(detForm.hidden, false, "Clicking toggle reveals [data-det-actuals-form]");
    detForm.querySelector('input[name="actualUnitCost"]').value = "145";
    detForm.querySelector('input[name="actualLeadDays"]').value = "6";
    detForm.querySelector('input[name="actualSourceNote"]').value = "UI Contract RFQ";
    detForm.dispatchEvent(new MockEvent("submit", { bubbles: true, cancelable: true }));
    await new Promise((r) => setImmediate(r));
    assert.equal(actualsCalls.length, 1, "Submitting [data-det-actuals-form] must invoke ctx.recordStageActuals");
    assert.equal(actualsCalls[0].saId, "sa-p4-cnc");
    assert.equal(actualsCalls[0].payload.actualUnitCost, 145);
    assert.match(sb.document.getElementById("detCircuitCalibrationPill").textContent, /Calibration 100%/, "Calibration pill must live-update to 100%");

    // 4) Exercise REAL app.js Phase 4 buildUiCtx() adapters (both local-disk fetch + offline Engine/UI fallback)
    const appPosts = [];
    const appGets = [];
    const mockAppDiskState = {
      schemaVersion: 4,
      profile: { ...(meta.founderConstraints.profileDefaults || {}), hardCap: 15000 },
      selfGraph: { id: "default", capitalCeiling: 15000, runwayMonths: 9, weeklyHoursAvailable: 20, paybackHorizonDays: 60, riskTolerance: "balanced", verifiableSkills: [], ownedAssets: [], socialAgency: [], interests: [], antiGoals: [] },
      candidates: JSON.parse(JSON.stringify(stateCandidates.slice(0, 2))),
      entities: [
        { id: "ent-p4-cnc", name: "Primary CNC Vendor", role: "Vendor", leadTimeDays: 5, minUnitPrice: 100 },
        { id: "ent-p4-bak", name: "Backup CNC Vendor", role: "Vendor", leadTimeDays: 4, minUnitPrice: 110 },
        { id: "ent-p4-spof", name: "SPOF Sole Vendor", role: "Vendor", leadTimeDays: 6, minUnitPrice: 80 },
        { id: "ent-p4-buy", name: "Commercial Buyer", role: "Buyer", leadTimeDays: 1, minUnitPrice: 0 },
      ],
      resources: [],
      equivalenceClasses: [
        { id: "eq-p4-pool", name: "CNC Swap Pool", domainKind: "provider", members: [{ memberType: "entity", memberId: "ent-p4-cnc", rankOrder: 1 }, { memberType: "entity", memberId: "ent-p4-bak", rankOrder: 2 }] },
      ],
      stageAssignments: JSON.parse(JSON.stringify(stateAssignments)).map((sa) => (sa.id === "sa-p4-cnc" ? { ...sa, assigneeId: "ent-p4-cnc" } : sa)),
      circuitFlows: [],
      evidenceLedger: [],
      validationBets: [],
      thoughts: [],
      ideaLinks: [],
      buyers: [],
      experiments: [],
      ledger: [],
      ideaNotes: [],
      beliefUpdates: [],
      safeguards: [],
      circuitBreakerQuestions: [],
      coherenceAudit: [],
      outreachScripts: [],
      weeklyRetros: [],
      focusLog: { knowledgeHrs: 0, validationHrs: 0, entries: [] },
    };

    const sbApp = createSandbox({
      fetchHandler: async (url, opts) => {
        const u = String(url);
        const m = String(opts?.method || "GET").toUpperCase();
        if (m === "POST") {
          appPosts.push({ url: u, body: opts?.body ? JSON.parse(opts.body) : null });
        } else {
          appGets.push(u);
        }
        if (u === "/api/health") return { ok: true, status: 200, json: async () => ({ ok: true, mode: "local-disk" }) };
        if (u.startsWith("/api/meta")) return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ ok: true, meta }) };
        if (u.startsWith("/api/capabilities")) return { ok: true, status: 200, json: async () => ({ ok: true, capabilities: {} }) };
        if (u.startsWith("/api/hygiene/report")) return { ok: true, status: 200, json: async () => ({ ok: false, available: false }) };
        if (u.startsWith("/api/state")) return { ok: true, status: 200, headers: { get: () => '"etag-p4-app"' }, json: async () => ({ ok: true, exists: true, state: mockAppDiskState }) };
        if (u.startsWith("/api/research-cursor")) return { ok: true, status: 200, json: async () => ({ ok: false }) };
        if (u === "/api/resources/shock-simulate") return { ok: true, status: 200, json: async () => ({ ok: true, blastRadiusScore: 25, affectedIdeaIds: ["opp-p4-1"], failoverPlan: [{ assignmentId: "sa-p4-cnc", newAssigneeId: "ent-p4-bak" }] }) };
        if (u === "/api/resources/shock-apply-failover") return { ok: true, status: 200, json: async () => ({ ok: true, swappedCount: 1, swappedIds: ["sa-p4-cnc"] }) };
        if (u === "/api/portfolio/sequence-plan") return { ok: true, status: 200, json: async () => ({ ok: true, selectedSequence: [], excludedIdeas: [], monthByMonthTimeline: [], totalHorizonNetProfitUsd: 0 }) };
        if (u === "/api/circuits/from-template") return { ok: true, status: 201, json: async () => ({ ok: true, ideaId: "opp-tpl-app-1", idea: { id: "opp-tpl-app-1", name: "App Tpl" } }) };
        if (u === "/api/ideas/opp-p4-1/circuit/export") return { ok: true, status: 200, json: async () => ({ ok: true, schemaVersion: "circuit_pack_1.0", rootIdeaId: "opp-p4-1", ideas: [{ id: "opp-p4-1" }] }) };
        if (u === "/api/ideas/opp-p4-1/variance") return { ok: true, status: 200, json: async () => ({ ok: true, ideaId: "opp-p4-1", calibrationPct: 100, netCostDriftPct: 0, hops: [] }) };
        if (u.startsWith("/api/stage-assignments/") && u.endsWith("/actuals")) return { ok: true, status: 200, json: async () => ({ ok: true, assignment: { id: "sa-p4-cnc", actualUnitCost: 115 }, variance: { ok: true, ideaId: "opp-p4-1", calibrationPct: 100, hops: [] } }) };
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      },
    });
    runScripts(sbApp, ["icons.js", "spline.js", "engine.js", "seed_data.js", "atlas.js", "idea_detail.js", "resources.js", "ecosystem.js", "circuit_graph.js", "decision_ui.js", "knowledge_ui.js", "queue_ui.js", "wiki_ui.js", "demo_tour.js", "app.js"]);
    for (let i = 0; i < 40; i += 1) {
      await new Promise((r) => setImmediate(r));
      if (sbApp.document.getElementById("cfbCapRange")) break;
    }
    const appCtx = sbApp.VentureAppHooks().buildUiCtx();

    // Positional + object simulateNodeShock via real app.js
    await appCtx.simulateNodeShock("entity", "ent-p4-cnc", "cost_spike", 40, true);
    await appCtx.simulateNodeShock({ nodeType: "entity", nodeId: "ent-p4-spof", shockType: "offline", magnitude: 0, autoFailover: false });
    const shockPosts = appPosts.filter((p) => p.url === "/api/resources/shock-simulate");
    assert.equal(shockPosts.length, 2, "Real app.js simulateNodeShock must POST /api/resources/shock-simulate for positional & object calls");
    assert.deepEqual(shockPosts[0].body, { nodeType: "entity", nodeId: "ent-p4-cnc", shockType: "cost_spike", magnitude: 40, autoFailover: true });
    assert.deepEqual(shockPosts[1].body, { nodeType: "entity", nodeId: "ent-p4-spof", shockType: "offline", magnitude: 0, autoFailover: false });

    // Positional + object applyShockFailover via real app.js
    await appCtx.applyShockFailover("entity", "ent-p4-cnc", "offline", 0);
    await appCtx.applyShockFailover({ nodeType: "entity", nodeId: "ent-p4-cnc", shockType: "offline", assignmentIds: ["sa-p4-cnc"] });
    const failPosts = appPosts.filter((p) => p.url === "/api/resources/shock-apply-failover");
    assert.equal(failPosts.length, 2);
    assert.deepEqual(failPosts[0].body, { nodeType: "entity", nodeId: "ent-p4-cnc", shockType: "offline", magnitude: 0 });
    assert.deepEqual(failPosts[1].body.assignmentIds, ["sa-p4-cnc"]);

    // planPortfolioSequence preserving maxConcurrentIdeas & reinvestSurplus
    await appCtx.planPortfolioSequence({ horizonMonths: 18, maxConcurrentIdeas: 3, reinvestSurplus: false });
    const seqPost = appPosts.find((p) => p.url === "/api/portfolio/sequence-plan");
    assert.deepEqual(seqPost?.body, { horizonMonths: 18, maxConcurrentIdeas: 3, reinvestSurplus: false });

    // instantiateCircuitTemplate with string & object customTitle
    await appCtx.instantiateCircuitTemplate("micro_saas_zero_egress");
    await appCtx.instantiateCircuitTemplate({ templateId: "hardware_3pl_subscription", customTitle: "Custom Rig" });
    const tplPosts = appPosts.filter((p) => p.url === "/api/circuits/from-template");
    assert.equal(tplPosts.length, 2);
    assert.deepEqual(tplPosts[0].body, { templateId: "micro_saas_zero_egress" });
    assert.deepEqual(tplPosts[1].body, { templateId: "hardware_3pl_subscription", customTitle: "Custom Rig" });

    // recordStageActuals & getIdeaVariance
    await appCtx.recordStageActuals("sa-p4-cnc", { actualUnitCost: 115, actualSourceNote: "App Adapter RFQ" });
    assert.ok(appPosts.some((p) => p.url === "/api/stage-assignments/sa-p4-cnc/actuals" && p.body.actualUnitCost === 115));
    const appVar = await appCtx.getIdeaVariance("opp-p4-1");
    assert.equal(appVar?.calibrationPct, 100);

    // exportCircuitPack returns circuit_pack_1.0 with zero double-download when opts.download is omitted
    let anchorCreatedCount = 0;
    const origCreateEl = sbApp.document.createElement.bind(sbApp.document);
    sbApp.document.createElement = (tag) => {
      if (String(tag).toLowerCase() === "a") anchorCreatedCount += 1;
      return origCreateEl(tag);
    };
    sbApp.URL = { createObjectURL: () => "blob:test", revokeObjectURL: () => {} };
    const exportedPack = await appCtx.exportCircuitPack("opp-p4-1");
    assert.equal(exportedPack?.schemaVersion, "circuit_pack_1.0");
    assert.equal(anchorCreatedCount, 0, "app.js exportCircuitPack without opts.download=true must not create an <a> download");

    // Offline / non-local-disk Engine & UI fallbacks via real app.js
    const sbOffline = createSandbox({
      fetchHandler: async () => { throw new Error("offline"); },
    });
    runScripts(sbOffline, ["icons.js", "spline.js", "engine.js", "seed_data.js", "atlas.js", "idea_detail.js", "resources.js", "ecosystem.js", "circuit_graph.js", "decision_ui.js", "knowledge_ui.js", "queue_ui.js", "wiki_ui.js", "demo_tour.js", "app.js"]);
    for (let i = 0; i < 40; i += 1) {
      await new Promise((r) => setImmediate(r));
      if (sbOffline.document.getElementById("cfbCapRange")) break;
    }
    for (let i = 0; i < 10; i += 1) await new Promise((r) => setImmediate(r));
    const offHooks = sbOffline.VentureAppHooks();
    const offState = offHooks.getState();
    offState.candidates = sbOffline.JSON.parse(JSON.stringify(mockAppDiskState.candidates));
    offState.entities = sbOffline.JSON.parse(JSON.stringify(mockAppDiskState.entities));
    offState.equivalenceClasses = sbOffline.JSON.parse(JSON.stringify(mockAppDiskState.equivalenceClasses));
    offState.stageAssignments = sbOffline.JSON.parse(JSON.stringify(mockAppDiskState.stageAssignments));
    const offCtx = offHooks.buildUiCtx();

    const offShock = await offCtx.simulateNodeShock("entity", "ent-p4-cnc", "offline", 0, true);
    assert.equal(offShock?.ok, true);
    assert.equal(offShock?.failoverPlan?.length, 1);

    const offFail = await offCtx.applyShockFailover("entity", "ent-p4-cnc", "offline", 0);
    assert.equal(offFail?.ok, true);
    assert.equal(offFail?.swappedCount, 1);
    assert.equal(offState.stageAssignments.find((s) => s.id === "sa-p4-cnc")?.assigneeId, "ent-p4-bak");

    const offSeq = await offCtx.planPortfolioSequence({ horizonMonths: 12, maxConcurrentIdeas: 2, reinvestSurplus: true });
    assert.equal(offSeq?.ok, true);
    assert.ok(Array.isArray(offSeq?.selectedSequence));

    const offAct = await offCtx.recordStageActuals("sa-p4-spof", { actualUnitCost: 95 });
    assert.equal(offAct?.ok, true);
    assert.equal(offAct?.variance?.ideaId, "opp-p4-2");
    const offVar = await offCtx.getIdeaVariance("opp-p4-2");
    assert.equal(offVar?.calibrationPct, 100);

    const offPack = await offCtx.exportCircuitPack("opp-p4-1");
    assert.equal(offPack?.schemaVersion, "circuit_pack_1.0");
    assert.equal(offPack?.rootIdeaId, "opp-p4-1");
  });

  // --------------------------------------------------------------------------
  // 42. UI/UX Polish Pass Regression Contracts (Sequencer SVG, Resources Pills/Drawer, Canvas Bar, Queue Instant Paint)
  // --------------------------------------------------------------------------
  await runTest("42. UI/UX Polish: Sequencer SVG tokens, Resources slide-over/pills, Canvas dismissal & Queue instant paint", async () => {
    const componentsCss = readAppFile("styles/components.css");
    const tasksCss = readAppFile("styles/view-tasks-eco.css");
    const knowledgeCss = readAppFile("styles/view-knowledge.css");
    const shellCss = readAppFile("styles/shell.css");

    // 1) Shared pill, compact button, filter-pill & horizontal row-actions rules exist
    for (const sel of [".btn-xs", ".tag,", ".tag-violet", ".filter-pill", ".row-actions", ".table-wrap", ".empty-state", ".kpi-lbl"]) {
      assert.ok(componentsCss.includes(sel), `styles/components.css must define ${sel}`);
    }
    // 2) Resources slide-over backdrop, compact 6-up KPI strip, styled inputs & blast card rules exist
    for (const sel of ["#resHubKpiStrip", ".res-search-input", ".res-dossier-backdrop", ".res-blast-card", ".res-blast-rows"]) {
      assert.ok(tasksCss.includes(sel), `styles/view-tasks-eco.css must define ${sel}`);
    }
    // 3) Portfolio Sequencer KPIs, 2-col body grid & token-driven SVG classes exist
    for (const sel of [".pat-seq-kpis", ".pat-seq-body-grid", ".pat-seq-area.is-surplus", ".pat-seq-curve.is-surplus", ".pat-seq-zero-line", ".pat-seq-axis-lbl"]) {
      assert.ok(knowledgeCss.includes(sel), `styles/view-knowledge.css must define ${sel}`);
    }
    // 4) Constraint filter bar target size >= 24px
    assert.match(shellCss, /\.cfb-val-pill\s*\{[^}]*min-block-size:\s*24px;/s, ".cfb-val-pill must enforce >= 24px target height");
    assert.match(shellCss, /\.constraint-slider\s*\{[^}]*min-block-size:\s*24px;/s, ".constraint-slider must enforce >= 24px target height");

    // 5) Zero double-prefix strings or sample typo
    const knowSrc = readAppFile("knowledge_ui.js");
    assert.ok(!knowSrc.includes("+ From Circuit Template"), "knowledge_ui.js must not duplicate + prefix on template button");
    assert.ok(!knowSrc.includes("Wire Flow -&gt;"), "knowledge_ui.js must not duplicate arrow suffix on Wire Flow button");
    const sampleSeed = readAppFile("data/sample_decision_seed.json");
    assert.ok(!sampleSeed.includes("recovery recovery"), "sample_decision_seed.json must not contain duplicate 'recovery recovery'");

    // 6) Closing #kgNodeDrawer or switching mode dismisses #kgFloatingActionBar cleanly
    const sb = createSandbox({
      fetchHandler: async () => ({ ok: true, status: 200, json: async () => ({ ok: true, jobs: [], workers: [] }) }),
    });
    runScripts(sb, ["icons.js", "spline.js", "engine.js", "circuit_graph.js", "decision_ui.js", "knowledge_ui.js", "resources.js", "queue_ui.js"]);
    sb.VentureEngine.configureMeta(meta);
    const ctx = makeSampleDecisionContext(sb, {
      entities: [{ id: "ent-u-1", name: "Alpha 3PL", role: "Supply Chain Manager", status: "Active", capabilities: [{ id: "cap-1", name: "Kitting", kind: "provides", category: "ops" }] }],
      stageAssignments: [{ id: "sa-u-1", ideaId: "opp-1", stage: "fulfillment", assigneeType: "entity", assigneeId: "ent-u-1", roleInStage: "3PL" }],
    });
    sb.VentureKnowledgeUI.renderPatternsView(ctx, {});
    const patEl = sb.document.getElementById("patternsViewHost");
    const mirrorNode = patEl.querySelector('.kg-semantic-mirror .kg-node[data-kg-key="entity:ent-u-1"]');
    assert.ok(mirrorNode, "Mirror node must render for entity:ent-u-1");
    mirrorNode.click();
    assert.equal(patEl.querySelector("#kgFloatingActionBar").hidden, false, "Selecting node opens #kgFloatingActionBar");
    assert.equal(patEl.querySelector("#kgNodeDrawer").hidden, false, "Selecting node opens #kgNodeDrawer");
    patEl.querySelector("#kgNodeDrawerCloseBtn").click();
    assert.equal(patEl.querySelector("#kgNodeDrawer").hidden, true, "Closing drawer hides #kgNodeDrawer");
    assert.equal(patEl.querySelector("#kgFloatingActionBar").hidden, true, "Closing drawer must also dismiss #kgFloatingActionBar");

    // Re-select then switch mode -> floating action bar clears
    patEl.querySelector('.kg-semantic-mirror .kg-node[data-kg-key="entity:ent-u-1"]').click();
    assert.equal(patEl.querySelector("#kgFloatingActionBar").hidden, false);
    patEl.querySelector("#kgModeConstellationBtn").click();
    assert.equal(patEl.querySelector("#kgFloatingActionBar").hidden, true, "Switching canvas mode must clear stale #kgFloatingActionBar");

    // 7) Embedded Kill Tree omits redundant Open Full Dossier link
    const sampleOppId = ctx.state.candidates[0].id;
    const standaloneKt = sb.VentureDecisionUI.renderAssumptionKillTreeHtml(ctx, sampleOppId);
    const embeddedKt = sb.VentureDecisionUI.renderAssumptionKillTreeHtml(ctx, sampleOppId, { embeddedInDossier: true });
    assert.ok(standaloneKt.includes("data-kt-open-dossier"), "Standalone Kill Tree keeps Open Full Dossier link");
    assert.ok(!embeddedKt.includes("data-kt-open-dossier"), "Embedded Idea Detail Kill Tree omits redundant Open Full Dossier link");

    // 8) Resources Dossier renders backdrop alongside #resDrilldownPanel
    sb.VentureResources.renderResources(ctx, { selectedUnitKey: "entity:ent-u-1" });
    const resEl = sb.document.getElementById("resourcesRoot");
    assert.ok(resEl.querySelector("#resDrilldownBackdrop"), "Resources Dossier must render #resDrilldownBackdrop");
    assert.ok(resEl.querySelector("#resDrilldownPanel"), "Resources Dossier must render #resDrilldownPanel");
    resEl.querySelector("#resDrilldownBackdrop").click();
    assert.equal(resEl.querySelector("#resDrilldownPanel"), null, "Clicking #resDrilldownBackdrop must close the Unit Dossier");

    // 9) #/queue renders synchronously before async /api/research/workers fetch resolves (no blank flash)
    let resolveDelayedFetch;
    const sbQueue = createSandbox({
      fetchHandler: () => new Promise((resolve) => {
        resolveDelayedFetch = () => resolve({ ok: true, status: 200, json: async () => ({ ok: true, jobs: [], workers: [] }) });
      }),
    });
    runScripts(sbQueue, ["icons.js", "spline.js", "engine.js", "decision_ui.js", "queue_ui.js"]);
    sbQueue.VentureEngine.configureMeta(meta);
    const qCtx = makeSampleDecisionContext(sbQueue);
    const pendingRender = sbQueue.VentureQueueUI.renderQueueView(qCtx, {});
    const qHost = sbQueue.document.getElementById("queueViewHost");
    assert.ok(qHost.querySelector("#queueViewHeading"), "#/queue must paint #queueViewHeading synchronously before network fetch resolves");
    if (resolveDelayedFetch) resolveDelayedFetch();
    await pendingRender;
  });

  // --------------------------------------------------------------------------
  // 43. Reviewer Feedback Polish Regressions (Clustering Units, CCC SVG & Track BoM, Docked Action Bar, Humanized Hops, Scroll UX)
  // --------------------------------------------------------------------------
  await runTest("43. Reviewer Feedback Polish: Clustering units, CCC SVG & track BoM, docked bar, humanized hops & scroll UX", () => {
    const tasksCss = readAppFile("styles/view-tasks-eco.css");
    const knowledgeCss = readAppFile("styles/view-knowledge.css");
    const circuitGraphSrc = readAppFile("circuit_graph.js");

    // 1) Unit Dossier stacks idea title vertically above multi-stage badge; action bar is non-wrapping docked strip
    assert.match(tasksCss, /\.res-idea-timeline-head\s*\{[^}]*flex-direction:\s*column;/s, ".res-idea-timeline-head must stack vertically");
    assert.match(knowledgeCss, /\.kg-floating-pill-bar\s*\{[^}]*flex-wrap:\s*nowrap;/s, ".kg-floating-pill-bar must enforce single-row nowrap");
    assert.ok(circuitGraphSrc.includes("userZoomingEnabled: false"), "circuit_graph.js must disable bare-wheel zoom so page scrolls naturally");
    assert.ok(circuitGraphSrc.includes("function _layoutCircuitLandscapeGrid"), "circuit_graph.js must implement landscape grid packer for Circuit Flow");

    // 2) Load sample_decision_seed.json into DOM sandbox and test Patterns, Resources, and Idea Detail
    const sampleSeed = JSON.parse(readAppFile("data/sample_decision_seed.json"));
    const sb = createSandbox();
    runScripts(sb, ["icons.js", "spline.js", "engine.js", "circuit_graph.js", "idea_detail.js", "decision_ui.js", "knowledge_ui.js", "resources.js"]);
    sb.VentureEngine.configureMeta(meta);

    const ctx = makeSampleDecisionContext(sb, {
      candidates: sampleSeed.candidates,
      entities: sampleSeed.entities,
      resources: sampleSeed.resources,
      equivalenceClasses: sampleSeed.equivalenceClasses,
      stageAssignments: sampleSeed.stageAssignments,
      circuitFlows: sampleSeed.circuitFlows,
      thoughts: sampleSeed.thoughts || [],
      selfGraph: sampleSeed.selfGraph,
    });
    const fullResGraph = sb.VentureEngine.buildResourceIntelligence(ctx.state);
    ctx.resourceGraph = fullResGraph;
    // Simulate older/partial patterns payload missing resourceIntelligence.units -> must still show 20 Units & clickable links via fallback!
    ctx.patterns = {
      ...(ctx.patterns || {}),
      resourceIntelligence: {
        summaryKpis: fullResGraph.summaryKpis,
        clustersByCategory: fullResGraph.clustersByCategory,
        spofAlerts: fullResGraph.spofAlerts,
      },
    };

    sb.VentureKnowledgeUI.renderPatternsView(ctx, {});
    const patHost = sb.document.getElementById("patternsViewHost");

    // Clustering Studio badge & clickable unit links
    const studioEl = patHost.querySelector("#patResourceClusterStudio");
    assert.ok(studioEl, "Clustering Studio must render");
    assert.ok(!studioEl.innerHTML.includes(">0 Units<"), "Clustering Studio must never display stale 0 Units");
    assert.match(studioEl.innerHTML, new RegExp(`>${fullResGraph.units.length} Units<`), "Clustering Studio must show exact unit count");
    assert.ok(studioEl.querySelectorAll('.res-pat-cluster-box a[href^="#/resources/"]').length >= 6, "Cluster cards must render clickable unit links");

    // Docked #kgFloatingActionBar precedes #kgCyContainer in DOM order
    const viewport = patHost.querySelector(".kg-stage-viewport");
    const vpKids = Array.from(viewport.children);
    const barIdx = vpKids.findIndex((el) => el.id === "kgFloatingActionBar");
    const cyIdx = vpKids.findIndex((el) => el.id === "kgCyContainer");
    assert.ok(barIdx >= 0 && cyIdx >= 0 && barIdx < cyIdx, "#kgFloatingActionBar must precede #kgCyContainer as docked top bar");

    // Sequencer jump pill opens #patSequencePlannerDrawer
    const seqJumpBtn = patHost.querySelector("#kgJumpSequencerBtn");
    assert.ok(seqJumpBtn, "#/patterns must render #kgJumpSequencerBtn");
    seqJumpBtn.click();
    assert.equal(patHost.querySelector("#patSequencePlannerDrawer").open, true, "Clicking #kgJumpSequencerBtn must open #patSequencePlannerDrawer");

    // 3) Idea Detail (SaaS/AI opp-dental-denials): Direct Infra/API label + full-width 840x132 CCC SVG
    const dentalOpp = sampleSeed.candidates.find((c) => c.id === "opp-dental-denials");
    assert.ok(dentalOpp, "Sample seed must contain opp-dental-denials");
    sb.VentureIdeaDetail.renderIdeaDetail(ctx, dentalOpp.id, {});
    const detHost = sb.document.getElementById("ideaDetailRoot");
    assert.ok(detHost.innerHTML.includes("Direct Infra/API"), "SaaS/AI idea circuit table must use track-aware Direct Infra/API label");
    assert.ok(!detHost.innerHTML.includes("Direct BoM"), "SaaS/AI idea must not display hardcoded Direct BoM");
    const cccSvg = detHost.querySelector("svg.det-ccc-svg");
    assert.ok(cccSvg, "Idea Detail must render svg.det-ccc-svg");
    assert.equal(cccSvg.getAttribute("viewBox"), "0 0 840 132", "90-day CCC SVG must use full-width 840x132 viewBox");
    assert.ok(cccSvg.innerHTML.includes("D15") && cccSvg.innerHTML.includes("D75"), "90-day CCC SVG must include 15-day axis ticks");

    // 4) Resources Hub Reuse & Correlation Radar: zero raw enum codes or raw node keys
    sb.VentureResources.renderResources(ctx, { subTab: "reuse" });
    const resHost = sb.document.getElementById("resourcesRoot");
    assert.ok(!resHost.innerHTML.includes("NO_CORE_BUILD"), "Resources Radar must humanize NO_CORE_BUILD");
    assert.ok(!resHost.innerHTML.includes("(entity:"), "Resources Radar must not leak raw (entity:...) IDs");
  });

  // ── 44. Entity Modal: Above-the-Fold Cap/Need Builder, Clean Placeholders & Sticky Footers ──
  await runTest("44. Entity modal: above-the-fold Cap/Need builder, clean placeholders & sticky dialog footers", async () => {
    const html = fs.readFileSync(path.join(APP_DIR, "index.html"), "utf8");
    const overlayCss = fs.readFileSync(path.join(APP_DIR, "styles", "overlays-motion.css"), "utf8");
    assert.ok(/\.modal-form\s+\.dialog-actions\s*\{[^}]*position:\s*sticky[^}]*bottom:\s*0/s.test(overlayCss), ".modal-form .dialog-actions must be sticky at bottom: 0 across all dialogs");
    assert.ok(html.includes('id="entCapNeedBuilder"'), "Entity dialog must render #entCapNeedBuilder above the fold");
    assert.ok(html.includes('id="entAddCapBtn"') && html.includes('id="entAddNeedBtn"'), "Entity dialog must render inline + Add buttons for capabilities & needs");
    const capPos = html.indexOf('id="entCapNeedBuilder"');
    const advPos = html.indexOf('id="entAdvancedDrawer"');
    assert.ok(capPos > 0 && advPos > capPos, "#entCapNeedBuilder must appear ABOVE #entAdvancedDrawer");
    const sb = createSandbox();
    loadScript(sb, "icons.js");
    loadScript(sb, "engine.js");
    const appSrc = fs.readFileSync(path.join(APP_DIR, "app.js"), "utf8");
    assert.ok(!appSrc.includes(': "1–10 pcs"'), 'openEntityModal must not pre-fill literal "1–10 pcs" into #entMoq');
    assert.ok(!appSrc.includes('document.getElementById("entLocation").value = existing ? existing.location : "Remote / Global"'), "openEntityModal must not pre-fill literal 'Remote / Global'");
  });

  // ── 45. 3-State (+ Empty) Swap Pool Health Badges (No False-Green Unused Single-Source) ──
  await runTest("45. 3-state swap pool health badges in Resources Hub (SPOF / Single-Source / Empty / Redundant)", async () => {
    const sb = createSandbox();
    loadScript(sb, "icons.js");
    loadScript(sb, "engine.js");
    loadScript(sb, "resources.js");
    const ctx = buildMockCtx(sb, {
      state: {
        candidates: [{ id: "opp-a", name: "Active Venture", oppStatus: "exploring", econ: { sellPrice: 200 } }],
        entities: [
          { id: "ent-1", name: "Vendor One", role: "Supplier" },
          { id: "ent-2", name: "Vendor Two", role: "Supplier" },
          { id: "ent-3", name: "Field Installer Solo", role: "Service Provider" },
        ],
        resources: [],
        equivalenceClasses: [
          { id: "eq-spof", name: "Active Single Pool", domainKind: "provider", members: [{ memberType: "entity", memberId: "ent-1" }] },
          { id: "eq-unused", name: "Unused Single Pool", domainKind: "provider", members: [{ memberType: "entity", memberId: "ent-3" }] },
          { id: "eq-empty", name: "Empty Pool", domainKind: "provider", members: [] },
          { id: "eq-red", name: "Redundant Pool", domainKind: "provider", members: [{ memberType: "entity", memberId: "ent-1" }, { memberType: "entity", memberId: "ent-2" }] },
        ],
        stageAssignments: [
          { id: "sa-1", ideaId: "opp-a", stage: "build", assigneeType: "entity", assigneeId: "ent-1", equivalenceClassId: "eq-spof" },
        ],
      },
    });
    sb.VentureResources.renderResources(ctx, { hubTab: "pools" });
    const resHost = sb.document.getElementById("resourcesRoot");
    assert.ok(resHost.innerHTML.includes('data-pool-health-badge="spof">SPOF Risk<'), "Active 1-member pool must render crimson SPOF Risk");
    assert.ok(resHost.innerHTML.includes('data-pool-health-badge="single_unused">Single-Source (0 Ideas)<'), "Unused 1-member pool must render amber Single-Source (0 Ideas), never false-green Redundant");
    assert.ok(resHost.innerHTML.includes('data-pool-health-badge="empty">Empty Pool<'), "0-member pool must render Empty Pool");
    assert.ok(resHost.innerHTML.includes('data-pool-health-badge="redundant">Redundant<'), "2+-member pool must render emerald Redundant");
  });

  // ── 46. Unified Searchable Multi-Select Picker (#/thoughts 30+ items & #/patterns Derive from Nodes) ──
  await runTest("46. Searchable multi-select picker in #/thoughts (no 24-item cutoff) and #/patterns Derive from Nodes modal", async () => {
    const sb = createSandbox();
    loadScript(sb, "icons.js");
    loadScript(sb, "engine.js");
    loadScript(sb, "circuit_graph.js");
    loadScript(sb, "knowledge_ui.js");

    // Mount lightweight test version of AiboMultiPicker (verifying integration contract)
    const entities = Array.from({ length: 32 }, (_, i) => ({
      id: `ent-p-${i + 1}`,
      name: i === 31 ? "Zeta Precision Sensors" : `Vendor Unit ${i + 1}`,
      role: "Supplier",
    }));
    const derivedCalls = [];
    const ctx = buildMockCtx(sb, {
      state: {
        candidates: [{ id: "opp-sub", name: "Core Telemetry Sub-Idea", oppStatus: "exploring", outputCapability: "Core Telemetry" }],
        entities,
        resources: [],
        equivalenceClasses: [],
        thoughts: [],
        ideaLinks: [],
      },
      extra: {
        deriveIdeaFromNodes: async (payload) => {
          derivedCalls.push(payload);
          return { ok: true, ideaId: "opp-derived-1", idea: { id: "opp-derived-1", name: payload.title } };
        },
        mountMultiPicker: (container, cfg) => {
          const sel = new Set(cfg.selectedKeys || []);
          container.innerHTML = `<div class="aibo-picker"><input type="search" id="${cfg.searchId || ""}" class="aibo-picker-search" /><div class="aibo-picker-list">${(cfg.items || []).map((it) => `<label class="aibo-picker-opt"><input type="checkbox" name="${cfg.inputName || "pick"}" value="${it.key}" ${sel.has(it.key) ? "checked" : ""} /><span>${it.label}</span></label>`).join("")}</div></div>`;
          container.querySelectorAll('input[type="checkbox"]').forEach((chk) => {
            chk.addEventListener("change", () => {
              if (chk.checked) sel.add(chk.value);
              else sel.delete(chk.value);
              cfg.onChange?.([...sel]);
            });
          });
          const api = { getSelectedKeys: () => [...sel] };
          container._aiboPicker = api;
          return api;
        },
      },
    });
    sb.VentureKnowledgeUI.renderThoughtsView(ctx, {});
    const thHost = sb.document.getElementById("thoughtsViewHost");
    const thSearch = thHost.querySelector("#thResPickerSearch");
    assert.ok(thSearch, "#/thoughts composer must render searchable #thResPickerSearch");
    assert.ok(thHost.innerHTML.includes("Zeta Precision Sensors"), "32nd (newest) participant must be visible and searchable with zero 24-chip truncation");

    sb.VentureKnowledgeUI.renderPatternsView(ctx, {});
    const patHost = sb.document.getElementById("patternsViewHost");
    const drvBtn = patHost.querySelector("#kgDeriveNodesBtn");
    assert.ok(drvBtn, "#/patterns must render #kgDeriveNodesBtn");
    drvBtn.click();
    const drvDlg = sb.document.getElementById("deriveNodesDialog");
    assert.ok(drvDlg && drvDlg.open, "Clicking #kgDeriveNodesBtn must open #deriveNodesDialog");
    const chk = drvDlg.querySelector('input[value="entity:ent-p-32"]');
    assert.ok(chk, "#deriveNodesDialog must include 32nd entity in searchable picker");
    chk.checked = true;
    chk.dispatchEvent(new MockEvent("change", { bubbles: true }));
    sb.document.getElementById("deriveTitleInput").value = "Composed Sensor Stack";
    sb.document.getElementById("deriveNodesForm").dispatchEvent(new MockEvent("submit", { bubbles: true, cancelable: true }));
    await new Promise((r) => setImmediate(r));
    assert.equal(derivedCalls.length, 1);
    assert.equal(derivedCalls[0].title, "Composed Sensor Stack");
    assert.ok(derivedCalls[0].nodeKeys.includes("entity:ent-p-32"));
  });

  // ── 47. Multi-Currency Self-Graph Modal & Native Conversion (EUR / JPY / USD via Intl) ──
  await runTest("47. Multi-currency Self-Graph modal converts display currency <-> canonical USD cleanly", async () => {
    const sb = createSandbox();
    loadScript(sb, "icons.js");
    loadScript(sb, "engine.js");
    loadScript(sb, "decision_ui.js");
    let savedPayload = null;
    const ctx = buildMockCtx(sb, {
      state: {
        selfGraph: { capitalCeiling: 24000, runwayMonths: 24, weeklyHoursAvailable: 18, paybackHorizonDays: 45, riskTolerance: "balanced", currencyCode: "EUR", fxRateToUsd: 0.92 },
      },
      extra: {
        currencyCode: "EUR",
        currencySymbol: "€",
        fxRateToUsd: 0.92,
        getSupportedCurrencies: () => ({
          presets: [
            { code: "USD", symbol: "$", label: "US Dollar", locale: "en-US", defaultFxToUsd: 1, isPreset: true },
            { code: "EUR", symbol: "€", label: "Euro", locale: "de-DE", defaultFxToUsd: 0.92, isPreset: true },
            { code: "JPY", symbol: "¥", label: "Japanese Yen", locale: "ja-JP", defaultFxToUsd: 150, isPreset: true },
          ],
          others: [],
          all: [
            { code: "USD", symbol: "$", label: "US Dollar", locale: "en-US", defaultFxToUsd: 1, isPreset: true },
            { code: "EUR", symbol: "€", label: "Euro", locale: "de-DE", defaultFxToUsd: 0.92, isPreset: true },
            { code: "JPY", symbol: "¥", label: "Japanese Yen", locale: "ja-JP", defaultFxToUsd: 150, isPreset: true },
          ],
        }),
      },
    });
    sb.VentureDecisionUI.syncFilterStateFromSelfGraph(ctx.state.selfGraph);
    sb.VentureDecisionUI.openSelfGraphModal(ctx, {
      onSaveSelfGraph: async (p) => { savedPayload = p; },
    });
    assert.equal(sb.document.getElementById("sgCurrencyCode").value, "EUR");
    assert.equal(Number(sb.document.getElementById("sgCap").value), Math.round(24000 * 0.92));
    // Switch to JPY (150) -> enter 3,000,000 JPY -> saves canonical $20,000 USD!
    sb.document.getElementById("sgCurrencyCode").value = "JPY";
    sb.document.getElementById("sgCurrencyCode").onchange();
    assert.equal(Number(sb.document.getElementById("sgFxRate").value), 150);
    sb.document.getElementById("sgCap").value = "3000000";
    sb.document.getElementById("selfGraphForm").dispatchEvent(new MockEvent("submit", { bubbles: true, cancelable: true }));
    await new Promise((r) => setImmediate(r));
    assert.ok(savedPayload, "Submitting #selfGraphForm must invoke onSaveSelfGraph");
    assert.equal(savedPayload.currencyCode, "JPY");
    assert.equal(savedPayload.fxRateToUsd, 150);
    assert.equal(savedPayload.capitalCeiling, 20000, "3,000,000 JPY @ 150 must persist as canonical 20000 USD");
  });

  // ── 48. Idea Detail: INTERNAL_DEMAND_SATISFIED, BOM Mode Toggle & Equipment 1-Click Convert ──
  await runTest("48. Idea Detail renders INTERNAL_DEMAND_SATISFIED, BOM mode toggle & 1-click Convert to Capital Flow", async () => {
    const sb = createSandbox();
    loadScript(sb, "icons.js");
    loadScript(sb, "engine.js");
    loadScript(sb, "idea_detail.js");

    const bomModeCalls = [];
    const wireCalls = [];
    const coreCand = {
      id: "opp-core-1",
      name: "MetricCore Telemetry Box",
      track: "Hybrid HW/SW System",
      oppStatus: "exploring",
      outputCapability: "IP65 Telemetry Core",
      outputDomain: "physical",
      econ: { sellPrice: 0, landedBom: 55, capex: 1200, targetMonthlyUnits: 20, bomCostMode: "additive" },
    };
    const vertCand = {
      id: "opp-vert-1",
      name: "ColdChain MedLab",
      track: "Hybrid HW/SW System",
      oppStatus: "exploring",
      econ: { sellPrice: 240, landedBom: 20, capex: 1000, targetMonthlyUnits: 20 },
    };
    const ctx = buildMockCtx(sb, {
      state: {
        candidates: [coreCand, vertCand],
        entities: [
          { id: "ent-smt", name: "Metro SMT", role: "Supplier", leadTimeDays: 7 },
          { id: "ent-buy", name: "Alpine Clinics", role: "Buyer", leadTimeDays: 2 },
        ],
        resources: [
          { id: "res-jig", name: "Calibration Jig", category: "equipment", resourceDomain: "physical", unitCost: 450, isStandalone: true },
        ],
        stageAssignments: [
          { id: "sa-1", ideaId: "opp-core-1", stage: "sourcing", assigneeType: "entity", assigneeId: "ent-smt", sequenceStep: 1 },
          { id: "sa-2", ideaId: "opp-vert-1", stage: "build", assigneeType: "idea", assigneeId: "opp-core-1", sequenceStep: 2 },
          { id: "sa-3", ideaId: "opp-vert-1", stage: "distribution", assigneeType: "entity", assigneeId: "ent-buy", sequenceStep: 5 },
        ],
        circuitFlows: [
          { id: "cf-smt", ideaId: "opp-core-1", fromNodeType: "entity", fromNodeId: "ent-smt", toNodeType: "idea", toNodeId: "opp-core-1", flowType: "material", stage: "sourcing", unitValueUsd: 40, latencyDays: 7 },
          { id: "cf-jig", ideaId: "opp-core-1", fromNodeType: "resource", fromNodeId: "res-jig", toNodeType: "idea", toNodeId: "opp-core-1", flowType: "material", stage: "prototype", unitValueUsd: 450, latencyDays: 2 },
          { id: "cf-rev", ideaId: "opp-vert-1", fromNodeType: "idea", fromNodeId: "opp-vert-1", toNodeType: "entity", toNodeId: "ent-buy", flowType: "revenue", stage: "distribution", unitValueUsd: 240, latencyDays: 2 },
        ],
      },
      extra: {
        setIdeaBomCostMode: async (id, mode) => { bomModeCalls.push({ id, mode }); return { ok: true }; },
        wireCircuitFlow: async (payload) => { wireCalls.push(payload); return { ok: true }; },
      },
    });
    sb.VentureIdeaDetail.renderIdeaDetail(ctx, "opp-core-1");
    const detHost = sb.document.getElementById("ideaDetailRoot");
    assert.ok(detHost.innerHTML.includes("Feeds: ColdChain MedLab"), "Internal enabler must display clickable downstream consumer chip");
    assert.ok(detHost.querySelector("#detBomModeBar"), "Idea Detail must render #detBomModeBar");
    assert.ok(detHost.querySelector("#detBomDoubleCountBanner"), "Additive mode with explicit flows must render #detBomDoubleCountBanner");
    const convBtn = detHost.querySelector('[data-det-convert-cap-flow="cf-jig"]');
    assert.ok(convBtn, "Equipment material flow must render 1-click Convert to Capital Flow button");
    convBtn.click();
    await new Promise((r) => setImmediate(r));
    assert.equal(wireCalls.length, 1);
    assert.equal(wireCalls[0].flowType, "capital");
    assert.equal(wireCalls[0].billingCadence, "one_time");

    detHost.querySelector('[data-det-bom-mode="replace"]').click();
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(bomModeCalls, [{ id: "opp-core-1", mode: "replace" }]);
  });

  // ── 49. #/queue Flicker-Free Auto-Pilot Save, Humanized Alerts & Workspace Evidence Linking ──
  await runTest("49. #/queue: flicker-free Auto-Pilot save, humanized alert titles & Workspace Evidence Link-to-Idea flow", async () => {
    const sb = createSandbox();
    loadScript(sb, "icons.js");
    loadScript(sb, "engine.js");
    loadScript(sb, "queue_ui.js");

    const linkedCalls = [];
    sb.fetch = async (url, init) => {
      if (String(url).includes("/api/research/autopilot") && init?.method === "PUT") {
        const body = JSON.parse(init.body || "{}");
        return { ok: true, json: async () => ({ ok: true, autopilotConfig: { enabled: true, ...body } }) };
      }
      if (String(url).includes("/api/research/queue")) {
        return {
          ok: true,
          json: async () => ({
            ok: true,
            jobs: [],
            summary: { active: 0, completed: 1, failed: 0, deadLetter: 0, byRunner: { gemini_app: 0, antigravity: 0, any: 0 }, todayTotal: 1, todayAntigravity: 1 },
            unreadAlerts: [{ id: "al-1", jobId: "job-1", severity: "medium", code: "VERIFIED_FINDING", opportunityId: "opp-xyz-1", title: "opp-xyz-1 updated", message: "Verified pricing for opp-xyz-1" }],
            autopilotConfig: { enabled: false, defaultTargetRunner: "gemini_app", maxJobsPerDay: 12, maxAntigravityJobsPerDay: 3, maxChainDepth: 2 },
          }),
        };
      }
      return { ok: true, json: async () => ({ ok: true, automation: { mcpRegistered: true, sidecar: { installed: true }, binaries: { agy: true } } }) };
    };

    const ctx = buildMockCtx(sb, {
      state: {
        candidates: [{ id: "opp-xyz-1", name: "Cold-Room Telemetry Unit", oppStatus: "exploring" }],
        evidenceLedger: [
          { id: "ev-ws-1", opportunityId: "__workspace__", scope: "workspace", claim: "Radio type approval required for cellular hardware", category: "regulatory", confidence: "Verified", riskWeight: 5 },
        ],
      },
      extra: {
        linkEvidenceToOpportunities: async (evId, oppIds) => { linkedCalls.push({ evId, oppIds }); return { ok: true }; },
        mountMultiPicker: (container, cfg) => {
          const sel = new Set(cfg.selectedKeys || []);
          container.innerHTML = (cfg.items || []).map((it) => `<label><input type="checkbox" value="${it.key}" />${it.label}</label>`).join("");
          container.querySelectorAll("input").forEach((inp) => inp.addEventListener("change", () => { if (inp.checked) sel.add(inp.value); else sel.delete(inp.value); }));
          container._aiboPicker = { getSelectedKeys: () => [...sel] };
          return container._aiboPicker;
        },
      },
    });

    await sb.VentureQueueUI.renderQueueView(ctx, {});
    const qHost = sb.document.getElementById("queueViewHost");
    assert.ok(qHost.innerHTML.includes("Cold-Room Telemetry Unit"), "Queue alerts must humanize opp-xyz-1 to its readable idea title");
    assert.ok(!qHost.querySelector(".rq-alert-row").innerHTML.includes(">opp-xyz-1<"), "Alert row must not display raw opp-xyz-1 ID");

    // Workspace evidence panel + Link to Idea(s)
    const wsPanel = qHost.querySelector("#rqWorkspaceEvidencePanel");
    assert.ok(wsPanel, "#/queue must render #rqWorkspaceEvidencePanel for __workspace__ evidence atoms");
    wsPanel.querySelector('[data-rq-ev-link-toggle="ev-ws-1"]').click();
    const evChk = wsPanel.querySelector('[data-rq-ev-picker="ev-ws-1"] input');
    evChk.checked = true;
    evChk.dispatchEvent(new MockEvent("change", { bubbles: true }));
    wsPanel.querySelector('[data-rq-ev-link-save="ev-ws-1"]').click();
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(linkedCalls, [{ evId: "ev-ws-1", oppIds: ["opp-xyz-1"] }]);

    // Flicker-free Auto-Pilot save: immediately paints saved values without reverting to gemini_app / 12 / 3
    qHost.querySelector("#rqAutopilotSettingsBtn").click();
    await new Promise((r) => setImmediate(r));
    qHost.querySelector("#apDefaultRunner").value = "antigravity";
    qHost.querySelector("#apMaxDay").value = "20";
    qHost.querySelector("#apMaxAgyDay").value = "12";
    qHost.querySelector("#rqAutopilotForm").dispatchEvent(new MockEvent("submit", { bubbles: true, cancelable: true }));
    await new Promise((r) => setImmediate(r));
    assert.equal(qHost.querySelector("#apDefaultRunner").value, "antigravity", "Default runner must remain antigravity immediately after save (zero revert flicker)");
    assert.equal(qHost.querySelector("#apMaxDay").value, "20");
    assert.equal(qHost.querySelector("#apMaxAgyDay").value, "12");
  });

  // ── 50. #/patterns Scope Filter (Active Circuits vs All Nodes on 50-node workspace) ──
  await runTest("50. #/patterns scope filter hides unlinked bench singletons on dense 50-node workspace", async () => {
    const sb = createSandbox();
    loadScript(sb, "icons.js");
    loadScript(sb, "engine.js");
    loadScript(sb, "circuit_graph.js");
    loadScript(sb, "knowledge_ui.js");

    const entities = [
      { id: "ent-active-s", name: "Active Supplier", role: "Supplier" },
      { id: "ent-active-b", name: "Active Buyer", role: "Buyer" },
      ...Array.from({ length: 44 }, (_, i) => ({ id: `ent-bench-${i}`, name: `Bench Unit ${i}`, role: "Supplier" })),
    ];
    const ctx = buildMockCtx(sb, {
      state: {
        candidates: [{ id: "opp-1", name: "Active Circuit", oppStatus: "exploring", econ: { sellPrice: 200, landedBom: 40 } }],
        entities,
        resources: [],
        equivalenceClasses: [],
        stageAssignments: [
          { id: "sa-1", ideaId: "opp-1", stage: "sourcing", assigneeType: "entity", assigneeId: "ent-active-s" },
          { id: "sa-2", ideaId: "opp-1", stage: "distribution", assigneeType: "entity", assigneeId: "ent-active-b" },
        ],
        circuitFlows: [
          { id: "cf-1", ideaId: "opp-1", fromNodeType: "entity", fromNodeId: "ent-active-s", toNodeType: "idea", toNodeId: "opp-1", flowType: "material", unitValueUsd: 40 },
          { id: "cf-2", ideaId: "opp-1", fromNodeType: "idea", fromNodeId: "opp-1", toNodeType: "entity", toNodeId: "ent-active-b", flowType: "revenue", unitValueUsd: 200 },
        ],
      },
    });
    sb.VentureKnowledgeUI.renderPatternsView(ctx, {});
    const patHost = sb.document.getElementById("patternsViewHost");
    const scopeSel = patHost.querySelector("#kgScopeSelect");
    assert.ok(scopeSel, "#/patterns circuit mode must render #kgScopeSelect");
    assert.equal(scopeSel.value, "active_circuits", "Dense 47-node workspace must default to active_circuits scope");
    const activeNodesCount = patHost.querySelectorAll(".kg-semantic-mirror .kg-node").length;
    assert.equal(activeNodesCount, 3, "Active Circuits scope must hide 44 unlinked bench nodes");
    scopeSel.value = "all";
    scopeSel.dispatchEvent(new MockEvent("change", { bubbles: true }));
    const allNodesCount = patHost.querySelectorAll(".kg-semantic-mirror .kg-node").length;
    assert.equal(allNodesCount, 47, "Switching #kgScopeSelect to 'all' must show all 47 nodes");
  });

  // ── 51. Overview Anti-Goals #5+ Expandable Pill & Zero Hardcoded Colors Outside tokens.css ──
  await runTest("51. Overview anti-goals #5+ pill contract & zero hardcoded hex/rgba outside styles/tokens.css", async () => {
    const appSrc = fs.readFileSync(path.join(APP_DIR, "app.js"), "utf8");
    assert.ok(appSrc.includes("dashAntiGoalsMoreBtn"), "app.js must render interactive #dashAntiGoalsMoreBtn for anti-goals #5+");
    const stylesDir = path.join(APP_DIR, "styles");
    const colorPattern = /(#[0-9a-fA-F]{3,8}\b|rgba?\s*\()/;
    for (const fn of fs.readdirSync(stylesDir)) {
      if (!fn.endsWith(".css") || fn === "tokens.css") continue;
      const body = fs.readFileSync(path.join(stylesDir, fn), "utf8");
      const lines = body.split("\n");
      lines.forEach((line, idx) => {
        const clean = line.replace(/\/\*.*?\*\//g, "");
        assert.ok(!colorPattern.test(clean), `Hardcoded color literal forbidden outside tokens.css: styles/${fn}:${idx + 1}: ${line.trim()}`);
      });
    }
  });

  console.log(JSON.stringify({
    ok: true,
    testsPassed: results.length,
    tests: results.map((r) => r.name),
  }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
