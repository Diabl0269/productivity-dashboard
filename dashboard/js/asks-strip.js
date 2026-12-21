// asks-strip.js — decisions for Tal (PRO73, PRO86): one card per question, shown in Home > Lanes'
// "For you" list next to the epics to review (run-plan-review.js mixes them, oldest first), and as the
// count in the tab title, favicon and Home tab.
// Cards come from shared/asks.js (own asks, older Left questions, tickets whose waitingOn names Tal),
// only while the work is open; the same question on several tickets is one card. A card shows the
// ticket title, the question, its media (the review card's evidence renderer), the option buttons,
// Park, a Details fold and Dismiss. An answer changes the ticket in the dashboard state and saves
// through commitReviewChange: decision + waitingOn cleared, Park moves it to backlog, an answer on a
// done ticket becomes a review note that the Plan page files as a follow-up (setAskFiler).

import { openAsks, groupAsks, resolveAsk, reopenAsk, reopenHint, resolvedTaskAsks, closeMergedAsks, tickLinkedChecks, tickPickChecks, liveOwnerOf, nextStep, closesAfterAnswer, ANSWER_CLOSE_LINE, evalRunLink } from '../../shared/asks.js';
import { epicsToUnpin, reviewReadyToClose } from '../../shared/review.js';
import { idButton, textWithIds } from './ticket-id-button.js';
import { doc as storeDoc, list as storeList, get as storeGet, sectionOf, rowsBySection } from './ticket-store.js';
import { openTaskDetail, commitReviewChange } from './task-detail.js';
import { moveTask } from './tasks-board.js';
import { todayStr } from './tasks-parser.js';
import { askHeldPrChip, askHeld, heldPrChip } from './held-pr-ui.js';
import { tagChip } from './ask-tag-ui.js';
import { startNowPrompt, startNowAnswer } from '../../shared/ask-start-now.js';
import { claudeCodeSessionUrl } from '../../shared/claude-deeplink.js';
import { readDefaultFolder } from './claude-launch.js';
import { openProjectButton, playVideoButton, audioPlayer, checkStill, evidenceUrl, showEvidenceToast } from './check-evidence.js';
import { UNDO_MS, holdAnswer, pendingAnswer, undoAnswer, registerCard, setAfterFlush, setAnswerErrorHandler } from './answer-undo.js';
import { flushAutoSave } from './tasks-io.js';
import { uploadNoteImage, buildThumb, noteImageUrl, acceptImageFiles, pastedImageFiles } from './note-images-ui.js';

// AGE430: leaving the page commits the held answers, then the save starts at once; a failed commit shows its message.
setAfterFlush(() => { flushAutoSave().catch(() => {}); });
setAnswerErrorHandler(e => showEvidenceToast(`Could not save the answer: ${e?.message || e}`));
// The freshest state seen (every tasks render passes it): a held answer commits against this, never a stale copy.
let liveState = null;

