// loading.js - PRO177: what a page shows while data is on its way, and how late facts arrive without a redraw.
// loadingNode(): the one loader (CSS fades it in after ~150 ms, so a fast load shows none).
// holdForData(): a view keeps that one placeholder until it has something real to draw.
// lateSlot(): a node on screen that fills itself in when its lookup lands, instead of the view redrawing.

export function loadingNode(label = 'Loading') {
  const node = document.createElement('div');
  node.className = 'load-wait';
  node.setAttribute('role', 'status');
  node.textContent = `${label}…`;
  return node;
}

/** True while `ready` is false: `root` then holds one placeholder, the same node across redraws. */
export function holdForData(root, ready, label) {
  if (ready) return false;
  if (!root.querySelector('.load-wait')) {
    root.textContent = '';
    root.appendChild(loadingNode(label));
  }
  return true;
}

/** Lanes can draw: Home's config answered (it decides the scope) and the tasks arrived or could not be loaded. */
export function lanesDataReady(state, home) {
  return !!home && (!!state?.sections?.length || !!state?.loadFailed);
}

const slots = new Set(); // { node, paint } still waiting for a lookup

/** A `tag` node filled by `paint(node)`; while paint returns true (still waiting) lookupLanded() paints it again. */
export function lateSlot(tag, paint) {
  const node = document.createElement(tag);
  if (paint(node)) slots.add({ node, paint });
  return node;
}

/** Run `fn` each time the user comes back to the page (they may have rebuilt the app meanwhile). */
export function onReturn(fn) {
  globalThis.addEventListener?.('focus', fn);
}

/** A lookup answered: fill the waiting nodes that are still on screen, in place. */
export function lookupLanded() {
  for (const slot of slots) {
    // A node the view has since redrawn away is dropped; its replacement has its own slot.
    if (!slot.node.isConnected || !slot.paint(slot.node)) slots.delete(slot);
  }
}
