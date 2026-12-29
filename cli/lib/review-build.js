/**
 * cli/lib/review-build.js — PRO256: which configured app builds really have a merged check's change.
 * The check's project names its tickets, their PR links name merge commits (config.json `buildFreshness`
 * rules say in which repo), and each app says what it was built from (`BuildCommit` in its own Info.plist).
 * A build that records no commit is never taken to contain a change.
 */

import os from 'node:os';
import path from 'node:path';
import { readTasksText } from '../../shared/tasks-files.js';
import { matchPr, shortDay } from '../../shared/build-freshness.js';
import { prUrlsOf } from '../../shared/ticket-summary.js';
import { splitLeadingTicketId } from '../../shared/leading-ticket-id.js';
import { commitInfo, defaultRun, findMergeCommit, readFreshnessRules, readPlistKey } from './build-freshness.js';

const expandHome = (p) => (String(p).startsWith('~/') ? path.join(os.homedir(), String(p).slice(2)) : String(p));

/**
 * The tickets whose PRs a check (or ask) on `project` is about: the "<ID>: " child an epic's rolled-up line
 * names, else the ticket that holds it and everything under it.
 */
export function ticketsForProject(tasks, project) {
  const byId = new Map(tasks.map(t => [t.id, t]));
  const out = new Map();
  const addTree = (root) => {
    const queue = [root];
    while (queue.length) {
      const t = queue.shift();
      if (out.has(t.id)) continue;
      out.set(t.id, t);
      queue.push(...tasks.filter(c => c.parentId === t.id));
    }
  };
  for (const t of tasks) {
    for (const line of [...(t.checks || []), ...(t.asks || [])]) {
      if (line?.project !== project) continue;
      const lead = splitLeadingTicketId(line.text || line.question || '');
      const child = lead && byId.get(lead.id);
      if (child) out.set(child.id, child); else addTree(t);
    }
  }
  return [...out.values()];
}

/** The merge commits a build needs for `project`: [{ url, rule, number, repo, sha, at }]. Unmerged and unmatched links are left out. */
export function mergesForProject(tasks, rules, project, run = defaultRun) {
  const out = [];
  const seen = new Set();
  for (const ticket of ticketsForProject(tasks, project)) {
    for (const url of prUrlsOf(ticket)) {
      if (seen.has(url)) continue;
      seen.add(url);
      const hit = matchPr(rules, url);
      if (!hit) continue;
      const repo = expandHome(hit.rule.repo);
      const merge = findMergeCommit(repo, hit.number, run);
      if (merge) out.push({ url, rule: hit.rule, number: hit.number, repo, ...merge });
    }
  }
  return out;
}

/** True when the app at `app` records a commit that has every one of `merges`. */
export function buildHas(app, merges, run = defaultRun) {
  const plist = path.join(app, 'Contents', 'Info.plist');
  return merges.every((m) => {
    const value = readPlistKey(plist, String(m.rule.buildCommit.key || 'BuildCommit'), run).replace(/-dirty$/, '');
    if (!/^[0-9a-f]{7,40}$/i.test(value) || !commitInfo(m.repo, value, run)) return false;
    return run('git', ['-C', m.repo, 'merge-base', '--is-ancestor', m.sha, value]).code === 0;
  });
}

/** The plain refusal when no configured build has the change. */
export function tooOldMessage(merges) {
  const newest = merges.reduce((a, b) => (Date.parse(b.at) > Date.parse(a.at) ? b : a));
  const day = shortDay(newest.at);
  const update = newest.rule.updateCommand ? ` To update it, run: ${newest.rule.updateCommand}` : '';
  return `No app build has this change yet (PR #${newest.number}${day ? `, merged ${day}` : ''}), so nothing was opened.${update}`;
}

/**
 * Narrow `apps` to the builds that have the change behind `project`'s check: { apps } (all of them when the
 * change cannot be named) or { apps: [], tooOld: <message> }.
 */
export function appsWithChange(dataRoot, project, apps, run = defaultRun) {
  const rules = readFreshnessRules(dataRoot);
  if (!project || !rules.length) return { apps };
  let tasks;
  try { tasks = JSON.parse(readTasksText(dataRoot)).sections.flatMap(s => s.tasks || []); } catch { return { apps }; }
  const merges = mergesForProject(tasks, rules, project, run);
  if (!merges.length) return { apps };
  const good = apps.filter(a => buildHas(a, merges, run));
  return good.length ? { apps: good } : { apps: [], tooOld: tooOldMessage(merges) };
}