// The text box that is open per surface: { handle, mode: 'answer' | 'park' }; drafts survive re-renders.
const typing = new Map(); // surface ('home' | 'checks') -> { handle, mode }
const drafts = new Map();
// PRO218: screenshots staged on an answer box, per card handle: [{ file, url }]; they survive re-renders like the text draft.
const stagedAnswerImages = new Map();
const IMAGE_ONLY_ANSWER = 'See the attached screenshot';
// Open Details folds (card handles), so a re-render keeps them open.
const detailsOpen = new Set();
// Merge-ask PR links already asked of the server this page load.
const prChecked = new Set();
// Files a done ticket's answer note as a follow-up (set by the page; see run-plan-page.js).
let filer = null;
// Epics with a live automatic run (GET /api/live-epics); null until known, which counts as "live" (decision only, never a note).
let liveEpics = null;
function refreshLive() {
  try {
    fetch('/api/live-epics', { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).then((j) => {
      if (j && Array.isArray(j.liveEpics)) liveEpics = j.liveEpics;
    }).catch(() => {});
  } catch { /* no server: stay on decisions */ }
}

/** The Plan page hands in its File review path: filer(ticketId) files that ticket's new notes. */
export function setAskFiler(fn) { filer = fn; refreshLive(); }

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function button(text, className, onClick, title) {
  const b = el('button', className, text);
  b.type = 'button';
  if (title) b.title = title;
  b.addEventListener('click', onClick);
  return b;
}

function shortDate(value) {
  const d = new Date(value.length === 10 ? `${value}T00:00:00` : value);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

/** The dashboard ticket with this id and its section id, or null. */
function findTicket(state, id) {
  const task = storeGet(id);
  return task ? { task, section: sectionOf(id) } : null;
}

/** Every decision card in the dashboard state (shared/asks.js openAsks + groupAsks). */
export function asksFromState(state) {
  if (!state?.tasks) return [];
  return groupAsks(openAsks(storeDoc()));
}

const handleOf = (card) => card.members.map(m => `${m.id}#${m.key}`).join('+');

/** The grey card's "Saved: ..." text: the option, Parked / Dismissed / Merged, or the free answer. */
function answerLabel(card, action, reply) {
  const clip = t => (t.length > 60 ? `${t.slice(0, 59)}…` : t);
  if (action === 'park') return 'Parked';
  if (action === 'dismiss') return 'Dismissed';
  if (action === 'done') return 'Merged';
  const opt = (card.options || []).find(o => o.key === reply);
  return clip(opt ? `${opt.key}: ${opt.text}` : String(reply || '').trim());
}

/**
 * AGE430: an answer is held ~7 s with an Undo (answer-undo.js) and written only when the window ends, or at once when
 * the page is left. Every answer path of a card goes through here; nothing writes before commitAnswer runs.
 */
function applyAnswer(state, card, action, reply, redraw, images = []) {
  liveState = state;
  const handle = handleOf(card);
  holdAnswer({
    handle,
    label: answerLabel(card, action, reply) + (images.length ? ` (+${images.length} image${images.length === 1 ? '' : 's'})` : ''),
    ticketIds: card.ids,
    commit: () => commitAnswer(liveState || state, handle, action, reply, images),
  });
}

/** Write one answer to every ticket on the card, then park / file / save. Re-finds the card and tickets in the current state. */
function commitAnswer(state, handle, action, reply, images = []) {
  const card = asksFromState(state).find(c => handleOf(c) === handle);
  if (!card) return; // answered or closed elsewhere while it waited
  const touched = [];
  const tickedOwners = [];
  const park = [];
  const file = [];
  let filedTo = ''; // the one note this answer became (twin tickets share it)
  const doc = storeDoc();
  const isLive = liveEpics ? liveOwnerOf(doc, liveEpics) : undefined;
  refreshLive();
  for (const m of card.members) {
    const found = findTicket(state, m.id);
    if (!found) continue;
    try {
      const r = resolveAsk(found.task, m.key, { action, reply, section: found.section, options: card.options, isLive, filedTo, images });
      if (r.note && !filedTo) filedTo = `${m.id}#${r.note.n}`;
      // PRO90: an answer / done ticks the checks the question links (dismiss and park do not).
      if (action === 'answer' || action === 'done') {
        const now = new Date().toISOString();
        const all = storeList().map(task => ({ id: task.taskId, task }));
        for (const t of [...tickLinkedChecks(id => findTicket(state, id)?.task, r, { now }), ...tickPickChecks(all, r, { now })]) {
          const owner = findTicket(state, t.id)?.task;
          if (owner && !touched.includes(owner)) touched.push(owner);
          if (owner && !tickedOwners.includes(owner)) tickedOwners.push(owner);
        }
      }
      if (r.park) park.push(found.task);
      if (r.file) file.push(m.id);
    } catch (e) {
      showEvidenceToast(e.message);
      continue;
    }
    found.task.updated = todayStr();
    touched.push(found.task);
  }
  if (!touched.length) return;
  drafts.delete(handle);
  detailsOpen.delete(handle);
  for (const [surface, t] of typing) if (t.handle === handle) typing.delete(surface);
  park.forEach(t => moveTask(t.id, 'backlog', -1, { skipRender: true }));
  // An answered last ask closes a review ticket that has nothing left to tick (the notes run files the answer).
  if (action === 'answer' || action === 'done') {
    for (const m of card.members) {
      const found = findTicket(state, m.id);
      if (!found || !closesAfterAnswer(found.task, found.section)) continue;
      if (!Array.isArray(found.task.decisions)) found.task.decisions = [];
      found.task.decisions.push({ at: new Date().toISOString(), text: ANSWER_CLOSE_LINE });
      moveTask(found.task.id, 'done', 0, { skipRender: true });
      const docNow = storeDoc();
      const docTask = docNow.sections.flatMap(x => x.tasks).find(t => t.id === m.id);
      const gone = new Set(docTask ? epicsToUnpin(docNow, docTask) : []);
      const daily = state.meta?.dailyPlan;
      if (gone.size && daily) {
        daily.taskIds = (daily.taskIds || []).filter(x => !gone.has(x));
        daily.carriedIds = (daily.carriedIds || []).filter(x => !gone.has(x));
      }
    }
  }
  // PRO138: a linked check this answer ticked can finish a review on another ticket (shared rule: reviewReadyToClose).
  for (const owner of tickedOwners) {
    const found = findTicket(state, owner.id);
    if (found && reviewReadyToClose(found.task, found.section)) moveTask(owner.id, 'done', 0, { skipRender: true });
  }
  touched.forEach(t => commitReviewChange(t));
  if (file.length) {
    if (filer) file.forEach(id => filer(id));
    else showEvidenceToast('Answer saved as a review note on the done ticket: File review in Home > Lanes files it');
  }
  const what = action === 'park' ? 'Parked: moved to backlog' : action === 'dismiss' ? 'Dismissed' : file.length ? 'Answered: filed as a follow-up' : 'Answered: decision saved';
  showEvidenceToast(`${what} (${card.ids.join(', ')})`);
}

/**
 * AGE353: Start it now on a "Needs you at the Mac" card opens Claude Desktop with /ship-task <epic> <ticket> in the session
 * folder (same folder as the lane card's Start) and saves the answer marked as opened, so autorun does not open a second one.
 * Any other option answers as before.
 */
export function answerOption(state, card, key, redraw, { open = (url) => window.location.assign(url), folder } = {}) {
  const prompt = startNowPrompt(rowsBySection(), card, key);
  // Start it now stays instant (not held): it opens Claude right away, and an Undo could not take that back.
  if (!prompt) { applyAnswer(state, card, 'answer', key, redraw); return; }
  const dir = folder ?? (window.dashboardConfig?.claudeSessionFolder || readDefaultFolder());
  const url = claudeCodeSessionUrl(prompt, dir);
  if (url) open(url);
  else showEvidenceToast('Could not build the Claude link');
  liveState = state;
  commitAnswer(state, handleOf(card), 'answer', url ? startNowAnswer(card) : key); // instant: see above
}

/** Inline text box (a free answer, or why it is parked): Enter saves, Shift+Enter adds a line, Escape closes. */
function textBox(state, card, mode, redraw, surface) {
  const handle = handleOf(card);
  const wrap = el('div', 'rp-ask-answer');
  const box = el('textarea', 'rp-ask-input');
  box.rows = 2;
  box.placeholder = mode === 'park'
    ? 'Why park it? (optional) Enter parks it, Escape cancels'
    : 'Your answer. Enter saves, Shift+Enter for a new line; paste or drop an image to attach it';
  box.setAttribute('aria-label', `${mode === 'park' ? 'Reason to park' : 'Answer to'} ${card.ids.join(', ')}: ${card.text}`);
  box.value = drafts.get(handle) || '';
  box.addEventListener('input', () => drafts.set(handle, box.value));
  const staged = mode === 'answer' ? (stagedAnswerImages.get(handle) || []) : [];
  if (mode === 'answer') stagedAnswerImages.set(handle, staged);
  const thumbs = el('div', 'td-note-thumbs');
  const paintThumbs = () => {
    thumbs.textContent = '';
    thumbs.hidden = !staged.length;
    staged.forEach((item, i) => thumbs.appendChild(buildThumb(item.url, `Image ${i + 1}`, () => {
      URL.revokeObjectURL(item.url);
      staged.splice(i, 1);
      paintThumbs();
    })));
  };
  const stage = (files) => { for (const f of acceptImageFiles(files)) staged.push({ file: f, url: URL.createObjectURL(f) }); paintThumbs(); };
  let saving = false;
  const save = async () => {
    if (saving) return;
    if (mode === 'answer' && !box.value.trim() && !staged.length) { box.focus(); return; }
    saving = true;
    try {
      // Upload first: a failed upload keeps the box and the draft, nothing is held.
      const first = findTicket(state, card.ids[0])?.task;
      const images = [];
      for (const item of staged) images.push(await uploadNoteImage(first, item.file));
      staged.forEach(item => URL.revokeObjectURL(item.url));
      stagedAnswerImages.delete(handle);
      applyAnswer(state, card, mode, box.value.trim() || (images.length ? IMAGE_ONLY_ANSWER : ''), redraw, images);
    } catch (e) {
      showEvidenceToast(`Could not add the image: ${e.message}`);
    } finally { saving = false; }
  };
  const cancel = () => {
    (stagedAnswerImages.get(handle) || []).forEach(item => URL.revokeObjectURL(item.url));
    stagedAnswerImages.delete(handle);
    typing.delete(surface);
    redraw?.();
  };
  if (mode === 'answer') {
    box.addEventListener('paste', (e) => { const files = pastedImageFiles(e); if (files.length) { e.preventDefault(); stage(files); } });
    wrap.addEventListener('dragover', (e) => { if (e.dataTransfer?.types?.includes('Files')) e.preventDefault(); });
    wrap.addEventListener('drop', (e) => { const files = Array.from(e.dataTransfer?.files || []); if (!files.length) return; e.preventDefault(); stage(files); });
  }
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); save(); }
    else if (e.key === 'Escape') { e.preventDefault(); cancel(); }
  });
  const actions = el('div', 'rp-actions');
  actions.appendChild(button(mode === 'park' ? 'Park it' : 'Save answer', 'rp-btn rp-btn-primary', save));
  actions.appendChild(button('Cancel', 'rp-btn', cancel));
  wrap.appendChild(box);
  if (mode === 'answer') { wrap.appendChild(thumbs); paintThumbs(); }
  wrap.appendChild(actions);
  requestAnimationFrame(() => { if (box.isConnected) box.focus(); });
  return wrap;
}

