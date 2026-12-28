// checks-player.js — PRO245: the Checks page's player. The look checks (a clip or a still) one at a time, each with its
// comment box and Back / Skip / Fine. Only Fine ticks a check. The queue (shared/check-player.js) holds ticket ids and
// check texts, and every action looks the ticket and the check up again: other sessions write the tracker meanwhile.

import { playQueue, lookEntries, entryKey } from '../../shared/check-player.js';
import { unsentNotes } from '../../shared/review-notes.js';
import { get as storeGet, sectionOf, doc as storeDoc, list as storeList, ensureFull } from './ticket-store.js';
import { isStub } from '../../shared/ticket-summary.js';
import { shell } from './home-pages-overlay.js';
import { toggleReviewCheck, commitReviewChange } from './task-detail.js';
import { moveTask } from './tasks-board.js';
import { saveNow, flushAutoSave } from './tasks-io.js';
import { setStatusMirror } from './state.js';
import { reviewNoteAddRow } from './review-notes-ui.js';
import { evidenceUrl, checkStill, checkLink, agentBadge, projectGroupHeader } from './check-evidence.js';
import { appendCheckText } from './check-text.js';
import { idButton, textWithIds, openTicket } from './ticket-id-button.js';
import { isTextField } from './checks-focus.js';
import { el } from './run-plan-util.js';

const SKIP_KEY = 'checks.player.skipped';
const SLIDE_MS = 180;
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

function readSkipped() {
  try { return new Set(JSON.parse(localStorage.getItem(SKIP_KEY) || '[]')); } catch { return new Set(); }
}
function markSkipped(entry, on) {
  const set = readSkipped();
  if (on) set.add(entryKey(entry)); else set.delete(entryKey(entry));
  try { localStorage.setItem(SKIP_KEY, JSON.stringify([...set])); } catch { /* storage off: skips last for this visit */ }
}

const liveChecks = entry => (storeGet(entry.ticketId)?.checks || []).filter(c => c && c.text === entry.checkText);
const openCheck = entry => liveChecks(entry).find(c => !c.checked && !c.handedTo);
const notesOn = entry => unsentNotes(storeGet(entry.ticketId)).filter(n => n.check === entry.checkText);

/**
 * Open the player. `scope` is a ticket id (that row's looks) or null (all); `order` the page's ticket ids;
 * `onClosed()` runs once the dialog is gone.
 */
