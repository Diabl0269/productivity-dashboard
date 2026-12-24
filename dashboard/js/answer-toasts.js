// answer-toasts.js — AGE576: every held answer (answer-undo.js) shows as one bottom message: "Saved: <answer>", Undo and
// a close button (close = write it now and keep it). One stack for the whole page, one line per waiting answer, however
// many surfaces draw the card. It is its own stack, not the shared status slot (state.js), so "Saved" never replaces it.

import { onPendingChange, pendingEntries, undoAnswer, commitAnswerNow } from './answer-undo.js';
import { focusBack } from './answer-surfaces.js';

const LEAVE_MS = 180;
const lines = new Map(); // the pending entry -> its line
let stack = null;

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function ensureStack() {
  if (stack?.isConnected) return stack;
  stack = el('div', 'answer-toasts');
  stack.id = 'answerToasts';
  stack.setAttribute('role', 'region');
  stack.setAttribute('aria-label', 'Saved answers, with Undo');
  stack.setAttribute('aria-live', 'polite');
  document.body.appendChild(stack);
  return stack;
}

/** The status message sits this much higher while the stack is up. */
function publishHeight() {
  const h = [...lines.values()].reduce((sum, line) => sum + line.offsetHeight + 8, 0);
  document.documentElement.style.setProperty('--answer-toasts-h', `${h}px`);
}

function makeLine(entry) {
  const line = el('div', 'answer-toast');
  line.dataset.handle = entry.handle;
  const text = el('span', 'answer-toast-text', `Saved: ${entry.label} `);
  if (entry.ticketIds.length) text.appendChild(el('span', 'answer-toast-ids', entry.ticketIds.join(', ')));
  const undo = el('button', 'status-action-btn answer-toast-undo', 'Undo');
  undo.type = 'button';
  undo.title = 'Undo (Cmd+Z)';
  undo.addEventListener('click', () => undoAnswer(entry.handle));
  const close = el('button', 'answer-toast-close', '✕');
  close.type = 'button';
  close.title = 'Close: the answer is saved now';
  close.setAttribute('aria-label', 'Close and keep the answer');
  close.addEventListener('click', () => commitAnswerNow(entry.handle));
  line.append(text, undo, close);
  return line;
}

/** A line goes: focus that was in it moves to the next line, else back to the page; then it slides out. */
function drop(line) {
  const had = line.contains(document.activeElement);
  if (had) {
    const next = [...lines.values()].find(l => l !== line);
    if (next) next.querySelector('button').focus(); else focusBack();
  }
  line.inert = true;
  if (reducedMotion()) { line.remove(); return; }
  line.style.height = `${line.offsetHeight}px`;
  void line.offsetHeight;
  line.classList.add('answer-toast-leaving');
  line.style.height = '0px';
  setTimeout(() => line.remove(), LEAVE_MS);
}

/** Add and remove lines to match the waiting answers; a line that stays is never rebuilt (focus and motion keep). */
function sync() {
  const waiting = new Set(pendingEntries());
  for (const [entry, line] of [...lines]) {
    if (waiting.has(entry)) continue;
    lines.delete(entry);
    drop(line);
  }
  for (const entry of waiting) {
    if (lines.has(entry)) continue;
    const line = makeLine(entry);
    lines.set(entry, line);
    ensureStack().appendChild(line);
  }
  publishHeight();
}

if (typeof document !== 'undefined') onPendingChange(sync);