/** The card's video / sound / screenshot / project, with the review card's evidence controls. */
function mediaBlock(card, state) {
  const m = card.media || {};
  if (!card.media && !card.mergePr && !card.evalRun) return null;
  const wrap = el('div', 'rp-ask-media');
  const label = `${card.ids[0]} decision`;
  const row = el('div', 'rp-actions');
  wrap.appendChild(row);
  const checks = (card.checkRefs || []).map(ref => (findTicket(state, ref.id)?.task.checks || []).find(c => c.text === ref.text)).filter(Boolean);
  const projectBtn = m.project ? openProjectButton(m.project, undefined, askHeld(card, checks)) : null;
  if (projectBtn) row.appendChild(projectBtn);
  if (m.video) row.appendChild(playVideoButton({ video: m.video }, 1, wrap, label));
  // PRO101: an ask about an unmerged PR says so, and its project opens in that branch's build.
  const chip = askHeldPrChip(card, projectBtn ? [projectBtn] : [], checks);
  if (chip) row.appendChild(chip);
  if (!row.childNodes.length) row.remove();
  if (m.image) {
    const a = el('a', 'rp-ask-image-link');
    a.href = evidenceUrl(m.image);
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.title = `Open ${m.image} full size`;
    const img = el('img', 'rp-ask-image');
    img.src = evidenceUrl(m.image);
    img.alt = `Screenshot for ${label}`;
    img.loading = 'lazy';
    a.appendChild(img);
    wrap.appendChild(a);
  }
  // FRO2683: an ask clip the linked check already plays under its name is not shown twice.
  const heard = new Set(checks.flatMap(c => (c.clips?.length ? c.clips.map(x => x.audio) : [c.audio])));
  const clips = (m.clips || []).filter(x => !heard.has(x.audio));
  if (clips.length) wrap.appendChild(audioPlayer({ clips }, 1, label));
  else if (!m.clips && m.audio && !heard.has(m.audio)) wrap.appendChild(audioPlayer({ audio: m.audio }, 1, label));
  const evalLink = evalRunLink(card);
  if (evalLink) {
    const a = el('a', 'rp-btn rp-ask-eval-link', evalLink.text);
    a.href = evalLink.url;
    a.title = 'Open the eval viewer on the run that proves this change';
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    wrap.appendChild(a);
  }
  if (m.board) {
    const a = el('a', 'rp-btn rp-ask-board-link', 'Open board');
    a.href = m.board;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    wrap.appendChild(a);
  }
  return wrap;
}

