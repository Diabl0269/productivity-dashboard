// check-evidence.js — "Open project" / "Play video" buttons for a review check that carries
// a saved project and a short video (paths under CH_HOME/evidence, see shared/review.js).
// Used by the Plan page check grid and the review panel in the task detail.

import { projectName } from '../../shared/review.js';
import { isMergeDecisionCheck } from '../../shared/merge-decision.js';

let toastTimer = null;

/** Same toast element the Plan page uses (#runPlanToast), created on demand. */
export function showEvidenceToast(message) {
  let toast = document.getElementById('runPlanToast');
  if (!toast) {
    toast = document.createElement('div');
    toast.className = 'rp-toast';
    toast.id = 'runPlanToast';
    toast.setAttribute('role', 'status');
  }
  // PRO245: an open modal dialog draws over the page, so the message goes inside it.
  const host = document.querySelector('dialog.ckp[open]') || document.body;
  if (toast.parentElement !== host) host.appendChild(toast);
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 3200);
}

/** A check's design board (--check-link) as a link. */
export function checkLink(check) {
  const a = document.createElement('a');
  a.className = 'rp-canvas-link rp-check-link';
  a.href = check.link.url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.textContent = `${check.link.label || 'Design board'} ↗`;
  a.title = check.link.url;
  return a;
}

/** "Agent verified 3 Nov" (or "Agent: failed"), with the agent's note as its tooltip. */
export function agentBadge({ agentVerified: av }) {
  const failed = av.result === 'fail';
  const when = new Date(av.at);
  const short = isNaN(when) ? '' : ' ' + when.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  const badge = document.createElement('span');
  badge.className = 'rp-check-agent' + (failed ? ' rp-check-agent-fail' : '');
  badge.textContent = failed ? 'Agent: failed' : `Agent verified${short}`;
  badge.title = av.note;
  return badge;
}

/** "/evidence/<rel>" with each path segment encoded. */
export function evidenceUrl(rel) {
  return '/evidence/' + String(rel).split('/').filter(Boolean).map(encodeURIComponent).join('/');
}

/** "just now", "5 minutes ago", "2 hours ago", "3 days ago" for an ISO time; '' when unparseable. */
export function ageText(iso, now = Date.now()) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const mins = Math.max(0, Math.round((now - t) / 60000));
  if (mins < 1) return 'just now';
  const unit = (n, word) => `${n} ${word}${n === 1 ? '' : 's'} ago`;
  if (mins < 60) return unit(mins, 'minute');
  if (mins < 60 * 48) return unit(Math.round(mins / 60), 'hour');
  return unit(Math.round(mins / 1440), 'day');
}

/** The toast text for a successful open-project response. */
export function openedMessage(res, now = Date.now()) {
  const miss = res?.branchMissing ? `No build of branch ${res.branchMissing} found; ` : '';
  if (!res || !res.app) return `${miss}Opened with the default app`;
  const name = String(res.app).split('/').filter(Boolean).pop();
  if (res.branch) return `Opened in the build of branch ${res.branch} (${name})`;
  const age = ageText(res.builtAt, now);
  if (miss) return `${miss}opened the newest build${age ? ` from ${age}` : ''} (${name})`;
  const other = res.running ? `. Another copy is already running (${res.running}), so the project may have opened there: quit it and press Open project again` : '';
  return `${age ? `Opened in the build from ${age} (${name})` : `Opened in ${name}`}${other}`;
}

/** Ask the server to open a saved project; toasts the build used, or the error text. */
export async function openProject(project, { toast = showEvidenceToast, fetchFn = fetch, held = null } = {}) {
  try {
    const resp = await fetchFn('/api/open-project', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...(project ? { path: project } : {}),
        ...(held?.pr || held?.branch ? { branch: held.branch || '', pr: held.pr || '' } : {}),
        ...(held?.buildApp ? { buildApp: held.buildApp } : {}), // FRO2246: the branch build the review registered
      }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.error || `Could not open the project (HTTP ${resp.status})`);
    toast(openedMessage(data));
  } catch (e) {
    toast(`Could not open the project: ${e.message}`);
  }
}

function button(text, label, className = 'rp-btn ce-btn') {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = className;
  btn.textContent = text;
  btn.setAttribute('aria-label', label);
  return btn;
}

/** "Open project" button for one project; `label` names what it opens for screen readers. */
export function openProjectButton(project, label, held) {
  // WEB56: `held` is required ({ pr, branch, buildApp } of an unmerged PR, or null) so a caller cannot forget it.
  if (held === undefined) throw new Error('openProjectButton needs a held argument (an unmerged PR\'s held data, or null)');
  const btn = button('Open project', label || `Open project ${projectName(project)}`);
  btn.title = `Open ${project} in the newest build that has the change`;
  btn.held = held;
  // PRO101: held-pr-ui sets `btn.held` ({ pr, branch }) while the PR is unmerged and clears it on MERGED.
  btn.addEventListener('click', () => openProject(project, { held: btn.held }));
  return btn;
}

