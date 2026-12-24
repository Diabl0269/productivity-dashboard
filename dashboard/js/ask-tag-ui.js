// ask-tag-ui.js — AGE220: the tag chip on each card (area + what it asks of you). Rules: shared/ask-tags.js.
// The filter by tag is the Tag menu of the Checks page (checks-controls.js).

import { tagOfReview, tagText, TAG_ACTIONS } from '../../shared/ask-tags.js';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

/** Chip text: the tag ("Marketing · Watch"); a card with no area keeps "Decision" (plus its action). */
export function tagChipText(tag, fallback = 'Decision') {
  if (tag?.area) return tagText(tag);
  return tag?.action ? `${fallback} · ${TAG_ACTIONS[tag.action]}` : fallback;
}

/** The small tag chip of a card. */
export function tagChip(tag, fallback = 'Decision') {
  const chip = el('span', `rp-chip rp-ask-kind rp-tag${tag?.area ? ` rp-tag-${tag.area}` : ''}`, tagChipText(tag, fallback));
  chip.dataset.tag = tag?.area || '';
  if (tag?.action) chip.dataset.action = tag.action;
  chip.title = tag?.overridden ? 'Tag set with ch tasks ask --tag' : 'Worked out from the ticket and what is attached';
  return chip;
}

/** The tag of a review card (ticket with checks): from the doc, its epic and its children. */
export function reviewTag(ctx, item) {
  const tasks = (ctx.doc?.sections || []).flatMap(s => s.tasks || []);
  const task = tasks.find(t => t.id === item.id);
  if (!task) return { area: '', action: '' };
  const epic = tasks.find(t => t.id === task.parentId);
  return tagOfReview(task, epic, tasks.filter(t => t.parentId === task.id));
}