/** PRO90: the checks this question also settles ("Also settles: <check>"), with their video / project when they have one. */
function settlesBlock(state, card) {
  if (!card.checkRefs?.length) return null;
  const shown = new Set(card.media?.project ? [card.media.project] : []); // one Open project per path
  const wrap = el('ul', 'rp-ask-settles');
  for (const ref of card.checkRefs) {
    const check = (findTicket(state, ref.id)?.task.checks || []).find(c => c.text === ref.text);
    const item = el('li', 'rp-ask-settle');
    item.appendChild(el('span', 'rp-check-muted', 'Also settles: '));
    item.appendChild(el('span', null, ref.text));
    if (check?.handedTo) { item.appendChild(document.createTextNode(' → ')); item.appendChild(idButton(check.handedTo, 'rp-link rp-review-id')); }
    if (check?.project && !shown.has(check.project)) { shown.add(check.project); item.appendChild(document.createTextNode(' ')); const btn = openProjectButton(check.project, undefined, null); item.appendChild(btn); const chip = heldPrChip(check, [btn]); if (chip) { item.appendChild(document.createTextNode(' ')); item.appendChild(chip); } } // WEB56: a held check's button opens its branch build
    if (check?.video) { item.appendChild(document.createTextNode(' ')); item.appendChild(playVideoButton(check, 1, item, `${ref.id} check`)); }
    // FRO2683: the linked check is hidden while the question is open, so the card carries what to hear and see.
    if (check?.clips?.length || check?.audio) item.appendChild(audioPlayer(check, 1, `${ref.id} check`));
    if (check?.image) item.appendChild(checkStill(check, 1, `${ref.id} check`));
    wrap.appendChild(item);
  }
  return wrap;
}

