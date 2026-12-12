// A small DOM for tests that care about node identity (which nodes survive an update). Only what the dashboard's
// in-place updaters use: a tree of elements with className, dataset, textContent, value and simple selectors
// (tag, .class, [data-x="y"], descendant and comma lists). fake-dom.js is the text-only stand-in.

class Node {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.nodeType = 1;
    this.children = [];
    this.parentElement = null;
    this.className = '';
    this.dataset = {};
    this.attrs = {};
    this.listeners = {};
    this.value = '';
    this.checked = false;
    this.own = '';
  }

  get classList() {
    const all = () => this.className.split(/\s+/).filter(Boolean);
    return {
      add: (c) => { if (!all().includes(c)) this.className = [...all(), c].join(' '); },
      remove: (c) => { this.className = all().filter((x) => x !== c).join(' '); },
      contains: (c) => all().includes(c),
    };
  }

  get textContent() { return this.own + this.children.map((c) => c.textContent).join(''); }

  set textContent(v) {
    for (const c of this.children) c.parentElement = null;
    this.children = [];
    this.own = String(v);
  }

  get firstElementChild() { return this.children[0] || null; }

  get isConnected() { return this.parentElement ? this.parentElement.isConnected : !!this.isRoot; }

  appendChild(node) { return this.insertBefore(node, null); }

  insertBefore(node, ref) {
    node.remove();
    const at = ref ? this.children.indexOf(ref) : this.children.length;
    this.children.splice(at, 0, node);
    node.parentElement = this;
    return node;
  }

  remove() {
    if (!this.parentElement) return;
    this.parentElement.children.splice(this.parentElement.children.indexOf(this), 1);
    this.parentElement = null;
  }

  replaceWith(node) {
    this.parentElement.insertBefore(node, this);
    this.remove();
  }

  cloneNode() {
    const copy = new Node(this.tagName);
    Object.assign(copy, { className: this.className, dataset: { ...this.dataset }, attrs: { ...this.attrs }, own: this.own });
    for (const c of this.children) copy.appendChild(c.cloneNode());
    return copy;
  }

  isEqualNode(other) {
    return !!other && this.tagName === other.tagName && this.className === other.className && this.own === other.own
      && JSON.stringify([this.dataset, this.attrs]) === JSON.stringify([other.dataset, other.attrs])
      && this.children.length === other.children.length
      && this.children.every((c, i) => c.isEqualNode(other.children[i]));
  }

  setAttribute(k, v) { this.attrs[k] = String(v); }

  addEventListener(type, fn) { this.listeners[type] = fn; }

  matches(selector) {
    return selector.split(',').some((part) => {
      const chain = part.trim().split(/\s+/);
      let node = this;
      if (!matchesOne(node, chain.pop())) return false;
      while (chain.length) {
        const want = chain.pop();
        do { node = node.parentElement; } while (node && !matchesOne(node, want));
        if (!node) return false;
      }
      return true;
    });
  }

  querySelectorAll(selector) {
    const out = [];
    const walk = (node) => {
      for (const c of node.children) {
        if (selector === '*' || c.matches(selector) || selector.split(',').some((s) => c.isOneOf(s))) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }

  // A list such as "input, textarea, select": each part on its own.
  isOneOf(part) { return !part.trim().includes(' ') && matchesOne(this, part.trim()); }

  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}

function matchesOne(node, simple) {
  const parts = simple.match(/^[a-z]+|\.[\w-]+|\[data-[\w-]+(?:="[^"]*")?\]/gi) || [];
  return parts.length > 0 && parts.every((p) => {
    if (p.startsWith('.')) return node.classList.contains(p.slice(1));
    if (p.startsWith('[')) {
      const [, name, , value] = p.match(/^\[data-([\w-]+)(="([^"]*)")?\]$/);
      const key = name.replace(/-(\w)/g, (_, c) => c.toUpperCase());
      return value === undefined ? key in node.dataset : node.dataset[key] === value;
    }
    return node.tagName === p.toUpperCase();
  });
}

/** h('div.a.b', { dataset, value }, ...children | 'text') */
export function h(spec, props = {}, ...kids) {
  const [tag, ...classes] = spec.split('.');
  const node = new Node(tag);
  node.className = classes.join(' ');
  Object.assign(node, props);
  for (const k of kids) {
    if (typeof k === 'string') node.own += k;
    else if (k) node.appendChild(k);
  }
  return node;
}

/** Put a document with an attached body on globalThis; returns the body. */
export function installDom() {
  const body = new Node('body');
  body.isRoot = true;
  globalThis.document = {
    body,
    createElement: (tag) => new Node(tag),
    createTextNode: (text) => { const n = new Node('text'); n.own = String(text); return n; },
  };
  return body;
}