export async function openCheckPlayer({ scope = null, order = [], trigger, onClosed } = {}) {
  if (document.querySelector('dialog.ckp')) return;
  let queue = playQueue(storeDoc(), { order, scope, skipped: readSkipped() });
  let results = new Map(); // queue index -> { state: 'fine' | 'comment' | 'skip', moved?: section id }
  let at = -1; // queue.length = the end card
  let busy = false;
  let noteApi = null;
  let after = null; // runs after the dialog closed (open a ticket)
  let preload = null; // { src, video }
  let preloadStill = null; // held so the next card's picture is already fetched when it slides in

  const s = shell({
    title: 'Play looks', className: 'ckp', trigger, wide: false,
    beforeClose: async () => {
      // A close that does not happen must not leave a ticket to open on a later one.
      if (busy) { after = null; return false; }
      setBusy(true);
      try {
        const ok = await keepComment() !== 'failed';
        if (!ok) after = null;
        return ok;
      } finally { setBusy(false); }
    },
  });
  const { dialog, body } = s;
  const card = dialog.querySelector('.hp-card');
  const counter = el('span', 'ckp-counter');
  counter.setAttribute('aria-live', 'polite');
  s.tools.appendChild(counter);
  const bar = el('div', 'ckp-progress');
  bar.setAttribute('role', 'progressbar');
  bar.setAttribute('aria-label', 'Checks seen');
  bar.appendChild(el('span', 'ckp-progress-fill'));
  body.before(bar);
  body.removeAttribute('tabindex');
  const stage = el('div', 'ckp-stage');
  body.appendChild(stage);

  const foot = el('div', 'ckp-foot');
  const noteHost = el('div', 'ckp-note');
  const message = el('div', 'ckp-message');
  message.setAttribute('role', 'status');
  const actions = el('div', 'ckp-actions');
  const button = (className, run) => {
    const b = el('button', `ckp-btn ${className}`);
    b.type = 'button';
    b.addEventListener('click', (e) => {
      // A double-click must not tick the check that slid in under the second press.
      if (e.detail > 1 || b.getAttribute('aria-disabled') === 'true') return;
      run();
    });
    actions.appendChild(b);
    return b;
  };
  const label = (b, text, key, name) => {
    b.textContent = '';
    b.append(el('span', 'ckp-btn-text', text), el('kbd', 'ckp-key', key));
    b.setAttribute('aria-label', name || text);
    b.setAttribute('aria-keyshortcuts', key === '←' ? 'ArrowLeft' : key);
  };
  const backBtn = button('ckp-back', () => act(back));
  const skipBtn = button('ckp-skip', () => act(skip));
  const fineBtn = button('ckp-fine', () => act(results.get(at)?.state === 'fine' ? undoFine : fine));
  label(backBtn, 'Back', '←');
  foot.append(noteHost, message, actions);
  card.appendChild(foot);

  const say = (text, isError = false) => {
    message.textContent = text;
    message.classList.toggle('ckp-error', isError);
    message.setAttribute('role', isError ? 'alert' : 'status');
  };
  // Messages meant for the status line (a failed save, "moved to Done") are behind the dialog: show them here.
  // Only what is about this player's own saves: the page's "Loaded ..." and the like stay where they are.
  setStatusMirror((text) => { if (/NOT SAVED|Could not|not sent|needs text|Only |larger than/.test(text)) say(text, true); });

  const setBusy = (on) => { busy = on; dialog.toggleAttribute('data-busy', on); };
  /** One action at a time: a key or press while one runs (a save, a slide) does nothing. */
  async function act(run) {
    if (busy) return;
    setBusy(true);
    try { say(''); await run(); } catch (e) { console.error('check player', e); say(`Something went wrong: ${e.message}`, true); } finally { setBusy(false); }
  }

  /** Save what is typed or attached and wait for it: 'none', 'saved' or 'failed' (the player then stays). */
  async function keepComment() {
    if (!noteApi?.pending()) return 'none';
    const entry = queue[at];
    if (!await noteApi.save()) {
      say(`${message.textContent || 'Could not save your comment.'} It is still in the box; empty the box to move on without it.`, true);
      return 'failed';
    }
    markSkipped(entry, false);
    if (results.get(at)?.state !== 'fine') results.set(at, { state: 'comment' });
    if (await saveNow()) return 'saved';
    paintState(stage.lastElementChild, entry);
    buildNote(entry);
    say('NOT SAVED to the tracker yet. Your comment is kept in this tab and will be saved again; keep it open.', true);
    return 'failed';
  }

  /** The next queue index to show in direction `step`, passing over what was ticked, answered or removed elsewhere. */
  function seek(from, step) {
    const open = new Set(lookEntries(storeDoc()).map(entryKey));
    for (let i = from + step; i >= 0 && i < queue.length; i += step) {
      const entry = queue[i];
      const done = results.get(i)?.state;
      if (done === 'fine' || done === 'comment' ? liveChecks(entry).length : open.has(entryKey(entry))) return i;
    }
    return step > 0 ? queue.length : -1;
  }
  const forward = () => show(seek(at, 1), 1);

  async function fine() {
    if (await keepComment() === 'failed' || at >= queue.length) return;
    const entry = queue[at];
    if (!await ensureFull([entry.ticketId])) { say('NOT SAVED: could not load the archived ticket. Try Fine again.', true); return; }
    const check = openCheck(entry);
    if (!check) { await forward(); return; } // ticked or removed elsewhere: never toggle it back
    const task = storeGet(entry.ticketId);
    const from = sectionOf(entry.ticketId);
    toggleReviewCheck(task, check);
    const moved = from !== 'done' && sectionOf(entry.ticketId) === 'done';
    results.set(at, { state: 'fine', ...(moved ? { moved: from } : {}) });
    markSkipped(entry, false);
    flushAutoSave();
    // The page's "note(s) not sent" line names no ticket and would read, on the next card, as a failed comment.
    const held = !moved && unsentNotes(task).length && (task.checks || []).every(c => c.checked || c.handedTo);
    await forward();
    if (moved) say(`${entry.ticketId}: every check passed, moved to Done.`);
    else if (held) say(`${entry.ticketId}: every check passed, it stays in review until its note is sent.`);
  }

  async function undoFine() {
    const entry = queue[at];
    const result = results.get(at);
    if (!await ensureFull([entry.ticketId])) { say('NOT SAVED: could not load the ticket. Try Undo again.', true); return; }
    const task = storeGet(entry.ticketId);
    const check = liveChecks(entry).find(c => c.checked);
    if (check) toggleReviewCheck(task, check);
    // The Fine that moved the ticket to Done is taken back with it, unless something else moved it since.
    if (result?.moved && sectionOf(entry.ticketId) === 'done') moveTask(task.id, result.moved);
    results.delete(at);
    flushAutoSave();
    paintState(stage.lastElementChild, entry);
    say('Fine taken back.');
  }

  async function skip() {
    if (at >= queue.length) return;
    const kept = await keepComment();
    if (kept === 'failed') return;
    if (kept === 'none' && !results.has(at)) results.set(at, { state: 'skip' });
    if (results.get(at)?.state === 'skip') markSkipped(queue[at], true);
    await forward();
  }

  async function back() {
    if (await keepComment() === 'failed') return;
    const to = seek(at, -1);
    if (to >= 0) await show(to, -1);
  }

  // ---- drawing --------------------------------------------------------------------------------------------

  function media(check) {
    const box = el('div', 'ckp-media');
    const fail = (node, rel, what) => {
      const note = el('div', 'ckp-media-none', `This ${what} would not load here. `);
      const a = el('a', 'rp-canvas-link', 'Open the file');
      a.href = evidenceUrl(rel);
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      note.appendChild(a);
      node.replaceWith(note);
    };
    if (check.video) {
      const src = evidenceUrl(check.video);
      const video = preload?.src === src ? preload.video : el('video');
      if (preload?.video === video) preload = null;
      video.className = 'ckp-video';
      video.muted = video.loop = video.autoplay = video.controls = video.playsInline = true;
      video.setAttribute('muted', '');
      video.setAttribute('playsinline', '');
      video.preload = 'auto';
      video.setAttribute('aria-label', `Clip for ${check.text}`);
      video.addEventListener('error', () => fail(video, check.video, 'clip'), { once: true });
      if (!video.src) video.src = src;
      box.appendChild(video);
      if (video.error) fail(video, check.video, 'clip');
    }
    if (check.image) {
      const still = checkStill(check, at + 1);
      const img = still.querySelector('img');
      img.loading = 'eager';
      img.addEventListener('error', () => fail(still, check.image, 'picture'), { once: true });
      box.appendChild(still);
    }
    if (!box.firstChild) box.appendChild(el('div', 'ckp-media-none', 'No clip'));
    return box;
  }

  function preloadNext() {
    const next = seek(at, 1);
    const check = next < queue.length && liveChecks(queue[next])[0];
    if (check?.image) { preloadStill = new Image(); preloadStill.src = evidenceUrl(check.image); }
    const rel = check?.video;
    if (!rel) return;
    const src = evidenceUrl(rel);
    if (preload?.src === src) return;
    const video = el('video');
    video.preload = 'auto';
    video.muted = true;
    video.src = src;
    preload = { src, video };
  }

  function checkPane(entry) {
    const task = storeGet(entry.ticketId);
    const check = openCheck(entry) || liveChecks(entry)[0];
    const pane = el('div', 'ckp-pane');
    pane.setAttribute('aria-label', `${entry.ticketId}: ${entry.checkText}`);
    pane.appendChild(media(check));
    const info = el('div', 'ckp-info');
    const head = el('div', 'ckp-ticket');
    head.append(idButton(entry.ticketId), el('span', 'ckp-ticket-title', task.title));
    const what = el('div', 'ckp-question');
    appendCheckText(what, check.text, id => idButton(id, 'rp-link rp-review-id'), t => textWithIds(t));
    // Your answer so far stays on top: a long question must not push it out of sight.
    info.append(el('div', 'ckp-state'), head, what);
    const extras = el('div', 'ckp-extras');
    if (check.link?.url) extras.appendChild(checkLink(check));
    if (check.agentVerified) extras.appendChild(agentBadge(check));
    if (check.checkedNote) extras.appendChild(el('span', 'rp-check-muted', check.checkedNote));
    if (check.project) extras.appendChild(projectGroupHeader(check.project));
    if (extras.firstChild) info.appendChild(extras);
    pane.appendChild(info);
    return pane;
  }

  /** The card's own answer so far, and the buttons to match it. */
  function paintState(pane, entry) {
    const state = results.get(at)?.state;
    const box = pane.querySelector('.ckp-state');
    box.textContent = '';
    if (state === 'fine') box.appendChild(el('div', 'ckp-state-line ckp-state-fine', '✓ You passed this one.'));
    if (state === 'skip') box.appendChild(el('div', 'ckp-state-line', 'You skipped this one.'));
    const notes = notesOn(entry);
    if (notes.length) {
      box.appendChild(el('div', 'ckp-state-line', 'Your comment:'));
      for (const n of notes) box.appendChild(el('div', 'ckp-state-note', n.text || '(image only)'));
    }
    const moveOn = state === 'fine' || state === 'comment';
    label(skipBtn, moveOn ? 'Next' : 'Skip', 'S');
    if (state === 'fine') label(fineBtn, 'Undo Fine', 'U');
    else label(fineBtn, 'Fine', 'F', 'Fine: tick this check');
    fineBtn.classList.toggle('ckp-undo', state === 'fine');
  }

  function buildNote(entry) {
    noteHost.textContent = '';
    noteApi = null;
    if (!entry) return;
    const row = reviewNoteAddRow(storeGet(entry.ticketId), {
      check: entry.checkText, key: `player|${entry.checkText}`, label: `Comment on this check of ${entry.ticketId}`,
      placeholder: 'Comment (C), Enter saves, Cmd+Enter saves and ticks', saveOnBlur: false, onChange: commitReviewChange,
      live: () => storeGet(entry.ticketId),
      onEnter: () => act(async () => {
        if (await keepComment() !== 'saved') return;
        // PRO251: stay on this check. A new row, so staged images are not attached to the next note too.
        paintState(stage.lastElementChild, entry);
        buildNote(entry);
        noteHost.querySelector('.td-review-note-input')?.focus();
      }),
      onSubmit: () => act(fine),
    });
    noteApi = row.note;
    noteHost.appendChild(row);
  }

  function endPane() {
    const counts = { fine: 0, comment: 0, skip: 0 };
    for (const r of results.values()) counts[r.state] += 1;
    const pane = el('div', 'ckp-pane ckp-end');
    pane.setAttribute('aria-label', 'End of the looks');
    pane.appendChild(el('h3', 'ckp-end-title', results.size ? 'That was the last one' : 'Nothing left to look at'));
    pane.appendChild(el('p', 'ckp-end-counts', `${counts.fine} fine · ${counts.comment} commented · ${counts.skip} skipped`));
    const row = el('div', 'ckp-end-actions');
    const open = new Set(lookEntries(storeDoc()).map(entryKey));
    const again = queue.filter((e, i) => results.get(i)?.state === 'skip' && open.has(entryKey(e)));
    if (again.length) {
      const b = el('button', 'ckp-btn ckp-again', 'Go through the skipped ones');
      b.type = 'button';
      b.addEventListener('click', () => act(async () => {
        queue = again;
        results = new Map();
        at = -1;
        await show(seek(-1, 1), 1);
        focusPane();
      }));
      row.appendChild(b);
    }
    const done = el('button', 'ckp-btn ckp-done', 'Close');
    done.type = 'button';
    done.addEventListener('click', () => s.close());
    row.appendChild(done);
    pane.appendChild(row);
    return pane;
  }

  const focusPane = () => stage.lastElementChild?.focus({ preventScroll: true });

  function unload(pane) {
    for (const v of pane.querySelectorAll('video')) { v.pause(); v.removeAttribute('src'); v.load(); }
    pane.remove();
  }

  /** Show queue item `to` (queue.length: the end card), sliding in from the right, or from the left going back. */
  async function show(to, step) {
    at = to;
    const ended = at >= queue.length;
    const entry = ended ? null : queue[at];
    // A summary ticket is loaded before its card is drawn.
    if (entry && isStub(storeGet(entry.ticketId))) await ensureFull([entry.ticketId]);
    const old = stage.lastElementChild;
    const focused = document.activeElement;
    // Focus follows the card, unless it is on a button that stays (Back, Skip, Fine keep it).
    const hadFocus = !dialog.contains(focused) || focused === body || !!old?.contains(focused) || noteHost.contains(focused) || (ended && (focused === skipBtn || focused === fineBtn));
    const pane = ended ? endPane() : checkPane(entry);
    pane.tabIndex = -1;
    pane.setAttribute('role', 'group');
    stage.appendChild(pane);
    buildNote(entry);
    noteHost.hidden = ended;
    skipBtn.hidden = fineBtn.hidden = ended;
    if (entry) paintState(pane, entry);
    backBtn.setAttribute('aria-disabled', seek(at, -1) < 0 ? 'true' : 'false');
    counter.textContent = ended ? 'Done' : `${at + 1} of ${queue.length}`;
    bar.firstElementChild.style.width = `${queue.length ? Math.round((Math.min(at + 1, queue.length) / queue.length) * 100) : 100}%`;
    bar.setAttribute('aria-valuemin', '0');
    bar.setAttribute('aria-valuemax', String(queue.length));
    bar.setAttribute('aria-valuenow', String(Math.min(at + 1, queue.length)));
    pane.querySelector('video')?.play().catch(() => {});
    if (hadFocus) (ended ? pane.querySelector('button') : pane).focus({ preventScroll: true });
    if (entry) preloadNext();
    if (!old) return;
    if (reducedMotion()) { unload(old); return; }
    old.inert = true;
    old.querySelector('video')?.pause();
    pane.classList.add(step > 0 ? 'ckp-from-right' : 'ckp-from-left');
    void pane.offsetWidth;
    pane.classList.remove('ckp-from-right', 'ckp-from-left');
    old.classList.add(step > 0 ? 'ckp-to-left' : 'ckp-to-right');
    await new Promise(resolve => setTimeout(resolve, SLIDE_MS + 20));
    unload(old);
  }

  // ---- keys and clicks ------------------------------------------------------------------------------------

  const togglePlay = () => {
    const v = stage.lastElementChild?.querySelector('video');
    if (v) { if (v.paused) v.play().catch(() => {}); else v.pause(); }
  };
  const ownsSpace = t => !t.closest('video') && (!t.closest('button, a, input, select') || actions.contains(t));
  dialog.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    e.stopPropagation(); // the page's own shortcuts must not act behind the dialog
    const t = e.target;
    if (e.key === 'Escape') {
      e.preventDefault();
      if (isTextField(t)) focusPane(); else if (!e.repeat) s.close();
      return;
    }
    if (isTextField(t)) return;
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    // A held key must never pass a row of checks.
    if (e.repeat && ['Enter', ' ', 'f', 's', 'c', 'u', 'ArrowLeft'].includes(key)) { e.preventDefault(); return; }
    const onCheck = at >= 0 && at < queue.length;
    const fined = results.get(at)?.state === 'fine';
    if (key === 'f' && onCheck) { e.preventDefault(); act(fined ? forward : fine); }
    else if (key === 's' && onCheck) { e.preventDefault(); act(skip); }
    else if (key === 'u' && onCheck && fined) { e.preventDefault(); act(undoFine); }
    else if (key === 'c' && onCheck) { e.preventDefault(); noteHost.querySelector('.td-review-note-input')?.focus(); }
    else if (key === 'ArrowLeft' && !t.closest('video')) { e.preventDefault(); act(back); }
    else if (key === ' ' && ownsSpace(t)) { e.preventDefault(); togglePlay(); }
  });
  // Firefox presses a button on keyup.
  dialog.addEventListener('keyup', (e) => { if (e.key === ' ' && !isTextField(e.target) && ownsSpace(e.target)) e.preventDefault(); });
  // A ticket id opens the ticket window, which would draw behind this dialog: close first.
  dialog.addEventListener('click', (e) => {
    const link = e.target.closest?.('[data-ticket]');
    if (!link) return;
    e.preventDefault();
    e.stopPropagation();
    after = () => openTicket(link.dataset.ticket);
    s.close();
  }, true);
  dialog.addEventListener('close', () => {
    setStatusMirror(null);
    preload = null;
    for (const v of dialog.querySelectorAll('video')) v.pause();
    onClosed?.();
    after?.();
  }, { once: true });

  setBusy(true);
  try {
    // A summary's checks are not in the queue yet: load the open rows the page lists before counting.
    const stubs = storeList({ filter: t => isStub(t) && order.includes(t.taskId) && (!scope || t.taskId === scope) }).map(t => t.taskId);
    if (stubs.length && await ensureFull(stubs)) queue = playQueue(storeDoc(), { order, scope, skipped: readSkipped() });
    await show(seek(-1, 1), 1);
    focusPane();
  } finally {
    setBusy(false);
  }
}