/** The Details fold (rp-fold, animated): the ticket description, for a card with no details of its own. */
function detailsFold(state, card, surface = 'home') {
  if (card.details) return { button: null, fold: null }; // PRO91: the ask's own details show inline, not behind a fold
  const text = findTicket(state, card.ids[0])?.task.description || '';
  if (!text.trim()) return { button: null, fold: null };
  const handle = handleOf(card);
  let open = detailsOpen.has(handle);
  const btn = el('button', 'rp-btn rp-fold-btn');
  btn.type = 'button';
  const fold = el('div', 'rp-fold');
  fold.id = `${surface}-rpAskDetails-${handle.replace(/[^A-Za-z0-9_-]/g, '_')}`; // unique per surface
  btn.setAttribute('aria-controls', fold.id);
  const inner = el('div', 'rp-fold-inner');
  inner.appendChild(el('div', 'rp-ask-details', text.trim()));
  fold.appendChild(inner);
  const apply = () => {
    btn.textContent = `Details ${open ? '▴' : '▾'}`;
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    fold.classList.toggle('rp-fold-open', open);
  };
  apply();
  btn.addEventListener('click', () => {
    open = !open;
    if (open) detailsOpen.add(handle); else detailsOpen.delete(handle);
    apply();
  });
  return { button: btn, fold };
}

