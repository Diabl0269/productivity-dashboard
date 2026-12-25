/**
 * shared/chat-check.js — FRO3102 (kind proof-misses-claim): a check about the AI chat carries the conversation.
 *
 * The app's test-mode `saveProject` command with `chat: true` writes the chat into the bundle (`<name>.agsproj/review-chat.json`) and
 * opens it with the project, so whoever judges the check need not type a conversation first. A check whose text is
 * about the AI chat and whose attached project has no such file is refused, unless it says why it needs none
 * (`noChat`, --check-no-chat). Checks with no project are the project gate's business, not this one.
 * Applied to new checks only, never to stored ones. Pure (no fs, no DOM): the caller passes `hasChat`.
 */

export const REVIEW_CHAT_FILE = 'review-chat.json';

const CHAT_CHECK_RE = [
  /\bAI (?:panel|chat|assistant|field|card|message)s?\b/i,
  /\bsynthy\b/i,
  /\bassistant\b/i,
  /\bchat (?:panel|field|message|chip|card)s?\b/i,
  /\bmessage field\b/i,
  /\b(?:your(?: (?:earlier|first|last|sent))?|earlier|sent) message\b/i,
  /\b(?:edit plan|song plan|song) cards?\b/i,
];

/** Does the check's text talk about the AI chat? */
export const isChatCheckText = (text) => CHAT_CHECK_RE.some(re => re.test(String(text ?? '')));

/** A check's `noChat` reason: why it needs no saved conversation (3-200 chars after trim); '' when fine. */
export const noChatReasonError = (v, label = 'noChat') => {
  if (typeof v !== 'string') return `${label} must be a string (the reason the check needs no saved conversation)`;
  const n = v.trim().length;
  return n < 3 || n > 200 ? `${label} must be 3-200 characters (why the check needs no saved conversation), got ${n}` : '';
};

/**
 * `items`: normalized checks ({ text, project?, noChat?, taste? }), --result-json ones first, then the --check
 * ones; `flagStart` is the index of the first --check one, so a line names the N its flags take.
 * `hasChat(project)` says whether that bundle holds review-chat.json. `label` names every item instead (the
 * --held-pr check, which has no N). Returns the refusal text, or null.
 */
export function chatCheckProblem(items, { hasChat, flagStart = 0, label = '' } = {}) {
  const bad = [];
  (items || []).forEach((c, i) => {
    if (!c?.project || c.noChat || !isChatCheckText(c.text) || hasChat(c.project)) return;
    const where = label || (c.taste ? 'taste: line' : i < flagStart ? `--result-json check ${i + 1}` : `check ${i - flagStart + 1}`);
    bad.push(`  - ${where}: "${c.text}" (no ${c.project}/${REVIEW_CHAT_FILE})`);
  });
  if (!bad.length) return null;
  return `${bad.length} check(s) are about the AI chat, but the attached project has no ${REVIEW_CHAT_FILE}, so Tal would have to type the conversation first:\n`
    + bad.join('\n')
    + `\nSave the project again with the conversation in it (add \`save_project_chat: true\` to the ui-verify scenario, or \`chat: true\` to the saveProject command: it writes ${REVIEW_CHAT_FILE} into the .agsproj) `
    + 'and attach that one with --check-project N=<path>. '
    + 'If the check needs no saved conversation (a signed-out notice, an empty chat, a check that starts a fresh conversation, '
    + 'or a check that only names "Ask Synthy" in a menu), say why: --check-no-chat N="<why>" (3-200 chars; '
    + 'on a --result-json check: "noChat"; pass a taste: line as --check to give it one). '
    + (label ? 'The try-steps check takes the project, and its noChat, from the first check of this review (else of the ticket) that has one. ' : '')
    + '(--force "<why>" overrides and is recorded on the ticket.)';
}