/** AGE162: "Open project" for a held check with no saved project: opens the build of its PR branch, no project. */
export function openBranchButton(held, text) {
  if (isMergeDecisionCheck(text)) return null; // AGE219: nothing to open, only a merge decision
  const where = held?.branch ? `branch ${held.branch}` : 'its PR branch';
  const btn = button('Open project', `Open the build of ${where} (no saved project)`);
  btn.title = `Open the build of ${where} (no saved project)`;
  btn.held = held;
  btn.branchOnly = true;
  btn.addEventListener('click', () => openProject(null, { held: btn.held }));
  return btn;
}

/** The inline player for a check's (or a decision's) video; pressing the button again removes it. */
export function playVideoButton(check, number, host, label = `check ${number}`) {
  const btn = button('Play video', `Play video for ${label}`);
  btn.setAttribute('aria-pressed', 'false');
  btn.title = `Play ${check.video}`;
  let video = null;
  btn.addEventListener('click', () => {
    if (video) {
      video.pause();
      video.remove();
      video = null;
      btn.textContent = 'Play video';
      btn.setAttribute('aria-label', `Play video for ${label}`);
      btn.setAttribute('aria-pressed', 'false');
      return;
    }
    video = document.createElement('video');
    video.className = 'ce-video';
    video.controls = true;
    video.autoplay = true;
    video.muted = true;
    video.setAttribute('muted', '');
    video.setAttribute('playsinline', '');
    video.preload = 'metadata';
    video.setAttribute('aria-label', `Video for ${label}`);
    video.src = evidenceUrl(check.video);
    host.appendChild(video);
    btn.textContent = 'Hide video';
    btn.setAttribute('aria-label', `Hide video for ${label}`);
    btn.setAttribute('aria-pressed', 'true');
  });
  return btn;
}

/**
 * An inline <audio controls> player for a check's audio (always shown, no button; the same place Play video sits).
 * BAC204: a check with named clips gets one player per clip, each under its visible name.
 */
export function audioPlayer(check, number, label = `check ${number}`) {
  if (check.clips?.length) {
    const list = document.createElement('div');
    list.className = 'ce-clips';
    for (const clip of check.clips) {
      const row = document.createElement('div');
      row.className = 'ce-clip';
      const name = document.createElement('span');
      name.className = 'ce-clip-name';
      name.textContent = clip.label;
      row.appendChild(name);
      row.appendChild(audioPlayer({ audio: clip.audio }, number, `${label}: ${clip.label}`));
      list.appendChild(row);
    }
    return list;
  }
  const audio = document.createElement('audio');
  audio.className = 'ce-audio';
  audio.controls = true;
  audio.preload = 'metadata';
  audio.setAttribute('aria-label', `Audio for ${label}`);
  audio.title = check.audio;
  audio.src = evidenceUrl(check.audio);
  // PRO208: a clip the browser cannot play says so and still offers the file, instead of a dead player.
  audio.addEventListener('error', () => {
    if (audio.nextElementSibling?.classList.contains('ce-audio-fail')) return;
    const note = document.createElement('div');
    note.className = 'ce-audio-fail rp-check-muted';
    note.setAttribute('role', 'status');
    note.append('This clip would not play here. ');
    const a = document.createElement('a');
    a.href = evidenceUrl(check.audio);
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = 'Open the file';
    note.appendChild(a);
    audio.after(note);
  });
  return audio;
}

/** FRO2246: a check's still (--check-image): a thumbnail that opens full size in a new tab. */
export function checkStill(check, number, label = `check ${number}`) {
  const a = document.createElement('a');
  a.className = 'ce-still-link';
  a.href = evidenceUrl(check.image);
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.title = `Open ${check.image} full size`;
  const img = document.createElement('img');
  img.className = 'ce-still';
  img.src = evidenceUrl(check.image);
  img.alt = `Still for ${label}`;
  img.loading = 'lazy';
  a.appendChild(img);
  return a;
}

/**
 * FRO2246: a branch with no build is shown plainly on its Open project buttons: disabled, "No build of
 * branch X", never a green button that would open main's build.
 */
export function markBranchBuildMissing(buttons, branch) {
  for (const b of buttons || []) {
    b.textContent = `No build of branch ${branch}`;
    b.disabled = true;
    b.classList.add('ce-btn-missing');
    b.title = `No build of branch ${branch} yet: the review session builds it. Main's build lacks the change, so nothing opens.`;
    b.setAttribute('aria-label', b.title);
  }
}

/** Small header row for a group of checks sharing a project: "Project: end.agsproj" and one Open project button. */
export function projectGroupHeader(project, className = 'ce-group-head') {
  const row = document.createElement('div');
  row.className = className;
  const name = document.createElement('span');
  name.className = 'ce-group-name';
  name.textContent = `Project: ${projectName(project)}`;
  name.title = project;
  row.appendChild(name);
  row.appendChild(openProjectButton(project, `Open project ${projectName(project)}`, null)); // the checks' heldPrChip fills btn.held
  return row;
}