/** The grey state of a held answer: "Saved: <label>" and an Undo button (Cmd/Ctrl+Z does the same). */
export function pendingBar(held, handle, li) {
  // The grey fade-in and the fade-out ending the window are CSS animations; a redraw midway resumes them where they were.
  const elapsed = Math.max(0, Date.now() - held.at);
  li?.style.setProperty('--rp-ask-in', `${-elapsed}ms`);
  li?.style.setProperty('--rp-ask-out', `${UNDO_MS - 180 - elapsed}ms`);
  const bar = el('div', 'rp-actions rp-ask-pending-bar');
  bar.setAttribute('role', 'status');
  bar.appendChild(el('span', 'rp-ask-pending-text', `Saved: ${held.label}`));
  const undo = button('Undo', 'rp-btn rp-ask-undo', () => undoAnswer(handle), 'Undo (Cmd+Z)');
  undo.dataset.undo = handle;
  bar.appendChild(undo);
  return bar;
}

/**
 * One decision card as an <li> for a review-style list: id(s), ticket title, question, media,
 * option buttons + Park (+ a free answer), Details fold, Dismiss.
 */
export function renderAskCard(state, card, redraw, surface = 'home') {
  const handle = handleOf(card);
  const t = typing.get(surface);
  const mode = t && t.handle === handle ? t.mode : null;
  const held = pendingAnswer(handle);
  const li = el('li', 'rp-review-item rp-ask' + (mode && !held ? ' rp-open' : '') + (held ? ' rp-ask-pending' : ''));
  li.dataset.ask = handle;
  liveState = state;
  registerCard(handle, li, redraw);
  const head = el('div', 'rp-row');
  for (const id of card.ids) {
    const b = button(id, 'rp-id rp-link', () => { const f = findTicket(state, id); if (f) openTaskDetail(f.task); }, `Open ${id}`);
    b.dataset.ticket = id;
    b.setAttribute('aria-label', `Open ticket ${id}`);
    head.appendChild(b);
  }
  head.appendChild(tagChip(card.tag?.area ? card.tag : { ...card.tag, area: card.kind === 'merge' ? 'merge' : '' }));
  if (card.by) head.appendChild(el('span', 'rp-chip rp-ask-by', `by ${shortDate(card.by)}`));
  const since = card.at ? shortDate(card.at) : '';
  if (since) head.appendChild(el('span', 'rp-review-since', `since ${since}`));
  li.appendChild(head);
  const titles = [...new Set(card.members.map(m => m.title).filter(Boolean))];
  li.appendChild(el('div', 'rp-ask-ticket', titles.join(' / ')));
  // FRO2246: ticket ids in the question and its details open the ticket.
  li.appendChild(el('div', 'rp-title rp-ask-q')).appendChild(textWithIds(card.text));
  if (card.details) li.appendChild(el('div', 'rp-ask-details rp-ask-details-inline')).appendChild(textWithIds(card.details.trim()));
  // AGE346: a merge question with nothing to show says why.
  if (card.noMedia) li.appendChild(el('div', 'rp-ask-details', `No media: ${card.noMedia}`));
  else if ((card.kind === 'merge' || card.mergePr) && !((card.media?.video || card.media?.audio || card.media?.image) && card.media?.project)) {
    // Older asks and legacy lines predate the rule.
    li.appendChild(el('div', 'rp-ask-details rp-ask-unproven', 'No clip or picture with a project attached: do not merge from this text alone.'));
  }
  const settles = settlesBlock(state, card);
  if (settles) li.appendChild(settles);
  const media = mediaBlock(card, state);
  if (media) li.appendChild(media);
  if (card.mergePr) {
    const a = el('a', 'rp-canvas-link', 'Open PR ↗');
    a.href = card.mergePr;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    li.appendChild(a);
  }
  const first = findTicket(state, card.ids[0]);
  const nextLine = el('div', 'rp-ask-next', nextStep(card, {
    task: first?.task,
    section: first?.section || '',
    isLive: liveEpics ? liveOwnerOf(storeDoc(), liveEpics) : undefined,
  }));
  nextLine.dataset.nextStep = 'ask';
  li.appendChild(nextLine);
  const { button: detailsBtn, fold } = detailsFold(state, card, surface);
  if (held) {
    li.appendChild(pendingBar(held, handle, li));
  } else if (mode) {
    li.appendChild(textBox(state, card, mode, redraw, surface));
  } else {
    const actions = el('div', 'rp-actions rp-ask-options');
    const startTyping = (m) => () => { typing.set(surface, { handle, mode: m }); redraw?.(); };
    for (const o of card.options || []) {
      const rec = card.recommend === o.key;
      const b = button(`${o.key}: ${o.text}${rec ? ' (recommended)' : ''}`, `rp-btn${rec ? ' rp-btn-primary' : ''} rp-ask-option`,
        () => answerOption(state, card, o.key, redraw), `Pick ${o.key}: saved on the ticket as the decision`);
      b.dataset.option = o.key;
      actions.appendChild(b);
    }
    if (card.kind === 'merge') {
      actions.appendChild(button('Merged', 'rp-btn rp-btn-primary', () => applyAnswer(state, card, 'done', '', redraw), 'You merged it: close the ask and note it on the ticket'));
    }
    const hasButtons = (card.options || []).length > 0 || card.kind === 'merge';
    actions.appendChild(button(hasButtons ? 'Other answer' : 'Answer', hasButtons ? 'rp-btn' : 'rp-btn rp-btn-primary',
      startTyping('answer'), 'Write an answer; it is saved on the ticket as a decision'));
    actions.appendChild(button('Park', 'rp-btn', startTyping('park'), 'Not now: move the ticket to backlog with the reason'));
    if (detailsBtn) actions.appendChild(detailsBtn);
    actions.appendChild(button('Dismiss', 'rp-btn', () => applyAnswer(state, card, 'dismiss', '', redraw),
      'No longer relevant: close the ask without a decision'));
    li.appendChild(actions);
  }
  if (fold && !held) li.appendChild(fold);
  return li;
}

