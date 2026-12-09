// home-card-info.js — the small "i" button in an Overview card's head and the tooltip it opens (PRO152 follow-up:
// one "Videos" card explaining its pipeline). The tooltip is a role="tooltip" element the button points at with
// aria-describedby, like the Home tooltips (.hr-tip). It opens on hover or keyboard focus, Enter / Space / a click
// pins it open, and Esc (or a click elsewhere) closes it. The text's lines are separate paragraphs.

import { el } from './home-overview-cards.js';

let uid = 0;

/** Add the info button and its tooltip to `head`. Returns { dispose }. */
export function attachCardInfo(head, { title, text }) {
  const id = `hmCardTip-${++uid}`;
  const btn = el('button', 'hm-ov-info', 'i');
  btn.type = 'button';
  btn.dataset.hmKey = `ov-info-${id}`;
  btn.setAttribute('aria-label', `How ${title} works`);
  btn.setAttribute('aria-expanded', 'false');
  btn.setAttribute('aria-controls', id);
  btn.setAttribute('aria-describedby', id);
  const tip = el('div', 'hm-ov-tip');
  tip.id = id;
  tip.setAttribute('role', 'tooltip');
  tip.hidden = true;
  for (const line of String(text).split(/\r?\n/).map(l => l.trim()).filter(Boolean)) tip.appendChild(el('p', '', line));
  head.append(btn, tip);

  let pinned = false;
  let timer = 0;
  const isOpen = () => !tip.hidden;
  const onDoc = (e) => {
    if (e.key === 'Escape' && isOpen()) { e.preventDefault(); e.stopPropagation(); pinned = false; show(false); btn.focus({ preventScroll: true }); }
  };
  const onDown = (e) => { if (isOpen() && !head.contains(e.target)) { pinned = false; show(false); } };
  function show(on) {
    clearTimeout(timer);
    tip.hidden = !on;
    btn.setAttribute('aria-expanded', String(on));
    document.removeEventListener('keydown', onDoc, true);
    document.removeEventListener('pointerdown', onDown, true);
    if (on) { document.addEventListener('keydown', onDoc, true); document.addEventListener('pointerdown', onDown, true); }
  }
  btn.addEventListener('click', () => { pinned = !pinned; show(pinned); });
  btn.addEventListener('mouseenter', () => { clearTimeout(timer); timer = setTimeout(() => show(true), 250); });
  btn.addEventListener('mouseleave', () => { clearTimeout(timer); if (!pinned) show(false); });
  btn.addEventListener('focus', () => { if (btn.matches(':focus-visible')) show(true); });
  btn.addEventListener('blur', () => { if (!pinned) show(false); });
  return { dispose() { show(false); } };
}