/**
 * A merge ask closes itself once its PR merges: ask the dashboard server (gh, read-only) once per
 * link per page load and resolve merged ones through the normal save. Silent when the server or gh
 * cannot answer.
 */
export function checkMergedPrs(state, cards, redraw) {
  if (typeof fetch !== 'function' || location.protocol === 'file:') return;
  for (const card of cards) {
    for (const row of card.members) {
      if (!row.mergePr || prChecked.has(row.mergePr)) continue;
      prChecked.add(row.mergePr);
      fetch(`/api/pr-state?url=${encodeURIComponent(row.mergePr)}`)
        .then(r => (r.ok ? r.json() : null))
        .then((res) => {
          if (res?.state !== 'MERGED') return;
          const found = findTicket(state, row.id);
          if (!found) return;
          const closed = closeMergedAsks(found.task, url => (url === row.mergePr ? { state: 'MERGED' } : {}));
          if (closed.length) { commitReviewChange(found.task); redraw?.(); }
        })
        .catch(() => {});
    }
  }
}

// Open resolved-questions folds, by ticket id, so a re-render keeps them open.
const resolvedOpen = new Set();

/**
 * PRO107: a "Resolved questions" fold for one ticket (the task detail's Review panel): each dismissed or
 * answered question with how it ended, a hint saying whether Claude already acted on it, and Reopen.
 * Null when the ticket has none. Reopen puts the question back in the For you list; it is refused once the
 * follow-up filed from it has started.
 */
export function renderResolvedAsks(state, task) {
  const rows = resolvedTaskAsks(task);
  if (!rows.length) return null;
  const id = task.taskId || task.id;
  const wrap = el('div', 'rp-resolved-asks');
  wrap.dataset.resolvedAsks = id;
  let open = resolvedOpen.has(id);
  const btn = el('button', 'rp-btn rp-fold-btn');
  btn.type = 'button';
  const fold = el('div', 'rp-fold');
  fold.id = `rpResolvedAsks-${String(id).replace(/[^A-Za-z0-9_-]/g, '_')}`;
  btn.setAttribute('aria-controls', fold.id);
  const inner = el('div', 'rp-fold-inner');
  const list = el('ul', 'rp-ask-settles');
  for (const row of rows) {
    const item = el('li', 'rp-ask-settle');
    item.dataset.ask = `${id}#${row.key}`;
    item.appendChild(el('div', 'rp-title rp-ask-q', row.text));
    const how = row.state === 'dismissed' ? 'Dismissed' : row.answer ? `${row.state[0].toUpperCase()}${row.state.slice(1)}: ${row.answer}` : `${row.state[0].toUpperCase()}${row.state.slice(1)}`;
    item.appendChild(el('div', 'rp-ask-details', how));
    if (row.images.length) {
      const thumbs = el('div', 'td-note-thumbs');
      row.images.forEach((rel, i) => thumbs.appendChild(buildThumb(noteImageUrl(rel), `Answer image ${i + 1}`)));
      item.appendChild(thumbs);
    }
    item.appendChild(el('div', 'rp-ask-next', reopenHint(task, row).line));
    const actions = el('div', 'rp-actions');
    actions.appendChild(button('Reopen', 'rp-btn', () => {
      try {
        reopenAsk(task, row.key, { lookup: tid => findTicket(state, tid) });
      } catch (e) { showEvidenceToast(e.message); return; }
      task.updated = todayStr();
      commitReviewChange(task);
    }, 'Put this question back in the For you list; what Claude already did from it stays'));
    item.appendChild(actions);
    list.appendChild(item);
  }
  inner.appendChild(list);
  fold.appendChild(inner);
  const apply = () => {
    btn.textContent = `Resolved questions (${rows.length}) ${open ? '▴' : '▾'}`;
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    fold.classList.toggle('rp-fold-open', open);
  };
  apply();
  btn.addEventListener('click', () => {
    open = !open;
    if (open) resolvedOpen.add(id); else resolvedOpen.delete(id);
    apply();
  });
  wrap.appendChild(btn);
  wrap.appendChild(fold);
  return wrap;
}

/** Count the decisions waiting (tab title, favicon, Home tab, app badge) and look up merged PRs; called on every tasks render. */
export function refreshAsks(state) {
  liveState = state;
  const cards = asksFromState(state);
  updateAsksBadge(cards.length);
  checkMergedPrs(state, cards, () => refreshAsks(state));
}

// ----- Badges: tab title "(N) ...", favicon dot with N, Home tab count, installed-app badge -----
let baseTitle = null;
let baseIcon = null;
let shownCount = -1;

/** Show `n` on the tab title, favicon, Home tab and app badge (0 clears them). */
export function updateAsksBadge(n) {
  if (typeof document === 'undefined' || n === shownCount) return;
  shownCount = n;
  if (baseTitle === null) baseTitle = document.title.replace(/^\(\d+\)\s*/, '');
  document.title = n ? `(${n}) ${baseTitle}` : baseTitle;
  for (const [id, name] of [['homeTabBtn', 'Home']]) {
    const tab = document.getElementById(id);
    if (!tab) continue;
    let badge = tab.querySelector('.rp-tab-badge');
    if (n && !badge) { badge = el('span', 'rp-tab-badge'); tab.appendChild(badge); }
    if (badge) {
      badge.textContent = n ? String(n) : '';
      badge.hidden = !n;
      tab.setAttribute('aria-label', n ? `${name}, ${n} decision${n === 1 ? '' : 's'} for you` : name);
    }
  }
  try {
    if (n) navigator.setAppBadge?.(n)?.catch?.(() => {}); else navigator.clearAppBadge?.()?.catch?.(() => {});
  } catch { /* not supported */ }
  drawFavicon(n);
}

function drawFavicon(n) {
  const link = document.querySelector('link[rel="icon"]');
  if (!link) return;
  if (baseIcon === null) baseIcon = link.href;
  if (!n) { link.href = baseIcon; return; }
  const img = new Image();
  img.onload = () => {
    if (shownCount !== n) return;
    try {
      const size = 64;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, size, size);
      const r = 19;
      ctx.fillStyle = '#d92d20';
      ctx.beginPath();
      ctx.arc(size - r, r, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = `bold ${n > 9 ? 22 : 28}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(n > 99 ? '99+' : String(n), size - r, r + 1);
      link.href = canvas.toDataURL('image/png');
    } catch { /* canvas unavailable: title still shows the count */ }
  };
  img.src = baseIcon;
}
