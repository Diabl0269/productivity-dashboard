/**
 * cli/commands/tasks.js
 * Task management subcommands for the ch CLI.
 *
 * Usage: ch tasks <subcommand> [args...]
 *
 * Subcommands:
 *   list [--section S] [--priority P] [--active] [--json]
 *   get <id> [--json]
 *   add "<title>" (--project slug | --no-project) [--section todo] [--priority medium] [--type task] [--parent T1] [--description "..."] [--color "#RRGGBB"]
 *              [--due YYYY-MM-DD] [--start YYYY-MM-DD] [--jira PROJECT-123] [--log-time 30m|2h]
 *              [--recur daily|weekly|monthly] [--recur-interval N] [--add-note "..."]
 *              [--blocked] [--waiting-on "..."] [--label L] [--link URL] [--link-label "..."] [--blocked-by T1]
 *              [--review-of T1]
 *   (add/update also take --lane <slug> and update --clear-lane: run-plan lane)
 *   (update on an epic also takes --auto-priority <high|normal|low> and --auto-rank <n> / --clear-auto-rank: its place in the Auto queue)
 *   (an epic needs a lane and a model:<tier> label naming its orchestrator)
 *   runplan [--json]
  stale [--days 30] [--json]   open tickets untouched for N days (age, epic), oldest first
 *   pages [--project <slug>] [--stale] [--json]   every Home map box: has a page / stale / missing / no page set
 *   stale [--days N] [--json]
 *   notes [--ticket ID] [--json]       list unsent review notes, and answered asks on done / review / archive tickets nothing picked up yet
 *   notes route [--ticket ID] [--json] show which epic each unsent note (or such an answer) would be filed under
 *   notes send [--ticket ID] [--json]  file them (File review): one ticket per note or answer, under its area's epic
 *   notes prep [--ticket ID] [--json]  route + flags (spike epic, no area, over-full epic) + duplicate hints, before send (PRO105)
 *   notes fill <id> --json <file>       fill the empty slots of a filed ticket's skeleton (title, notice, why, check, technical); a JSON array fills several (PRO185)
 *   notes unfilled [--json]             open tickets whose skeleton is still empty (PRO194)
 *   notes report --since <ISO> [--apply-auto] [--json]  after send: note -> ticket lines, raw titles, 5d verified/skipped, not investigated, epics Ready for `auto`
  notes add <id> "<text>" [--kind fix|idea|design] [--check N] [--area <lane>]
  notes add --free "<text>" --project <slug> [--kind K] [--area <lane>] [--where <box>] [--image <file>]   a note with no ticket (free#n, PRO121)
  notes edit <id>#<n> | free#<n> ["<text>"] [--kind fix|idea|design]
  notes dismiss <id>#<n> | <id>#ask<n> | free#<n>   (ask: drops an answered question the notes run would file)
  (list, route, send, prep and report include free notes; --ticket free limits them to free notes)
  review <id> [--shipped "..."]... [--left "..."]... [--tests "..."]... [--ci "..."]
 *       [--proven "..."]... [--kinds "..."]... [--unverified "..."]... [--risk "..."]... [--fixed "..."]... [--opened "..."]... [--check "..."]...
 *              [--check-project N=<path>]... [--check-video N=<path>]... [--check-audio N=[<label>=]<path>]... [--check-no-ref N=<reason>]... [--check-measured N=<number>]... [--check-no-video N=<reason>]... [--check-no-project N=<reason>]... [--check-no-chat N=<reason>]...   (N = the Nth --check; path under $CH_HOME/evidence)
 *              [--check-image N=<still>]... [--check-link N=<url>]... [--check-verify N=<how you ran it>]...   (FRO2246: every check carries a clip/still/audio or a no-video reason, and was tried by you unless it is Tal's taste question)
 *              [--build-app <path to the branch's .app>]   (FRO2246: with --held-pr, the branch build Open project opens; registered in config.json reviewProjectApps)
 *              [--no-checks "<reason>"] [--clear-unverified] [--resolve-unverified N] [--force]
 *              [--held-pr "<why>" --try-steps "<steps>"] [--add-link URL] [--link-label "..."]   (PRO70: an open PR link refuses review unless --held-pr with --try-steps (AGE162, 40+ chars); adds the check 'Try on branch X: <steps>', which takes the project and video of the review's other checks)
 *              [--evidence <path>]...   (PRO37: a ui/audio ticket needs --evidence or tagged --unverified lines; --force "<why>" overrides)
 *              [--result-json '<json>'] [--file-left] [--design-link URL] [--json]   (ship a ticket into "Ready for review")
 *              [--ask "<question for Tal>"]... [--ask-by YYYY-MM-DD]   (PRO73: each --ask shows in the Plan page's For you list; PRO86: a needs-tal: taste: line becomes a check)
 *       (AGE363: refuses a check that is a statement not a question, per-theme (or a pair differing only by theme), a gap/alignment check with no --check-image, a test run, or a no-video reason resting on a test or "until then"; --allow-check-owner overrides)
 *       needs at least one --check (or checks in --result-json, or checks already on the ticket) unless --no-checks "<reason>" says why
 *       there is nothing to check (stored as noChecksReason). Refuses a ticket with unchecked subtasks unless --force.
 *   ask <id> "<question>" [--ask-by YYYY-MM-DD] [--merge-pr URL [--build-app <path.app>]]   leave a decision for Tal (Plan page: For you; options, media, details: tasks-asks.js)
 *   answer <id> [<key>] <A|reply> [--done | --dismiss | --park]     resolve it; the answer drives the work (decision, follow-up, park)
 *   answer <id> <key> --reopen                                      put a dismissed / answered question back to open
 *   interpret <id> "<reading>"   record an Interpretation: line; Plan page card OK / Not this, never blocks (tasks-interpret.js)
 *   asks [--ticket ID] [--refresh] [--json]                          open asks; --refresh closes merge asks whose PR merged
 *   done <id> [--force]            refuses unchecked subtasks (list + --promote-subtask hint), a review ticket with unticked checks/unsent notes, and an epic with unticked checks, unless --force; warns about open tickets left under it
 *   move <id> <section> [--force]  same refusal when moving to done
 *   promote <epicId>               move that epic's own backlog tickets to todo (a parked or backlog epic; never a "later" bucket)
 *   (done / move done / update --parent|--clear-parent / ticking the last check also close the parent epic when nothing
 *    under it is open: to review if it has a result or checks, else to done)
 *   update <id> [--description "..."] [--add-description "..."] [--title "..."] [--priority P] [--type T] [--parent T1] [--clear-parent]
 *              [--color "#RRGGBB"] [--clear-color]
 *              [--due YYYY-MM-DD] [--clear-due] [--start YYYY-MM-DD] [--clear-start]
 *              [--jira PROJECT-123] [--clear-jira] [--log-time 30m|2h] [--set-logged 2h] [--clear-logged]
 *              [--recur daily|weekly|monthly] [--recur-interval N] [--clear-recur]
 *              [--add-note "..."] [--remove-note N] [--clear-notes]
 *              [--note-image <file>]... (with --add-note / --edit-note: attach png/jpg/webp/gif, max 8 MB, copied to <CH_HOME>/attachments/<id>/)
 *              [--edit-note N --note-text "..."]   (replaces the text, keeps date and images, stamps "edited")
 *              [--decision "..."] [--remove-decision N] [--clear-decisions]
 *              [--remove-time-entry N] [--clear-time-entries]
 *              [--blocked] [--unblocked] [--waiting-on "..."] [--clear-waiting-on]
 *              [--add-label L] [--remove-label L] [--clear-labels]
 *              [--add-link URL] [--link-label "..."] [--remove-link N] [--clear-links]
                 adding (or re-adding) an open PR URL labels the ticket's unticked checks, and its copies on the epic, "not merged"
 *              [--add-blocked-by T1] [--remove-blocked-by T1] [--clear-blocked-by]
 *              [--add-subtask "text"] [--check-subtask N] [--uncheck-subtask N]
 *              [--remove-subtask N] [--clear-subtasks]
 *              [--edit-subtask N --subtask-text "..."]
 *              [--add-check "text" [--not-same "<why it is no repeat>"]] [--check-check N] [--uncheck-check N]
             [--verify-check N --verify-note "<how it was run>" [--verify-result pass|fail] [--verify-by name]] [--unverify-check N]
                 record that an AGENT ran check N (never ticks it; the tick stays Tal's); --unverify-check removes the marker
 *              [--remove-check N] [--clear-checks] [--check-all-checks]
             [--check-project N=<path>]... [--check-video N=<path>]... [--check-audio N=[<label>=]<path>]... [--check-no-ref N=<reason>]... [--check-measured N=<number>]... [--check-no-video N=<reason>]... [--check-no-project N=<reason>]...
                 attach (or replace) evidence on the Nth EXISTING check as `ch tasks get` lists it; same rules as review; text and tick unchanged
 *              [--check-project N=<path>]... [--check-video N=<path>]... [--check-audio N=[<label>=]<path>]... [--check-no-ref N=<reason>]... [--check-measured N=<number>]... [--check-no-video N=<reason>]... [--check-no-project N=<reason>]...   (N = the Nth existing check; attach or replace)
 *              [--review-of T1] [--clear-review-of] [--clear-result]
 *              [--clear-unverified] [--resolve-unverified N]   (edit result.unverified; an epic's lines are numbered as listed)
 *              [--resolve-left N]   (drop a settled result.left line, numbered as listed, and its epic's rolled-up copy)
 *              [--promote-subtask N [--parent EPIC | --promote-parent EPIC]]   (subtask N becomes its own task in todo; with
 *                  --promote-subtask, --parent/--promote-parent name the NEW task's parent, the ticket's own parent is not changed)
 *              [--force]   (finish a review ticket by ticking its last check even with open subtasks)
 *   set-priority <id> <low|medium|high>
 *   checks [--json]
 *   next-id
 *   dump [--active] [--json]
 *   export [--md]
 *   lint [--fix]
 *   archive-done
 */

import { parse } from '../lib/args.js';
import cmdNext from './tasks-next.js';
import cmdReady, { epicIsOpenForWork, moveTicketToTodo } from './tasks-ready.js';
import cmdPages from './tasks-pages.js';
import { cmdNotesPrep, cmdNotesReport, cmdNotesFill, cmdNotesUnfilled } from './tasks-notes-prep.js';
import { prepNotes } from '../../shared/notes-prep.js';
import { isFreeAdd, isFreeHandleArg, cmdFreeNoteAdd, cmdFreeNoteChange, freeEntryLine } from './tasks-free-notes.js';
import cmdNextStart from './tasks-next-start.js';
import cmdRunning from './tasks-running.js';
import cmdSweepIdle from './tasks-sweep-idle.js';
import cmdAutomations from './tasks-automations.js';
import { dependantsNeedingAsk } from '../../shared/dependant-wait.js';
import { readinessLabel, parkedEpics, emptyLaterEpics, parkedAfterClosing, openEpicReadiness, dependencyLoops, reviewFollowUpLoop, howToCheckText, autoByDefault, wantsAutoChoice, isAuto } from '../../shared/epic-ready.js';
import { cleanupPins, handPin, handUnpin } from '../../shared/pin-rules.js';
import { print, printErr, jsonOut, ok, die } from '../lib/output.js';
import { dataRoot } from '../lib/io.js';
import { reportLinkProblem } from '../lib/report-link.js';
import { wavFileRmsDb, clipLevelProblem } from '../lib/wav-level.js';
import { clipVerdict, measuredError } from '../lib/clip-verdict.js';
import { toEvidenceRel, resolveEvidence, readReviewApps, pickReviewApp, registerReviewApp, resolveBuildApp, readScriptRoots, readAlwaysOnPorts } from '../lib/evidence.js';
import { harnessNameProblem } from '../lib/harness-names.js';
import { turnkeyCheckProblem, missingScriptPaths } from '../../shared/turnkey-check.js';
import { checkFilingProblems, openCheckFilingProblems, openCheckFilingLines, storedChecksProblem, missingHeldBuildLines } from '../../shared/open-check-sweep.js';
import { boardCheckProblem, boardAnsweredProblem, boardSweepProblems, mentionsBoard } from '../../shared/board-check.js';
import fs from 'node:fs';
import os from 'node:os';
import { tasteLinesToChecks, foldTasteChecks } from '../lib/taste-checks.js';
import { readTasksDoc, layoutWarnings, migrateToSplit, splitDir } from '../../shared/tasks-files.js';
import {
  isValidTaskId,
  collectKnownPrefixes,
} from '../../shared/task-ids.js';
import {
  load, read, save, lockForSave, nextId, findTask, findAll, sectionById, flatTasks, todayStr,
} from '../lib/tasks-store.js';
import {
  SECTION_IDS, PRIORITIES, DEFAULT_TICKET_TYPE_ID, normalizeTicketTypes,
  isSectionId, isPriority, isHexColor, validateTasksDoc, normalizeTasksDoc,
  appendHistory, isJiraKey, RECURRENCE_FREQS, ENERGY_VALUES, isEnergy,
  isHttpsUrl, ensureSections, normalizeMeta, defaultMeta, isLaneSlug,
} from '../lib/schema.js';
import { normalizeModel } from '../../shared/model.js';
import { parseEstimate, formatEstimate } from '../lib/estimate.js';
import { estimatorForDoc } from '../lib/estimator.js';
import { estimateAtStartOf } from '../../shared/cost-estimate.js';
import { createTasksBackup, listTasksBackups, restoreTasksBackup, ensureBackupDir, backupFileName } from '../lib/backup.js';
import path from 'node:path';
import { storeImageFile, attachmentAbsPath } from '../../shared/note-images.js';
import { totalsLine, computeRunPlan, isLiveCheckedEpic, laneDisplayName, openEpicsWithoutLane, openEpicsWithoutModel } from '../../shared/run-plan.js';
import { resolveCreateProject } from '../../shared/project-required.js';
import { migrateTaskToProjectInDoc } from '../../shared/task-rename.js';
import { listenCheckProblem,
  REVIEW_SECTION, normalizeResult, normalizeCheckInput, noVideoReasonError, noProjectReasonError, noRefReasonError, splitLabelledAudio, soundCheckNamesClipsProblem, joinedClipProblem, checkUnclearProblem, checkSettingStepsProblem, checkProjectGateProblem, addChecks, resultLines, followUpsOf, reviewComplete, allChecksTicked, epicOf, rollUpIntoEpic, pruneSupersededChecks, epicsToUnpin,
  rollUpAfterClose, unpinFromPlan, epicNeedsTal, openDescendants, settleMechanicalChecks, resolveUnverified, clearUnverified, checkOwnerProblem, checkWorthReviewerProblems, REVIEW_DONE_FAST_MS, reviewClosedTooFast,
  toCheckLink, DESIGN_BOARD_RE, nothingForTal,
} from '../../shared/review.js';
import { openSubtasks, openSubtasksMessage, promoteSubtask } from '../../shared/subtasks.js';
import {
  NOTE_KINDS, addReviewNote, editReviewNote, setNoteState, parseNoteHandle, parseAskHandle, dismissAnswer, noteLine, unsentNotes, hasUnsentNotes, pendingReviewNotes,
} from '../../shared/review-notes.js';
import { planFiling, applyFiling, pendingAnswers } from '../../shared/review-filing.js';
import { loadLaneProjects } from '../lib/lane-projects.js';
import { proofGateProblem, proofLineMissing, PROOF_LINE_MISSING_TEXT, splitForceReason, isNeedsTalLine } from '../../shared/proof-gate.js';
import { parseNeedsTalLine } from '../../shared/needs-tal-lines.js';
import { unaskedLeftLines, embeddedNeedsTal, waitingLines, resolveLeft, dropRolledCopies } from '../../shared/waits-on-user.js';
import { syncCommands } from '../lib/sync-commands.js';
import { REASON_TAG_RE } from '../../shared/ask-check-overlap.js';
import { absorbIntoHeld } from '../../shared/check-repeats.js';
import { unansweredPickBlock, UNANSWERED_PICK_ALLOWED } from '../../shared/pick-close-guard.js';
import { chatCheckProblem, noChatReasonError, REVIEW_CHAT_FILE } from '../../shared/chat-check.js';
import { openPrGate, inheritHeldCheckEvidence, keepFoldedEvidence, NO_SYNTH_PROJECT } from '../lib/open-pr-gate.js';
import { stampLinkedPr } from '../lib/late-held-pr.js';
import { reviewOverlap, applyLinks, ticketAndEpic, checkRepeatMessage, reviewAskRepeatMessage } from '../lib/ask-overlap.js';
import { addAsk, askByError, askLines, countAsks, asksNotice, openAskBlock, bareWaitError } from '../../shared/asks.js';
import { cmdAsk, cmdAskEval, cmdAnswer, cmdAsks } from './tasks-asks.js';
import { cmdInterpret } from './tasks-interpret.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** After `task` closed: unpin it if it is an epic, and its epic once nothing under it is open. */
function autoUnpin(doc, task) {
  return unpinFromPlan(doc, epicsToUnpin(doc, task));
}

/** The likely cost recorded when a ticket starts (PRO60), so a later check can compare it with the real cost; never an error. */
function estimateAtStartFor(doc, task) {
  if (task.type === 'epic') return undefined;
  try { return estimateAtStartOf(estimatorForDoc(doc), task.id) ?? undefined; } catch { return undefined; }
}

/** An epic pins itself only when it starts (moves to in-progress): pins mean this week's focus (PRO61). */
function autoPinLaneEpic(doc, task, sectionId) {
  if (task.type !== 'epic' || sectionId !== 'in-progress') return false;
  if (!doc.meta) doc.meta = defaultMeta();
  doc.meta = normalizeMeta(doc.meta);
  const plan = doc.meta.dailyPlan;
  if (!Array.isArray(plan.taskIds)) plan.taskIds = [];
  if (plan.taskIds.includes(task.id)) return false;
  plan.taskIds.push(task.id);
  if (!plan.date) plan.date = todayStr();
  return true;
}

const unpinNote = (ids) => (ids.length ? ` (unpinned ${ids.join(', ')})` : '');

/** T191: done / move done / review / auto-finish refuse a ticket with unchecked subtasks unless --force. */
/**
 * Tal reviews tickets in the review section and ticks their checks; a session that closes one
 * (or an epic with unticked checks) takes that review away from him. Refuse unless --force.
 */
function assertReviewNotClosedBySession(task, fromSectionId, force) {
  if (force) return;
  const open = (task.checks || []).filter(c => c && !c.checked).length;
  if (fromSectionId === REVIEW_SECTION) {
    const notes = unsentNotes(task).length;
    if (open || notes) {
      die(`${task.id} is in review with ${open} unticked check(s) and ${notes} unsent note(s). Tal reviews it and ticks the checks himself; sessions must stop at \`ch tasks review\`. (--force only if Tal asked you to close it.)`);
    }
  }
  if (task.type === 'epic' && open) {
    die(`${task.id} is an epic with ${open} unticked check(s). Tal ticks those in review; sessions must not close it. (--force only if Tal asked you to.)`);
  }
}

/** AGE98: a ticket with an open ask never moves to Done (the ask would vanish from Tal's list unanswered). */
function assertNoOpenAsk(task) {
  const why = openAskBlock(task);
  if (why) die(why);
}

function assertNoOpenSubtasks(task, force) {
  if (!force && openSubtasks(task).length) die(openSubtasksMessage(task.id, task, { cli: true }));
}

/**
 * PRO180: every way a session closes a ticket (from `fromSectionId`) goes through this. A design pick with a
 * board and no recorded answer is refused; `--allow-unanswered-pick "<why>"` records the reason and lets it close.
 */
function assertPickAnswered(task, fromSectionId, allow) {
  const reason = allow?.trim();
  if (allow !== undefined && !reason) die('--allow-unanswered-pick needs a reason: --allow-unanswered-pick "<why>"');
  if (fromSectionId === 'done' || fromSectionId === 'archive') return;
  const why = unansweredPickBlock(task);
  if (!why) return;
  if (!reason) die(why);
  task.decisions = [...(task.decisions || []), { at: new Date().toISOString(), text: UNANSWERED_PICK_ALLOWED + reason }];
}

/**
 * PRO32: after a child closed (or left) epic `epicId`, close the epics that have nothing open
 * left (review when there is something to look at, else done) and unpin them.
 * Returns { epics: [{ id, from, to }], unpinned: [ids] }.
 */
function rollUpEpics(doc, epicId, opts) {
  const epics = rollUpAfterClose(doc, epicId, opts);
  const unpinned = epics.flatMap(m => autoUnpin(doc, findTask(doc, m.id).task));
  return { epics, unpinned: [...new Set(unpinned)] };
}

const epicNote = (epics) => epics.map(m => ` (epic ${m.id} now ${m.to === 'done' ? 'done' : 'in review'})`).join('');

/** Prefer description; fall back to legacy note. */
function taskDescription(task) {
  if (!task) return '';
  if (task.description != null && task.description !== '') return task.description;
  return task.note || '';
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function assertDueDate(value, flag) {
  if (value && !DATE_RE.test(value)) {
    die(`invalid ${flag} "${value}". Use YYYY-MM-DD`);
  }
}

function assertTaskId(value, flag, doc = null) {
  const known = doc ? collectKnownPrefixes(doc.meta?.projects) : undefined;
  if (!isValidTaskId(value, known)) {
    die(`invalid ${flag} "${value}". Must be a valid task id (e.g. T1, APP2)`);
  }
}

function assertJiraKey(value, flag) {
  if (value && !isJiraKey(value)) {
    die(`invalid ${flag} "${value}". Use PROJECT-123`);
  }
}

function parseLoggedMinutes(value, flag) {
  const mins = parseEstimate(value);
  if (mins == null) {
    die(`invalid ${flag} "${value}". Try 30m, 2h, 1h30m, 1d, or minutes as a number`);
  }
  return mins;
}

function assertRecurrenceFreq(value, flag) {
  if (value && !RECURRENCE_FREQS.includes(value)) {
    die(`invalid ${flag} "${value}". Valid: ${RECURRENCE_FREQS.join(', ')}`);
  }
}

function formatDateYMD(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Advance a YYYY-MM-DD date by recurrence freq × interval. */
function advanceDateByRecurrence(dateStr, recurrence) {
  if (!dateStr || !recurrence?.freq) return dateStr;
  const n = recurrence.interval > 0 ? recurrence.interval : 1;
  const d = new Date(`${dateStr}T12:00:00`);
  if (recurrence.freq === 'daily') {
    d.setDate(d.getDate() + n);
  } else if (recurrence.freq === 'weekly') {
    d.setDate(d.getDate() + 7 * n);
  } else if (recurrence.freq === 'monthly') {
    d.setMonth(d.getMonth() + n);
  }
  return formatDateYMD(d);
}

/**
 * Compute the next due date for a recurring task.
 * Base: dueDate, else startDate, else todayStr.
 */
function advanceRecurrence(task, todayStr) {
  const base = task.dueDate || task.startDate || todayStr;
  return advanceDateByRecurrence(base, task.recurrence);
}

/** Spawn the next occurrence of a completed recurring task in todo. */
function spawnRecurringNext(doc, completedTask, today) {
  if (!completedTask.recurrence?.freq) return null;

  const todoSection = sectionById(doc, 'todo');
  if (!todoSection) return null;

  const newId = nextId(doc, completedTask.project || null);
  const newTask = {
    id: newId,
    title: completedTask.title,
    checked: false,
    priority: completedTask.priority,
    type: completedTask.type || DEFAULT_TICKET_TYPE_ID,
    created: today,
    updated: null,
    subtasks: (completedTask.subtasks || []).map(st => ({ text: st.text, checked: false })),
    checks: [],
    recurrence: {
      freq: completedTask.recurrence.freq,
      interval: completedTask.recurrence.interval > 0 ? completedTask.recurrence.interval : 1,
    },
  };

  const desc = taskDescription(completedTask);
  if (desc) newTask.description = desc;
  if (completedTask.parentId) newTask.parentId = completedTask.parentId;
  if (completedTask.color) newTask.color = completedTask.color;
  if (completedTask.jiraKey) newTask.jiraKey = completedTask.jiraKey;
  if (completedTask.issueUrl) newTask.issueUrl = completedTask.issueUrl;
  if (completedTask.project) newTask.project = completedTask.project;
  if (completedTask.energy) newTask.energy = completedTask.energy;
  if (completedTask.model) newTask.model = completedTask.model;
  if (completedTask.assignee) newTask.assignee = completedTask.assignee;
  if (completedTask.estimateMinutes) newTask.estimateMinutes = completedTask.estimateMinutes;
  if (completedTask.blocked) newTask.blocked = true;
  if (completedTask.waitingOn) newTask.waitingOn = completedTask.waitingOn;
  if (Array.isArray(completedTask.labels) && completedTask.labels.length) {
    newTask.labels = [...completedTask.labels];
  }
  if (Array.isArray(completedTask.links) && completedTask.links.length) {
    newTask.links = completedTask.links.map(l => ({ ...l }));
  }
  if (Array.isArray(completedTask.blockedBy) && completedTask.blockedBy.length) {
    newTask.blockedBy = [...completedTask.blockedBy];
  }

  newTask.dueDate = advanceRecurrence(completedTask, today);
  if (completedTask.startDate) {
    newTask.startDate = advanceDateByRecurrence(completedTask.startDate, completedTask.recurrence);
  }

  appendHistory(newTask, { event: 'created', to: 'todo', note: `recurrence from ${completedTask.id}` });
  todoSection.tasks.push(newTask);
  return newTask;
}

function maybeSpawnRecurrence(doc, task, today) {
  if (!task.recurrence?.freq) return null;
  return spawnRecurringNext(doc, task, today);
}

/** Format a task for terse single-line display. */
function formatTaskLine(task, sectionId) {
  const sectionStr = sectionId ? ` [${sectionId}]` : '';
  const check = task.checked ? '[x]' : '[ ]';
  const subtaskInfo = task.subtasks && task.subtasks.length > 0
    ? ` (${task.subtasks.filter(s => s.checked).length}/${task.subtasks.length} subtasks)`
    : '';
  const desc = taskDescription(task);
  const descSuffix = desc ? ` — ${desc.split('\n')[0]}` : '';
  const due = task.dueDate ? ` due:${task.dueDate}` : '';
  const start = task.startDate ? ` start:${task.startDate}` : '';
  const jira = task.jiraKey ? ` ${task.jiraKey}` : '';
  const blocked = task.blocked ? ' [blocked]' : '';
  const labels = Array.isArray(task.labels) && task.labels.length
    ? ` {${task.labels.join(',')}}`
    : '';
  const est = task.estimateMinutes ? ` ~${formatEstimate(task.estimateMinutes)}` : '';
  const logged = task.loggedMinutes ? ` logged:${formatEstimate(task.loggedMinutes)}` : '';
  const recur = task.recurrence?.freq
    ? ` recur:${task.recurrence.freq}${task.recurrence.interval > 1 ? `x${task.recurrence.interval}` : ''}`
    : '';
  const who = task.assignee ? ` @${task.assignee}` : '';
  return `${task.id}${sectionStr} ${check} [${task.priority}] ${task.title}${descSuffix}${jira}${due}${start}${est}${logged}${recur}${who}${blocked}${labels}${subtaskInfo}`;
}

/**
 * Require exactly one match for id. If duplicates, die unless --section provided.
 * Returns {task, section} object.
 */
function resolveTask(doc, id, sectionId) {
  if (sectionId) {
    const sec = sectionById(doc, sectionId);
    if (!sec) die(`unknown section "${sectionId}". Valid: ${SECTION_IDS.join(', ')}`);
    const task = sec.tasks.find(t => t.id === id);
    if (!task) die(`task ${id} not found in section "${sectionId}". Try: ch tasks list`);
    return { task, section: sec };
  }

  const matches = findAll(doc, id);
  if (matches.length === 0) die(`task ${id} not found. Try: ch tasks list`);
  if (matches.length > 1) {
    const locations = matches.map(m => `"${m.section.id}"`).join(', ');
    die(`task ${id} appears in multiple sections: ${locations}. Use --section to disambiguate.`);
  }
  return matches[0];
}

/**
 * Format dependency ids with their status.
 * Returns string like "T1 [done], T2 [todo]" and flags if all are done.
 */
function formatDependencyIds(doc, ids) {
  if (!Array.isArray(ids) || ids.length === 0) return { line: '', allDone: false };

  const parts = ids.map(depId => {
    const found = findTask(doc, depId);
    const depTask = found ? found.task : null;
    const status = depTask ? (depTask.checked ? 'done' : found.section.id) : 'unknown';
    return `${depId} [${status}]`;
  });

  const allDone = ids.every(depId => {
    const found = findTask(doc, depId);
    const depTask = found ? found.task : null;
    return depTask && depTask.checked;
  });

  return {
    line: parts.join(', '),
    allDone,
  };
}

/**
 * Find all tasks that block a given task id (reverse blockedBy lookup).
 */
function findBlockingTasks(doc, targetId) {
  const blocks = [];
  for (const section of doc.sections) {
    for (const task of section.tasks) {
      if (Array.isArray(task.blockedBy) && task.blockedBy.includes(targetId)) {
        blocks.push({ id: task.id, checked: task.checked, section: section.id });
      }
    }
  }
  return blocks;
}

/**
 * Convert our tasks.json doc shape into the dashboard {sections, tasks} shape
 * expected by toMarkdown().
 *
 * Dashboard task fields: title, description, checked, subtasks, created, updated,
 *   priority, taskId (maps from our .id)
 */
function docToDashboardShape(doc) {
  const sections = doc.sections.map(s => ({ id: s.id, name: s.name }));
  const tasks = {};
  for (const s of doc.sections) {
    tasks[s.id] = s.tasks.map(t => ({
      taskId: t.id,
      title: t.title,
      description: taskDescription(t),
      checked: t.checked,
      subtasks: t.subtasks || [],
      checks: t.checks || [],
      created: t.created || null,
      updated: t.updated || null,
      priority: t.priority,
      type: t.type,
      parentId: t.parentId || null,
      color: t.color || null,
      dueDate: t.dueDate || null,
      blocked: !!t.blocked,
      waitingOn: t.waitingOn || null,
      labels: Array.isArray(t.labels) ? t.labels : [],
      links: Array.isArray(t.links) ? t.links : [],
      blockedBy: Array.isArray(t.blockedBy) ? t.blockedBy : [],
      assignee: t.assignee || null,
      estimateMinutes: t.estimateMinutes ?? null,
      startDate: t.startDate || null,
      jiraKey: t.jiraKey || null,
      issueUrl: t.issueUrl || null,
      project: t.project || null,
      energy: t.energy || null,
      model: t.model || null,
      snoozeUntil: t.snoozeUntil || null,
      loggedMinutes: t.loggedMinutes ?? null,
      recurrence: t.recurrence || null,
      notes: Array.isArray(t.notes) ? t.notes : [],
      decisions: Array.isArray(t.decisions) ? t.decisions : [],
      timeEntries: Array.isArray(t.timeEntries) ? t.timeEntries : [],
      history: Array.isArray(t.history) ? t.history : [],
    }));
  }
  return { sections, tasks, meta: doc.meta || defaultMeta() };
}

// ---------------------------------------------------------------------------
// Subcommand handlers
// ---------------------------------------------------------------------------

function cmdList(argv) {
  const { values } = parse(argv, {
    section:  { type: 'string',  short: 's' },
    priority: { type: 'string',  short: 'p' },
    active:   { type: 'boolean', short: 'a' },
    json:     { type: 'boolean', short: 'j' },
  });

  if (values.section && !isSectionId(values.section)) {
    die(`unknown section "${values.section}". Valid: ${SECTION_IDS.join(', ')}`);
  }
  if (values.priority && !isPriority(values.priority)) {
    die(`unknown priority "${values.priority}". Valid: ${PRIORITIES.join(', ')}`);
  }

  const doc = read();
  let tasks = flatTasks(doc, { active: values.active || false });

  if (values.section) tasks = tasks.filter(t => t.section === values.section);
  if (values.priority) tasks = tasks.filter(t => t.priority === values.priority);

  if (values.json) {
    jsonOut(tasks);
    return;
  }

  if (tasks.length === 0) {
    print('(no tasks)');
    return;
  }
  for (const t of tasks) {
    print(formatTaskLine(t, t.section));
  }
}

function cmdGet(argv) {
  const { values, positionals } = parse(argv, {
    json:    { type: 'boolean', short: 'j' },
    section: { type: 'string',  short: 's' },
  });

  const id = positionals[0];
  if (!id) die('usage: ch tasks get <id> [--json]');

  const doc = read();
  const { task, section } = resolveTask(doc, id, values.section);

  const followUps = followUpsOf(doc, task.id);
  if (values.json) {
    jsonOut({ ...task, section: section.id, followUps });
    return;
  }

  print(formatTaskLine(task, section.id));
  const desc = taskDescription(task);
  if (desc) print(`  description: ${desc}`);
  if (task.color) print(`  color: ${task.color}`);
  if (task.dueDate) print(`  due: ${task.dueDate}`);
  if (task.startDate) print(`  start: ${task.startDate}`);
  if (task.jiraKey) print(`  jira: ${task.jiraKey}`);
  if (task.issueUrl) print(`  issue: ${task.issueUrl}`);
  if (task.project) print(`  project: ${task.project}`);
  if (task.lane) print(`  lane: ${task.lane}`);
  if (task.energy) print(`  energy: ${task.energy}`);
  if (task.model) print(`  model: ${task.model}`);
  if (task.snoozeUntil) print(`  snoozeUntil: ${task.snoozeUntil}`);
  if (task.estimateMinutes) print(`  estimate: ${formatEstimate(task.estimateMinutes)} (${task.estimateMinutes}m)`);
  if (task.loggedMinutes) print(`  logged: ${formatEstimate(task.loggedMinutes)} (${task.loggedMinutes}m)`);
  if (task.recurrence?.freq) {
    const iv = task.recurrence.interval > 1 ? ` every ${task.recurrence.interval}` : '';
    print(`  recurrence: ${task.recurrence.freq}${iv}`);
  }
  if (task.assignee) print(`  assignee: ${task.assignee}`);
  if (task.blocked) print(`  blocked: yes${task.waitingOn ? ` (waiting on: ${task.waitingOn})` : ''}`);
  else if (task.waitingOn) print(`  waiting on: ${task.waitingOn}`);
  if (Array.isArray(task.labels) && task.labels.length) print(`  labels: ${task.labels.join(', ')}`);
  if (Array.isArray(task.reviewEvidence) && task.reviewEvidence.length) print(`  evidence: ${task.reviewEvidence.join(', ')}`);
  if (task.heldPr?.reason) print(`  PR held open: ${task.heldPr.reason} (${task.heldPr.branch || task.heldPr.pr})`);
  if (task.forcedReview?.reason) print(`  forced review: ${task.forcedReview.reason} (${String(task.forcedReview.at || '').slice(0, 10)})`);
  if (Array.isArray(task.links) && task.links.length) {
    task.links.forEach((l, i) => {
      print(`  link ${i + 1}: ${l.label ? `${l.label} — ` : ''}${l.url}`);
    });
  }
  if (Array.isArray(task.blockedBy) && task.blockedBy.length) {
    const { line, allDone } = formatDependencyIds(doc, task.blockedBy);
    const status = allDone ? ' ✓ (all blockers done — unblocked)' : '';
    print(`  blocked by: ${line}${status}`);
  }
  const blockingTasks = findBlockingTasks(doc, task.id);
  if (blockingTasks.length > 0) {
    const blockingIds = blockingTasks.map(t => t.id);
    const { line } = formatDependencyIds(doc, blockingIds);
    print(`  blocks: ${line}`);
  }
  if (task.parentId) {
    const found = findTask(doc, task.parentId);
    const parentTask = found ? found.task : null;
    const status = parentTask ? (parentTask.checked ? 'done' : found.section.id) : 'unknown';
    print(`  parent: ${task.parentId} [${status}]`);
  }
  const subTasks = flatTasks(doc).filter(t => t.parentId === task.id);
  if (subTasks.length > 0) {
    const subTaskParts = subTasks.map(st => {
      const status = st.checked ? 'done' : st.section;
      return `${st.id} [${status}]`;
    });
    print(`  subtasks: ${subTaskParts.join(', ')}`);
  }
  if (task.reviewOf) {
    const found = findTask(doc, task.reviewOf);
    print(`  From review of: ${task.reviewOf}${found ? ` ${found.task.title}` : ''}`);
  }
  if (followUps.length) {
    print(`  Follow-ups from review: ${followUps.map(f => `${f.id} (${f.section})`).join(', ')}`);
  }
  if (task.result) {
    print('  Result:');
    for (const l of resultLines(task.result)) print(`    ${l}`);
  }
  for (const l of askLines(task)) print(`  ${l}`);
  if (Array.isArray(task.reviewNotes) && task.reviewNotes.length) {
    const count = (st) => task.reviewNotes.filter(x => x.state === st).length;
    print(`  review notes: ${count('new')} new, ${count('filed')} filed, ${count('dismissed')} dismissed`);
    for (const x of unsentNotes(task)) print(`    ${noteLine(task.id, x)}`);
  }
  if (Array.isArray(task.history) && task.history.length) {
    print(`  history: ${task.history.length} event(s)`);
  }
  if (Array.isArray(task.notes) && task.notes.length) {
    task.notes.forEach((n, i) => {
      const when = n.at ? n.at.split('T')[0] : 'n/a';
      print(`  note ${i + 1} (${when}${n.edited ? ', edited' : ''}): ${n.text}`);
      for (const img of n.images || []) {
        let shown = img;
        try { shown = attachmentAbsPath(dataRoot(), img); } catch { /* keep the stored value */ }
        print(`    image: ${shown}`);
      }
    });
  }
  if (Array.isArray(task.decisions) && task.decisions.length) {
    task.decisions.forEach((d, i) => {
      const when = d.at ? d.at.split('T')[0] : 'n/a';
      print(`  decision ${i + 1} (${when}): ${d.text}`);
    });
  }
  if (Array.isArray(task.timeEntries) && task.timeEntries.length) {
    print(`  timeEntries: ${task.timeEntries.length} session(s)`);
  }
  if (task.subtasks && task.subtasks.length > 0) {
    task.subtasks.forEach((st, i) => {
      print(`  ${i + 1}. [${st.checked ? 'x' : ' '}] ${st.text}`);
    });
  }
  if (Array.isArray(task.checks) && task.checks.length > 0) {
    print(`  Checks (${task.checks.filter(c => c.checked).length}/${task.checks.length}):`);
    task.checks.forEach((c, i) => {
      print(`  ${i + 1}. [${c.checked ? 'x' : ' '}] ${c.text}${c.noVideo ? ` (no video: ${c.noVideo})` : ''}${c.agentVerified ? ` (agent ${c.agentVerified.result === 'pass' ? 'verified' : 'failed'}: ${c.agentVerified.note})` : ''}${c.checkedNote ? ` (${c.checkedNote})` : ''}${c.heldPr ? ` (on branch ${c.heldPr.branch || c.heldPr.pr}, not merged)` : ''}`);
    });
  }
  print(`  created: ${task.created || 'n/a'}  updated: ${task.updated || 'n/a'}`);
}

/**
 * A non-epic ticket without a "How to check it" line stops its epic from auto-running, so
 * `add` and `update` refuse one unless --no-check-line "<reason>" says why (recorded as a decision).
 * Under an epic labelled `auto` the flag is refused too: shared/epic-ready.js ignores the reason, so the
 * epic would read Not ready and autorun would stop on it (AGE613; AGE608 stalled AGE641 this way).
 * `autoEpic` is that ancestor's id, or null. Returns the reason to record, or null. Dies when the ticket needs the line and has none.
 */
function enforceCheckLine(values, label, description, autoEpic = null) {
  const reason = values['no-check-line'] === undefined ? null : String(values['no-check-line']).trim();
  if (values['no-check-line'] !== undefined && !reason) die('--no-check-line needs a reason: --no-check-line "<why this ticket has nothing to check>"');
  if (howToCheckText({ description }) !== null) return null;
  if (reason && autoEpic) die(`refused: ${label} has no 'How to check it' line, and --no-check-line would stop autorun on ${autoEpic} (an epic labelled auto is Not ready while any ticket under it lacks the line). Add the line under "## In plain words".`);
  if (reason) return reason;
  die(`refused: ${label} has no 'How to check it' line. Start the description with "## In plain words" containing **What you'll notice:**, **Why it matters:**, **How to check it:** (autorun cannot start an epic with a ticket missing it). ${autoEpic ? `It would stop autorun on ${autoEpic}, so --no-check-line is not accepted here.` : 'For a bookkeeping ticket: --no-check-line "<reason>".'}`);
}

/** The id of the first epic labelled `auto` above a ticket whose parent is `parentId`, or null. */
function autoEpicAbove(doc, parentId) {
  const seen = new Set();
  for (let pid = parentId; pid && !seen.has(pid); ) {
    seen.add(pid);
    const t = findTask(doc, pid)?.task;
    if (!t) return null;
    if (t.type === 'epic' && isAuto(t)) return t.id;
    pid = t.parentId;
  }
  return null;
}

function cmdAdd(argv, opts = {}) {
  const { values, positionals } = parse(argv, {
    section:       { type: 'string', short: 's', default: 'todo' },
    priority:      { type: 'string', short: 'p', default: 'medium' },
    description:   { type: 'string', short: 'n' },
    note:          { type: 'string' }, // legacy alias
    type:          { type: 'string' },
    parent:        { type: 'string' },
    color:         { type: 'string' },
    due:           { type: 'string' },
    start:         { type: 'string' },
    jira:          { type: 'string' },
    issue:         { type: 'string' },
    project:       { type: 'string' },
    'no-project':  { type: 'boolean' },
    energy:        { type: 'string' },
    lane:          { type: 'string' },
    model: { type: 'string' },
    snooze:        { type: 'string' },
    decision:      { type: 'string' },
    'no-check-line': { type: 'string' },
    'log-time':    { type: 'string' },
    recur:         { type: 'string' },
    'recur-interval': { type: 'string' },
    'add-note':    { type: 'string' },
    blocked:       { type: 'boolean' },
    'waiting-on':  { type: 'string' },
    label:         { type: 'string', multiple: true },
    link:          { type: 'string', multiple: true },
    'link-label':  { type: 'string', multiple: true },
    'blocked-by':  { type: 'string', multiple: true },
    'review-of':   { type: 'string' },
    assignee:      { type: 'string' },
    estimate:      { type: 'string' },
    json:          { type: 'boolean', short: 'j' },
  });

  const title = positionals[0];
  if (!title) die('usage: ch tasks add "<title>" [--due YYYY-MM-DD] [--estimate 2h] [--assignee name] [--blocked] ...');

  if (!isSectionId(values.section)) {
    die(`unknown section "${values.section}". Valid: ${SECTION_IDS.join(', ')}`);
  }
  if (!isPriority(values.priority)) {
    die(`unknown priority "${values.priority}". Valid: ${PRIORITIES.join(', ')}`);
  }

  const doc = load();
  ensureSections(doc);
  if (!doc.meta) doc.meta = defaultMeta();
  doc.meta = normalizeMeta(doc.meta);
  const typeIds = new Set(normalizeTicketTypes(doc.ticketTypes).map(t => t.id));
  const ticketType = values.type || DEFAULT_TICKET_TYPE_ID;
  if (!typeIds.has(ticketType)) {
    die(`unknown type "${ticketType}". Valid: ${[...typeIds].join(', ')}`);
  }
  if (values.parent) {
    if (!findTask(doc, values.parent)) {
      die(`parent task ${values.parent} not found. Try: ch tasks list`);
    }
  }
  if (values['review-of'] && !findTask(doc, values['review-of'])) {
    die(`--review-of task ${values['review-of']} not found. Try: ch tasks list`);
  }
  if (values.color && !isHexColor(values.color)) {
    die(`invalid color "${values.color}". Use #RRGGBB`);
  }
  assertDueDate(values.due, '--due');
  assertDueDate(values.start, '--start');
  assertJiraKey(values.jira, '--jira');
  if (values.issue && !isHttpsUrl(values.issue)) {
    die(`invalid --issue "${values.issue}". Must be an HTTPS URL`);
  }
  if (values.energy && !isEnergy(values.energy)) {
    die(`invalid --energy "${values.energy}". Valid: ${ENERGY_VALUES.join(', ')}`);
  }
  assertLane(values.lane);
  if (ticketType === 'epic' && !values.lane) die(EPIC_LANE_HELP);
  if (ticketType === 'epic' && !(values.label || []).some(isModelLabel)) die(EPIC_MODEL_HELP);
  assertDueDate(values.snooze, '--snooze');
  assertRecurrenceFreq(values.recur, '--recur');

  let estimateMinutes = null;
  if (values.estimate !== undefined) {
    estimateMinutes = parseEstimate(values.estimate);
    if (estimateMinutes == null) {
      die(`invalid --estimate "${values.estimate}". Try 30m, 2h, 1h30m, 1d, or minutes as a number`);
    }
  }

  if (values['waiting-on']) {
    const waitError = bareWaitError(values['waiting-on']);
    if (waitError) die(waitError);
  }

  const blockedByIds = values['blocked-by'] || [];
  for (const depId of blockedByIds) {
    assertTaskId(depId, '--blocked-by', doc);
    if (!findTask(doc, depId)) {
      die(`blocked-by task ${depId} not found. Try: ch tasks list`);
    }
  }

  let loggedMinutes = null;
  if (values['log-time'] !== undefined) {
    loggedMinutes = parseLoggedMinutes(values['log-time'], '--log-time');
  }

  // PRO133: a follow-up for a still-open ticket must not land in an epic that waits on that ticket's epic.
  if (values['review-of'] && values.parent) {
    const loop = reviewFollowUpLoop(doc, values['review-of'], values.parent);
    if (loop) printErr(`warning: ${values.parent} waits on the epic of ${values['review-of']} (${loop.sourceEpic}), which is not done: this follow-up could never start. File it under ${loop.sourceEpic} instead (--parent ${loop.sourceEpic}) and add --add-blocked-by <new id> to ${values['review-of']} if it must come first`);
  }
  const parentRef = values.parent || values['review-of'];
  const resolved = resolveCreateProject({
    project: values.project,
    noProject: values['no-project'],
    parentProject: parentRef ? findTask(doc, parentRef)?.task.project || null : null,
    metaProjects: doc.meta.projects,
  });
  if (resolved.error) die(resolved.error);
  const projectId = resolved.project;
  const id = nextId(doc, projectId);
  const description = values.description ?? values.note;
  const noCheckLineReason = (ticketType === 'epic' || opts.skipCheckLine) ? null : enforceCheckLine(values, `"${title}"`, description, autoEpicAbove(doc, values.parent));

  const task = {
    id,
    title,
    checked: false,
    priority: values.priority,
    type: ticketType,
    created: todayStr(),
    updated: null,
    subtasks: [],
    checks: [],
  };
  if (description) task.description = description;
  if (values.parent) task.parentId = values.parent;
  if (values['review-of']) task.reviewOf = values['review-of'];
  if (values.color) task.color = values.color;
  if (values.due) task.dueDate = values.due;
  if (values.start) task.startDate = values.start;
  if (values.jira) task.jiraKey = values.jira.trim().toUpperCase();
  if (values.issue) task.issueUrl = values.issue.trim();
  if (projectId) task.project = projectId;
  if (values.energy) task.energy = values.energy;
  if (values.lane) task.lane = values.lane.trim();
  if (values.model) task.model = normalizeModel(values.model);
  if (values.snooze) task.snoozeUntil = values.snooze;
  if (values.decision) {
    task.decisions = [{ at: new Date().toISOString(), text: values.decision.trim() }];
  }
  if (noCheckLineReason) {
    task.decisions = [...(task.decisions || []), { at: new Date().toISOString(), text: `No 'How to check it' line: ${noCheckLineReason}` }];
  }
  if (loggedMinutes != null) task.loggedMinutes = loggedMinutes;
  if (values.recur) {
    const interval = values['recur-interval'] != null
      ? parseInt(values['recur-interval'], 10)
      : 1;
    if (values['recur-interval'] != null && (isNaN(interval) || interval < 1)) {
      die(`invalid --recur-interval "${values['recur-interval']}". Must be a positive integer`);
    }
    task.recurrence = { freq: values.recur, interval: interval > 0 ? interval : 1 };
  }
  if (values['add-note']) {
    task.notes = [{ at: new Date().toISOString(), text: values['add-note'].trim() }];
  }
  if (values.blocked) task.blocked = true;
  if (values['waiting-on']) task.waitingOn = values['waiting-on'];
  if (values.label && values.label.length) task.labels = [...new Set(values.label.map(l => l.trim()).filter(Boolean))];
  if (ticketType === 'epic') task.labels = autoByDefault(task);
  if (values.link && values.link.length) {
    const labels = values['link-label'] || [];
    task.links = values.link.map((url, i) => {
      const row = { url };
      if (labels[i]) row.label = labels[i];
      return row;
    });
  }
  if (blockedByIds.length) task.blockedBy = [...new Set(blockedByIds)];
  if (values.assignee) task.assignee = values.assignee.trim();
  if (estimateMinutes != null) task.estimateMinutes = estimateMinutes;
  appendHistory(task, { event: 'created', to: values.section });

  let sec = sectionById(doc, values.section);
  if (!sec) {
    // Shouldn't happen since we validated isSectionId, but be safe
    die(`section "${values.section}" not found in document. Try 'ch tasks lint --fix'`);
  }
  sec.tasks.push(task);
  const pinned = autoPinLaneEpic(doc, task, values.section);
  save(doc);

  if (values.json) {
    jsonOut({ id, section: values.section, type: ticketType, parentId: values.parent || null, pinned });
    return;
  }
  ok(`added ${id} to ${values.section}${pinned ? ' (pinned to the plan)' : ''}`);
}

function cmdMove(argv) {
  const { values, positionals } = parse(argv, {
    section: { type: 'string',  short: 's' },
    json:    { type: 'boolean', short: 'j' },
    force:   { type: 'boolean' },
    'allow-unanswered-pick': { type: 'string' },
  });

  const [id] = positionals;
  let targetSectionId = positionals[1];
  if (!id || !targetSectionId) die('usage: ch tasks move <id> <section> [--force] [--allow-unanswered-pick "<why>"]');

  if (!isSectionId(targetSectionId)) {
    die(`unknown section "${targetSectionId}". Valid: ${SECTION_IDS.join(', ')}`);
  }

  const doc = load();
  const { task, section: fromSection } = resolveTask(doc, id, values.section);

  if (fromSection.id === targetSectionId) {
    ok(`${id} is already in ${targetSectionId}`);
    return;
  }
  // PRO205: a ticket with nothing to check and no open question has nothing for Tal in review: Done instead.
  let redirectedToDone = false;
  if (targetSectionId === REVIEW_SECTION && nothingForTal(task)) { targetSectionId = 'done'; redirectedToDone = true; }
  if (fromSection.id === targetSectionId) { ok(`${id} is already in ${targetSectionId}`); return; }
  if (targetSectionId === 'done') {
    assertNoOpenAsk(task);
    assertReviewNotClosedBySession(task, fromSection.id, values.force);
    assertNoOpenSubtasks(task, values.force);
  }
  if (isClosedSection(targetSectionId)) assertPickAnswered(task, fromSection.id, values['allow-unanswered-pick']);
  const epicBefore = targetSectionId === 'done' ? epicOf(doc, task)?.task.id : null;

  if (targetSectionId === REVIEW_SECTION) ensureSections(doc);
  const toSection = sectionById(doc, targetSectionId);
  if (!toSection) die(`section "${targetSectionId}" not found in document. Try 'ch tasks lint --fix'`);

  // Estimate while the ticket is still in the document (the estimator reads its type, label and lane)
  const startEstimate = targetSectionId === 'in-progress' ? estimateAtStartFor(doc, task) : undefined;
  // Remove from source
  fromSection.tasks = fromSection.tasks.filter(t => t.id !== id);
  // Update
  const today = todayStr();
  if (targetSectionId === 'done' || targetSectionId === REVIEW_SECTION) {
    task.checked = true; // review counts as shipped
  } else if (fromSection.id === REVIEW_SECTION) {
    task.checked = false; // pulled back out of review (done keeps its flag, as before)
  }
  task.updated = today;
  appendHistory(task, {
    event: 'moved', from: fromSection.id, to: targetSectionId,
    estimateAtStart: startEstimate,
  });
  // Add to target
  toSection.tasks.push(task);
  if (targetSectionId === 'done' || targetSectionId === 'archive') warnOpenChildren(doc, id, 'move');

  let spawned = null;
  if (targetSectionId === 'done') {
    spawned = maybeSpawnRecurrence(doc, task, today);
  }
  const rolled = epicBefore ? rollUpEpics(doc, epicBefore) : { epics: [], unpinned: [] };
  const unpinned = [...new Set([...autoUnpin(doc, task), ...rolled.unpinned])];
  const pinned = autoPinLaneEpic(doc, task, targetSectionId); // an epic that starts is this week's focus
  save(doc);

  if (values.json) {
    jsonOut({ id, from: fromSection.id, to: targetSectionId, pinned, spawned: spawned?.id || null, unpinned, epicMoved: rolled.epics });
    return;
  }
  ok(`moved ${id} ${fromSection.id} -> ${targetSectionId}${redirectedToDone ? ' (no checks and no open question: nothing for you in review)' : ''}${spawned ? ` (spawned ${spawned.id})` : ''}${unpinNote(unpinned)}${pinned ? ' (pinned)' : ''}${epicNote(rolled.epics)}`);
}

/** PRO85: `ch tasks promote <epicId>`: the CLI twin of the Plan page's "Move N backlog tickets to To do". Each ticket goes through `cmdMove`. */
function cmdPromote(argv) {
  const { positionals } = parse(argv, {});
  const [epicId] = positionals;
  if (!epicId) die('usage: ch tasks promote <epicId>');
  const row = openEpicReadiness(read()).find(r => r.id === epicId);
  if (!row) die(`${epicId} is not an open epic`);
  if (!row.promotable.length) die(`${epicId} has no backlog tickets to move (only a backlog or parked epic, never a "later" bucket)`);
  for (const id of row.promotable) cmdMove([id, 'todo']);
  ok(`promoted ${row.promotable.length} ticket${row.promotable.length === 1 ? '' : 's'} of ${epicId} to todo: ${row.promotable.join(', ')}`);
}

/** Checks are for what only Tal can judge; refuse the ones the session should verify itself. */
function assertChecksAreTals(items, allow) {
  if (allow) return;
  const roots = readScriptRoots(dataRoot());
  const bad = items.map(c => ({ t: c.text, why: checkOwnerProblem(c.text, c) || harnessNameProblem(c, roots) })).filter(x => x.why);
  if (!bad.length) return;
  die(`these checks are yours, not Tal's (${bad.length}):\n${bad.map(x => `  - "${x.t}" (${x.why})`).join('\n')}\nDo what each reason says (verify it yourself and put the result in --tests, attach evidence, or use --no-checks), then pass only checks Tal must judge. (--allow-check-owner overrides.)`);
}

/** AGE363: the open stored checks of a ticket and of its epic (what a new check may not repeat per theme). */
function openChecksOfTicketAndEpic(doc, task) {
  return [...(task.checks || []), ...(epicOf(doc, task)?.task.checks || [])].filter(c => c && !c.checked);
}

/** AGE363: refuse review checks the reviewer should never get (statements, per-theme lists, gaps with no highlight, test runs, test evidence for no media). */
function assertChecksWorthReviewer(items, allow, existing = []) {
  if (allow) return;
  const problems = checkWorthReviewerProblems(items, { existing, fixtures: process.env.CH_NO_CHECK_PROJECT_GATE === '1' });
  if (!problems.length) return;
  die(`these checks are not worth the reviewer's time (${problems.length}):\n${problems.map(x => `  - ${x}`).join('\n')}\n(--allow-check-owner overrides.)`);
}

/** AGE332: a new check with a clip says in plain words what to listen for. */
function assertSoundChecksArePlain(items, allow) {
  if (allow) return;
  const bad = items.map(c => ({ t: c.text, why: listenCheckProblem(c) })).filter(x => x.why);
  if (bad.length) die(`sound checks Tal cannot follow (${bad.length}):\n${bad.map(x => `  - "${x.t}" (${x.why})`).join('\n')}\n(--allow-check-owner overrides.)`);
}

/** PRO224: a check says where to look; a `needs-tal:` line (shown beside the checks) must too. */
function assertChecksClear(items, allow) {
  if (allow || process.env.CH_NO_CHECK_PROJECT_GATE === '1') return;
  const bad = items.map(c => ({ t: c.text, why: checkUnclearProblem(c) })).filter(x => x.why);
  if (bad.length) die(`checks nobody can place (${bad.length}):\n${bad.map(x => `  - "${x.t}" (${x.why})`).join('\n')}\n(--allow-check-owner overrides.)`);
  const unset = items.map(c => ({ t: c.text, why: checkSettingStepsProblem(c) })).filter(x => x.why);
  if (unset.length) die(`checks with a setting nobody is told how to set (${unset.length}):\n${unset.map(x => `  - "${x.t}" (${x.why})`).join('\n')}\n(--allow-check-owner overrides.)`);
}

/** PRO224: refuse a check that repeats another check, a pick asked elsewhere in the epic, or sums up per-item checks. */
function assertChecksNotRepeated(doc, task, items, notSame, opts) {
  if (notSame !== undefined) { if (!notSame.trim()) die('--not-same needs a reason: --not-same "<why these are different judgements>"'); return; }
  const why = checkRepeatMessage(doc, task, items, opts);
  if (why) die(why);
}

/** The path part of a check's project/video, as the relative path stored on the check; dies naming a bad one. */
function evidenceRelOrDie(value, kind, flag) {
  const home = dataRoot();
  let rel;
  try { rel = toEvidenceRel(home, value, kind); } catch (e) { die(`${flag}: ${e.message}`); }
  try { resolveEvidence(home, rel, kind); } catch (e) {
    die(`${flag}: ${kind} not found or outside the evidence folder: ${value} (looked in ${path.join(home, 'evidence', rel)})`);
  }
  return rel;
}

/** `--check-project N=<path>` / `--check-video N=<path>` values: [{ n, value }], N 1-based into `count` checks. */
function parseCheckEvidenceFlags(list, flag, count) {
  return (list || []).map((raw) => {
    const m = /^(\d+)=(.+)$/s.exec(String(raw));
    if (!m) die(`${flag} needs N=<${flag.startsWith('--check-no-') ? 'reason' : 'path'}> (N is the 1-based --check number), got "${raw}"`);
    const n = Number(m[1]);
    if (n < 1 || n > count) die(`${flag} N must be between 1 and ${count} (the number of --check flags), got ${n}`);
    return { n, value: m[2].trim() };
  });
}

/** `--check-no-video N=<reason>` values: [{ n, value }] (same N rules as the evidence flags). */
function parseCheckNoVideoFlags(list, count) {
  return parseCheckEvidenceFlags(list, '--check-no-video', count).map(({ n, value }) => {
    const err = noVideoReasonError(value, '--check-no-video');
    if (err) die(err);
    return { n, value };
  });
}

/** `--check-no-project N=<reason>` values: [{ n, value }] (same N rules as the evidence flags). */
function parseCheckNoProjectFlags(list, count) {
  return parseCheckEvidenceFlags(list, '--check-no-project', count).map(({ n, value }) => {
    const err = noProjectReasonError(value, '--check-no-project');
    if (err) die(err);
    return { n, value };
  });
}

/** `--check-no-chat N=<reason>` values: [{ n, value }] (FRO3102). */
function parseCheckNoChatFlags(list, count) {
  return parseCheckEvidenceFlags(list, '--check-no-chat', count).map(({ n, value }) => {
    const err = noChatReasonError(value, '--check-no-chat');
    if (err) die(err);
    return { n, value };
  });
}

/** FRO2816: the clips of one A/B check are level-matched (RMS within 1 dB); clips that are not readable WAVs are skipped. */
function assertClipsLevelMatched(checks, allow) {
  if (allow) return;
  const home = dataRoot();
  const problems = [];
  for (const { where, clips } of checks) {
    if (!clips || clips.length < 2) continue;
    const measured = clips.map(c => {
      let abs = null;
      try { abs = resolveEvidence(home, c.audio, 'audio'); } catch { /* attach errors are reported elsewhere */ }
      return { label: c.label, db: abs ? wavFileRmsDb(abs) : null };
    });
    const p = clipLevelProblem(measured, where);
    if (p) problems.push(p);
  }
  if (problems.length) die(problems.join('\n'));
}

/** `--check-measured N=<text>` values as a Map of check number to text. */
function parseCheckMeasuredFlags(list, count) {
  return new Map(parseCheckEvidenceFlags(list, '--check-measured', count).map(({ n, value }) => {
    const err = measuredError(value);
    if (err) die(err);
    return [n, value];
  }));
}

/**
 * FRO2979: every clip of a listening check was judged (a passing verdict beside it) or measured before Tal hears it.
 * `checks`: [{ where, audio, clips, measured }]. Returns the lines that say so, for the result's tests.
 * (CH_NO_CHECK_PROJECT_GATE / CH_NO_CLIP_VERDICT_GATE switch it off: this repo's own fixture tests, not sessions.)
 */
function assertClipsJudged(checks, allow) {
  if (allow || process.env.CH_NO_CHECK_PROJECT_GATE === '1' || process.env.CH_NO_CLIP_VERDICT_GATE === '1') return [];
  const home = dataRoot();
  const rows = checks.map(({ where, audio, clips, measured }) => clipVerdict({
    where, measured,
    clips: (clips?.length ? clips : audio ? [{ label: 'the clip', audio }] : []).map(c => ({ label: c.label, file: resolveEvidence(home, c.audio, 'audio') })),
  }));
  const problems = rows.map(r => r.problem).filter(Boolean);
  if (problems.length) die(`listening checks nobody judged yet (${problems.length}):\n${problems.map(p => `  - ${p}`).join('\n')}`);
  return rows.map(r => r.line).filter(Boolean);
}

/** BAC204: every clip of a new listening check is named, with something to compare it with. */
function assertSoundChecksNameClips(items, allow) {
  const problem = allow ? null : soundCheckNamesClipsProblem(items);
  if (problem) die(problem);
}

/**
 * `--check-audio N=[<label>=]<path>` values, grouped by check number: [{ n, audio, clips? }]. Labelled values of one N
 * make its clips list in order; a lone bare path is just the audio.
 */
function parseCheckAudioFlags(list, count) {
  const byN = new Map();
  for (const { n, value } of parseCheckEvidenceFlags(list, '--check-audio', count)) {
    const clip = splitLabelledAudio(value);
    if (clip.label && clip.label.length > 60) die(`--check-audio: a clip label is at most 60 characters, got "${clip.label}"`);
    clip.audio = evidenceRelOrDie(clip.audio, 'audio', '--check-audio');
    byN.set(n, [...(byN.get(n) || []), clip]);
  }
  return [...byN].map(([n, clips]) => {
    if (clips.length > 1 && clips.some(c => !c.label)) die(`--check-audio: check ${n} has several clips, so name each one: --check-audio ${n}=<label>=<path>`);
    return { n, audio: clips[0].audio, clips: clips[0].label ? clips : undefined };
  });
}

/** `--check-no-ref N=<reason>` values: [{ n, value }]. */
function parseCheckNoRefFlags(list, count) {
  return parseCheckEvidenceFlags(list, '--check-no-ref', count).map(({ n, value }) => {
    const err = noRefReasonError(value, '--check-no-ref');
    if (err) die(err);
    return { n, value };
  });
}

/**
 * The checks of one `review` call as [{ text, project?, video? }]: those in --result-json
 * (strings or objects) first, then --check, with --check-project / --check-video N=<path>
 * attached to the Nth --check. Paths are validated and must exist under $CH_HOME/evidence.
 */
function reviewCheckItems(base, values) {
  const asList = (v) => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);
  const flagTexts = values.check || [];
  const items = [];
  for (const raw of asList(base.checks)) {
    let item;
    try { item = normalizeCheckInput(raw); } catch (e) { die(`invalid --result-json: checks ${e.message}`); }
    for (const kind of ['project', 'video', 'audio', 'image']) if (item[kind]) item[kind] = evidenceRelOrDie(item[kind], kind, `--result-json check ${kind}`);
    if (item.clips) {
      item.clips = item.clips.map(c => ({ label: c.label, audio: evidenceRelOrDie(c.audio, 'audio', '--result-json check clip') }));
      item.audio = item.clips[0].audio;
    }
    items.push(item);
  }
  const flagItems = flagTexts.map(text => ({ text }));
  for (const { n, audio, clips } of parseCheckAudioFlags(values['check-audio'], flagTexts.length)) {
    Object.assign(flagItems[n - 1], { audio, ...(clips ? { clips } : {}) });
  }
  for (const { n, value } of parseCheckNoRefFlags(values['check-no-ref'], flagTexts.length)) flagItems[n - 1].noRef = value;
  const measured = parseCheckMeasuredFlags(values['check-measured'], flagTexts.length);
  for (const [n] of measured) if (!flagItems[n - 1].audio) die(`--check-measured ${n}: check ${n} has no --check-audio; put the number in --tests`);
  for (const kind of ['project', 'video', 'image']) {
    const flag = `--check-${kind}`;
    for (const { n, value } of parseCheckEvidenceFlags(values[`check-${kind}`], flag, flagTexts.length)) {
      flagItems[n - 1][kind] = evidenceRelOrDie(value, kind, flag);
    }
  }
  for (const { n, value } of parseCheckNoVideoFlags(values['check-no-video'], flagTexts.length)) {
    flagItems[n - 1].noVideo = value;
  }
  for (const { n, value } of parseCheckNoProjectFlags(values['check-no-project'], flagTexts.length)) {
    flagItems[n - 1].noProject = value;
  }
  for (const { n, value } of parseCheckNoChatFlags(values['check-no-chat'], flagTexts.length)) flagItems[n - 1].noChat = value;
  // FRO2246: a check's own link (a design board), and how the session tried it (agentVerified).
  for (const { n, value } of parseCheckEvidenceFlags(values['check-link'], '--check-link', flagTexts.length)) {
    try { flagItems[n - 1].link = toCheckLink(value); } catch (e) { die(`--check-link: ${e.message}`); }
  }
  for (const { n, value } of parseCheckEvidenceFlags(values['check-verify'], '--check-verify', flagTexts.length)) {
    if (value.length < 10) die('--check-verify N=<how you ran it> needs at least 10 characters (the scenario or run that proved it, what it showed)');
    flagItems[n - 1].agentVerified = { at: new Date().toISOString(), by: 'agent', result: 'pass', note: value };
  }
  for (const item of [...items, ...flagItems]) {
    if (item.project && item.noProject) die(`check "${item.text}" has both a project and a no-project reason: give one or the other`);
    if (item.video && item.noVideo) die(`check "${item.text}" has both a video and a no-video reason: give one or the other`);
  }
  return [...items, ...flagItems];
}

/**
 * `ch tasks update`: attach (or replace) a project / video / audio / no-video reason on the Nth
 * EXISTING check (N as listed by `ch tasks get`). Same validation as `review`; text and tick untouched.
 */
function applyCheckEvidence(task, values) {
  const count = (task.checks || []).length;
  const given = {};
  let any = false;
  const audios = parseCheckAudioFlags(values['check-audio'], count);
  if (audios.length) any = true;
  given.noRef = parseCheckNoRefFlags(values['check-no-ref'], count);
  if (given.noRef.length) any = true;
  for (const kind of ['project', 'video', 'image']) {
    given[kind] = parseCheckEvidenceFlags(values[`check-${kind}`], `--check-${kind}`, count)
      .map(({ n, value }) => ({ n, value: evidenceRelOrDie(value, kind, `--check-${kind}`) }));
    if (given[kind].length) any = true;
  }
  given.link = parseCheckEvidenceFlags(values['check-link'], '--check-link', count).map(({ n, value }) => {
    try { return { n, value: toCheckLink(value) }; } catch (e) { return die(`--check-link: ${e.message}`); }
  });
  if (given.link.length) any = true;
  given.noVideo = parseCheckNoVideoFlags(values['check-no-video'], count);
  if (given.noVideo.length) any = true;
  given.noProject = parseCheckNoProjectFlags(values['check-no-project'], count);
  if (given.noProject.length) any = true;
  if (!any) return false;
  for (const a of given.video) for (const b of given.noVideo) {
    if (a.n === b.n) die(`check ${a.n} has both a video and a no-video reason: give one or the other`);
  }
  for (const a of given.project) for (const b of given.noProject) {
    if (a.n === b.n) die(`check ${a.n} has both a project and a no-project reason: give one or the other`);
  }
  assertClipsLevelMatched(audios.map(a => ({ where: `check ${a.n}`, clips: a.clips })), values['allow-check-owner']);
  const measured = parseCheckMeasuredFlags(values['check-measured'], count);
  assertClipsJudged(audios.map(a => ({ where: `check ${a.n}`, ...a, measured: measured.get(a.n) })), values['allow-check-owner']);
  for (const { n, audio, clips } of audios) {
    const check = task.checks[n - 1];
    check.audio = audio;
    if (clips) check.clips = clips;
    else delete check.clips;
  }
  for (const kind of ['project', 'video', 'image', 'link', 'noVideo', 'noProject', 'noRef']) {
    for (const { n, value } of given[kind]) {
      const check = task.checks[n - 1];
      check[kind] = value;
      if (kind === 'video') delete check.noVideo;
      if (kind === 'noVideo') delete check.video;
      if (kind === 'project') delete check.noProject;
      if (kind === 'noProject') delete check.project;
    }
  }
  return true;
}

/**
 * Ship a ticket into "Ready for review": record what shipped (result), add the
 * "worth checking yourself" list (checks) and move it to the review section.
 * Everything is inline flags so a cloud session can file it as one argv.
 */
function cmdReview(argv) {
  const { values, positionals } = parse(splitForceReason(argv), {
    shipped:       { type: 'string', multiple: true },
    left:          { type: 'string', multiple: true },
    tests:         { type: 'string', multiple: true },
    proven:        { type: 'string', multiple: true },
    kinds:         { type: 'string', multiple: true },
    kind:          { type: 'string', multiple: true },
    unverified:    { type: 'string', multiple: true },
    risk:          { type: 'string', multiple: true },
    fixed:         { type: 'string', multiple: true },
    opened:        { type: 'string', multiple: true },
    ci:            { type: 'string' },
    check:         { type: 'string', multiple: true },
    'check-project': { type: 'string', multiple: true },
    'check-video': { type: 'string', multiple: true },
    'check-audio': { type: 'string', multiple: true },
    'check-no-ref': { type: 'string', multiple: true },
    'check-measured': { type: 'string', multiple: true },
    'check-no-video': { type: 'string', multiple: true },
    'check-no-project': { type: 'string', multiple: true },
    'check-no-chat': { type: 'string', multiple: true },
    'check-image': { type: 'string', multiple: true },
    'check-link':  { type: 'string', multiple: true },
    'check-verify': { type: 'string', multiple: true },
    'build-app':   { type: 'string' },
    'result-json': { type: 'string' },
    section:       { type: 'string',  short: 's' },
    json:          { type: 'boolean', short: 'j' },
    rollup:        { type: 'boolean' },
    'file-left':   { type: 'boolean' },
    'design-link': { type: 'string' },
    'no-checks':   { type: 'string' },
    force:         { type: 'boolean' },
    'force-reason': { type: 'string' },
    evidence:      { type: 'string', multiple: true },
    'allow-check-owner': { type: 'boolean' },
    'allow-parked': { type: 'string' },
    'allow-design-no-checks': { type: 'string' },
    'allow-no-report': { type: 'string' },
    'allow-unanswered-pick': { type: 'string' },
    'held-pr':     { type: 'string' },
    'try-steps':   { type: 'string' },
    'add-link':    { type: 'string', multiple: true },
    'link-label':  { type: 'string', multiple: true },
    'clear-unverified':   { type: 'boolean' },
    'resolve-unverified': { type: 'string' },
    ask:           { type: 'string', multiple: true },
    'ask-details': { type: 'string', multiple: true },
    'ask-by':      { type: 'string' },
    'same-judgement': { type: 'boolean' },
    'not-same':    { type: 'string' },
  });
  // `review --force T1 ...`: the id came right after a bare --force.
  if (!positionals.length && values['force-reason'] !== undefined) {
    positionals.push(values['force-reason']);
    delete values['force-reason'];
  }

  if (values.rollup) {
    // One-off tidy: children of an epic still sitting in Ready for review fold into their epic.
    const doc = load();
    ensureSections(doc);
    const reviewSection = sectionById(doc, REVIEW_SECTION);
    const doneSection = sectionById(doc, 'done');
    const children = reviewSection.tasks.filter(t => epicOf(doc, t));
    const today = todayStr();
    const moved = [];
    for (const child of children) {
      const unanswered = unansweredPickBlock(child);
      if (unanswered) { printErr(`review: left in review: ${unanswered}`); continue; }
      // AGE162: a held "Try on branch" check was gated when it was filed (older ones carry the generic text); skip it here.
      const checkItems = (child.checks || []).filter(c => !c.checked).map(c => ({ text: c.text, project: c.project, video: c.video, audio: c.audio, clips: c.clips, noRef: c.noRef, image: c.image, link: c.link, taste: c.taste, noVideo: c.noVideo, noProject: c.noProject, noChat: c.noChat, agentVerified: c.agentVerified, heldPr: c.heldPr }));
      assertChecksAreTals(checkItems.filter(c => !(c.heldPr && /^Try on branch\b/i.test(c.text))), values['allow-check-owner']);
      // PRO224: one bad child stays behind with its reason; the rest of the tidy goes on.
      const repeated = values['not-same'] === undefined ? checkRepeatMessage(doc, child, checkItems) : '';
      const unfit = values['allow-check-owner'] ? '' : (soundCheckNamesClipsProblem(checkItems) || (process.env.CH_NO_CHECK_PROJECT_GATE === '1' ? '' : checkItems.map(c => checkUnclearProblem(c) && `"${c.text}": ${checkUnclearProblem(c)}`).find(Boolean)));
      if (repeated || unfit) { printErr(`review: left in review: ${child.id}: ${repeated || unfit}`); continue; }
      const rolled = rollUpIntoEpic(doc, child, checkItems);
      reviewSection.tasks = reviewSection.tasks.filter(t => t.id !== child.id);
      appendHistory(child, { event: 'moved', from: REVIEW_SECTION, to: 'done' });
      child.updated = today;
      doneSection.tasks.push(child);
      if (rolled.moveEpicToReview || rolled.moveEpicToDone) rolled.epic.checked = true;
      rolled.epic.updated = today;
      if (rolled.moveEpicToReview || rolled.moveEpicToDone) {
        const dest = rolled.moveEpicToDone ? doneSection : reviewSection;
        const src = sectionById(doc, rolled.epicSection);
        src.tasks = src.tasks.filter(t => t.id !== rolled.epic.id);
        appendHistory(rolled.epic, { event: 'moved', from: rolled.epicSection, to: dest.id });
        dest.tasks.push(rolled.epic);
      }
      moved.push(`${child.id}->${rolled.epic.id}`);
    }
    save(doc);
    if (values.json) { jsonOut({ rolledUp: moved }); return; }
    ok(moved.length ? `rolled up ${moved.length}: ${moved.join(', ')}` : 'no children of an epic in review');
    return;
  }

  const id = positionals[0];
  if (!id) die('usage: ch tasks review <id> [--shipped "..."]... [--left "..."]... [--tests "..."]... [--ci "..."] [--unverified/--risk/--fixed/--opened "..."]... (--check "..."... [--check-project N=<path>]... [--check-video N=<path>]... [--check-audio N=[<label>=]<path>]... [--check-no-ref N=<reason>]... [--check-measured N=<number>]... [--check-no-video N=<reason>]... [--check-no-project N=<reason>]... [--check-no-chat N=<reason>]... | --no-checks "<reason>") [--result-json \'<json>\'] [--clear-unverified] [--resolve-unverified N] [--force] [--held-pr "<why>" --try-steps "<steps>"] [--ask "<question>" --ask-details "<at least 60 chars>"]... [--same-judgement | --not-same "<why>"] [--add-link URL]');

  let base = {};
  if (values['result-json'] !== undefined) {
    try {
      base = JSON.parse(values['result-json']);
    } catch (e) {
      die(`invalid --result-json: ${e.message}`);
    }
    if (!base || typeof base !== 'object' || Array.isArray(base)) die('invalid --result-json: must be a JSON object');
  }
  if (values['ask-by'] !== undefined && askByError(values['ask-by'])) die(askByError(values['ask-by']));
  if (values['ask-by'] !== undefined && !(values.ask || []).length) die('--ask-by needs an --ask "<question>"');
  if ((values['ask-details'] || []).length > (values.ask || []).length) die('--ask-details pairs with --ask by position: give one --ask-details after each --ask "<question>"');
  const asList = (v) => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);
  const checkItems = reviewCheckItems(base, values);
  const checkTexts = checkItems.map(c => c.text);

  const hasResult = values['result-json'] !== undefined || ['shipped', 'left', 'tests', 'proven', 'kinds', 'kind', 'ci', 'unverified', 'risk', 'fixed', 'opened'].some(k => values[k] !== undefined);
  let result = null;
  if (hasResult) {
    const { checks: _checks, ...rest } = base;
    const merged = { ...rest };
    for (const k of ['shipped', 'left', 'tests', 'proven', 'unverified', 'fixed', 'opened']) {
      if (values[k]) merged[k] = [...asList(rest[k]), ...values[k]];
    }
    if (values.kinds || values.kind) merged.kinds = [...asList(rest.kinds), ...(values.kinds || []), ...(values.kind || [])];
    if (values.risk) merged.risks = [...asList(rest.risks), ...values.risk];
    if (values.ci !== undefined) merged.ci = values.ci;
    try {
      result = normalizeResult(merged);
    } catch (e) {
      die(`invalid result: ${e.message}`);
    }
  }
  // PRO86: each "needs-tal: taste: ..." Unverified line becomes a check (with its media), never an ask.
  let tasteChecks = [];
  if (result?.unverified?.length) {
    try {
      const t = tasteLinesToChecks(result.unverified, evidenceRelOrDie);
      result.unverified = t.unverified;
      tasteChecks = t.checks;
    } catch (e) { die(`review: ${e.message}`); }
  }

  const doc = load();
  const { task, section: fromSection } = resolveTask(doc, id, values.section);
  // FRO2246 (item 4): on a design ticket, a check that names the board or design gets the design link on its row.
  const designUrl = values['design-link'] || (task.links || []).find(l => /^https:\/\/claude\.ai\/(code\/)?artifact\//.test(l.url || '') && /design|board|canvas/i.test(l.label || ''))?.url;
  if (designUrl && /^https:\/\//.test(designUrl)) {
    for (const c of checkItems) if (!c.link && DESIGN_BOARD_RE.test(c.text)) c.link = { label: 'Design board', url: designUrl };
  }
  // AGE214: a check that names "the board" needs the board linked, and a board that has an answer is no check.
  {
    const boardTexts = checkItems.map(c => c.text);
    const own = checkItems.filter(c => mentionsBoard(c.text) && c.link).map(c => c.link);
    const boardProblem = boardCheckProblem(boardTexts, { tasks: ticketAndEpic(doc, task), extraLinks: [values['design-link'], ...(values['add-link'] || []), ...own].filter(Boolean) })
      || boardAnsweredProblem(boardTexts, task);
    if (boardProblem) die(boardProblem);
  }
  assertChecksAreTals(checkItems, values['allow-check-owner']);
  assertChecksWorthReviewer(checkItems, values['allow-check-owner'], openChecksOfTicketAndEpic(doc, task));
  assertSoundChecksArePlain(checkItems, values['allow-check-owner']);
  assertSoundChecksNameClips(checkItems, values['allow-check-owner']);
  assertClipsLevelMatched(checkItems.map(c => ({ where: `check "${c.text}"`, clips: c.clips })), values['allow-check-owner']);
  {
    // --check-measured counts the --check flags, which follow the checks of --result-json in checkItems.
    const flagCount = (values.check || []).length, before = checkItems.length - flagCount;
    const measured = parseCheckMeasuredFlags(values['check-measured'], flagCount);
    const lines = assertClipsJudged(checkItems.map((c, i) => ({ where: `check "${c.text}"`, audio: c.audio, clips: c.clips, measured: measured.get(i - before + 1) })), values['allow-check-owner']);
    if (result && lines.length) result.tests = [...(result.tests || []), ...lines];
  }
  // WEB40: website/backend checks have no synth project; fill the reason instead of failing the gate.
  if (NO_SYNTH_PROJECT[task.project]) for (const c of checkItems) if (!c.project && !c.noProject) c.noProject = NO_SYNTH_PROJECT[task.project];
  // PRO100: every --check carries a project to open or says why it has none (taste lines and held-PR checks added later are exempt).
  // FRO2246: and is turnkey (AI ticket: its project or audio; a clip, still or audio; tried by the session unless it is taste).
  // (CH_NO_CHECK_PROJECT_GATE=1 switches these off: for this repo's own fixture tests, not for sessions.)
  const gatesOff = process.env.CH_NO_CHECK_PROJECT_GATE === '1';
  // FRO3102: a check about the AI chat attaches a project that carries the conversation (taste lines included).
  const hasChat = project => fs.existsSync(path.join(dataRoot(), 'evidence', project, REVIEW_CHAT_FILE));
  let heldChatProblem = null;
  const projectProblem = gatesOff ? null : (checkProjectGateProblem(checkItems)
    || chatCheckProblem([...checkItems, ...tasteChecks], {
      flagStart: checkItems.length - (values.check || []).length, hasChat,
    })
    || (process.env.CH_NO_TURNKEY_GATE === '1' ? null // the project-gate tests only; turnkey-check.test.js runs it
      : turnkeyCheckProblem(checkItems, { labels: ticketAndEpic(doc, task).flatMap(t => t.labels || []), project: task.project, heldPr: !!values['held-pr'], trySteps: values['try-steps'], alwaysOnPorts: readAlwaysOnPorts(dataRoot()) })));
  if (tasteChecks.length) {
    assertSoundChecksArePlain(tasteChecks, values['allow-check-owner']);
    assertSoundChecksNameClips(tasteChecks, values['allow-check-owner']);
    const added = foldTasteChecks(tasteChecks, [...checkItems, ...(task.checks || []), ...(epicOf(doc, task)?.task.checks || [])]);
    checkItems.push(...added);
    checkTexts.push(...added.map(c => c.text));
  }
  ensureSections(doc); // documents from before "Ready for review" lack the section
  const toSection = sectionById(doc, REVIEW_SECTION);
  if (!toSection) die(`section "${REVIEW_SECTION}" not found in document. Try 'ch tasks lint --fix'`);

  assertNoOpenSubtasks(task, values.force);
  if (epicOf(doc, task)) assertNoOpenAsk(task); // AGE98: a child under an epic rolls up into Done
  // PRO72: closing the last runnable child must not leave the live epic with only backlog tickets open.
  const liveEpic = epicOf(doc, task)?.task;
  if (liveEpic) {
    const parkedLeft = parkedAfterClosing(doc, liveEpic, task.id);
    const allowParked = values['allow-parked'] === undefined ? null : values['allow-parked'].trim();
    if (values['allow-parked'] !== undefined && !allowParked) die('--allow-parked needs a reason: --allow-parked "<why the epic may sit with only backlog tickets>"');
    if (parkedLeft.length && !allowParked) {
      die(`reviewing ${task.id} would leave epic ${liveEpic.id} with only backlog tickets open (${parkedLeft.join(', ')}), so it could never start. Move ${parkedLeft.join(', ')} to a "(later)" epic or to todo first. (--allow-parked "<why>" overrides.)`);
    }
    if (parkedLeft.length) printErr(`review: warning: ${liveEpic.id} is left with only backlog tickets (${parkedLeft.join(', ')}): ${allowParked}`);
  }
  // PRO34: a review needs something to check (children of an epic too, their checks roll up).
  const noChecksReason = values['no-checks'] === undefined ? null : values['no-checks'].trim();
  if (values['no-checks'] !== undefined && !noChecksReason) die('--no-checks needs a reason: --no-checks "<why there is nothing to check>"');
  if (!checkTexts.length && !(task.checks || []).length && !noChecksReason) {
    die(`${id} has nothing to check: pass --check "<what Tal should look at>" (repeatable), or --no-checks "<reason>" when there is genuinely nothing to look at`);
  }

  if (isDesignTicket(task)) {
    // A design pick closed with --no-checks shows Tal's pick nowhere, and tickets blocked by it unblock without it.
    if (noChecksReason && !checkTexts.length && !(task.checks || []).length) {
      const allowDesign = values['allow-design-no-checks'] === undefined ? null : values['allow-design-no-checks'].trim();
      if (values['allow-design-no-checks'] !== undefined && !allowDesign) die('--allow-design-no-checks needs a reason: --allow-design-no-checks "<why Tal already answered elsewhere>"');
      if (!allowDesign) {
        die(`${task.id} is a design pick: --no-checks would close it with Tal's pick shown nowhere. Pass --check "Comment A, B or C on the board" (with --design-link <board url>) so the pick shows on the Checks page, or --allow-design-no-checks "<why>" when Tal already answered elsewhere.`);
      }
      printErr(`review: warning: ${task.id} is a design pick closed with no check: ${allowDesign}`);
    }
    if (values['design-link']) {
      if (!/^https:\/\//.test(values['design-link'])) die('--design-link must be an https URL');
      if (!Array.isArray(task.links)) task.links = [];
      if (!task.links.some(l => l.url === values['design-link'])) task.links.push({ url: values['design-link'], label: 'Design canvas' });
    } else if (!hasDesignLink(task)) {
      die(`${task.id} needs design review: pass --design-link <artifact url> so the review card links the design board (or add one with ch tasks update ${task.id} --add-link <url> --link-label "Design canvas")`);
    }
  }

  // PRO37: a ui/audio ticket reaches review only with its proofs done.
  const evidenceRels = (values.evidence || []).map(v => evidenceRelOrDie(v, 'file', '--evidence'));
  const forceReason = values['force-reason'] === undefined ? null : values['force-reason'].trim();
  const unverifiedAfter = (result || task.result)?.unverified || [];
  const proofProblem = proofGateProblem({
    task,
    epic: epicOf(doc, task)?.task,
    unverified: unverifiedAfter,
    hasEvidence: evidenceRels.length > 0 || (task.reviewEvidence || []).length > 0
      || checkItems.some(c => c.project || c.video || c.audio),
  });
  // PRO33: a warning, never a refusal.
  if (proofLineMissing(task, epicOf(doc, task)?.task, result || task.result)) printErr(`review: warning: ${task.id}: ${PROOF_LINE_MISSING_TEXT}`);
  // AGE399: a follow-up waiting on this review's pick or listen check needs its own linked ask, or autorun starts it with nothing to build.
  const needAsk = dependantsNeedingAsk(doc, task.id, [...checkTexts, ...(task.checks || []).filter(c => c && !c.checked && !c.handedTo).map(c => c.text)]);
  if (needAsk.length) printErr(`review: warning: ${needAsk.join(', ')} ${needAsk.length > 1 ? 'wait' : 'waits'} on ${task.id}'s pick or listen check and ${needAsk.length > 1 ? 'have' : 'has'} no ask: ch tasks ask <id> "<question>" --details "<60+ characters>" --link-check ${task.id}:<n> --tag unblocks`);
  if (proofProblem && !forceReason) {
    die(values.force && values['force-reason'] !== undefined ? `--force needs a reason: --force "<why>"\n${proofProblem}` : proofProblem);
  }

  if (projectProblem && !forceReason) {
    die(values.force && values['force-reason'] !== undefined ? `--force needs a reason: --force "<why>"\n${projectProblem}` : projectProblem);
  }
  // PRO216: a Left line that waits on Tal is lost once the card closes: it needs a question.
  if (!forceReason && !values['file-left']) {
    const openAskIds = new Set(doc.sections.flatMap(s => s.tasks).filter(t => (t.asks || []).some(a => a.state === 'open')).map(t => t.id));
    const asks = [...(task.asks || []).filter(a => a.state === 'open'), ...(values.ask || []).map(text => ({ text }))];
    const lost = unaskedLeftLines(result?.left, { id: task.id, asks, openAskIds, commands: syncCommands(dataRoot()) });
    if (lost.length) die(`review: these --left lines wait on Tal but no question carries them:\n${lost.map(l => `  ${l}`).join('\n')}\nAsk with --ask (or ch tasks ask; one question per line), name the ticket that already asks, or pass --force "<why>".`);
  }
  // PRO241: a needs-tal: part further into a line is held and shown nowhere.
  const buried = forceReason ? [] : (result?.unverified || []).filter(embeddedNeedsTal);
  if (buried.length) die(`review: a needs-tal: part inside another line is shown nowhere. Start its own --unverified line with needs-tal: instead:\n${buried.map(l => `  ${l}`).join('\n')}`);
  if (!forceReason) assertChecksClear([...checkItems, ...(result?.unverified || []).filter(isNeedsTalLine).map(raw => { const l = parseNeedsTalLine(raw); return { text: l.text, ...l.media }; })], values['allow-check-owner']);

  // PRO70: an open PR blocks review unless --held-pr says why (adds the "try on branch" check).
  const newLinks = (values['add-link'] || []).map((url, i) => ({ url, ...((values['link-label'] || [])[i] ? { label: values['link-label'][i] } : {}) }));
  const pr = openPrGate({ id, heldPr: values['held-pr'], trySteps: values['try-steps'], links: [...(task.links || []), ...newLinks], project: task.project, checks: [...checkItems, ...(task.checks || [])] });
  if (pr.error) die(pr.error);
  pr.warnings.forEach(w => printErr(`review: warning: ${w}`));
  // AGE304: a ticket whose title promises a report must hand over something to open.
  if (values['allow-no-report'] !== undefined && !values['allow-no-report'].trim()) die('--allow-no-report needs a reason: --allow-no-report "<why there is no page to open>"');
  const reportProblem = reportLinkProblem({ id, title: task.title, links: task.links, newLinks, evidence: [...evidenceRels, ...(task.reviewEvidence || [])], allow: (values['allow-no-report'] || '').trim() });
  if (reportProblem) die(`review: ${reportProblem}`);
  if (values['try-steps'] !== undefined && !pr.held) die('--try-steps goes with --held-pr (a PR held open on purpose)');
  if (values['build-app'] !== undefined && !pr.held) die('--build-app goes with --held-pr (the build of the unmerged branch)');
  // FRO2246 (WEB5): a script the steps or checks name must exist where they say (an old checkout lacks it).
  {
    const missing = [values['try-steps'] || '', ...checkItems.map(c => c.text)]
      .flatMap(t => missingScriptPaths(t, { exists: fs.existsSync, home: os.homedir(), roots: readScriptRoots(dataRoot()) }));
    if (missing.length) die(`review: these script paths do not exist: ${[...new Set(missing)].join(', ')}. Bring that checkout to current main (git pull --ff-only) or fix the path, and never hand Tal a path: give the button or steps instead.`);
  }
  // FRO2246 (item 2): Open project on a held PR opens that branch's build, never the newest main one.
  if (pr.held) {
    const home = dataRoot();
    if (values['build-app'] !== undefined) {
      const app = resolveBuildApp(values['build-app']);
      if (!app) die(`--build-app must be an existing .app bundle: ${values['build-app'].trim()}`);
      pr.held.buildApp = app;
      registerReviewApp(home, app);
    } else if (task.project === 'frontend' && !gatesOff) {
      const picked = pickReviewApp(readReviewApps(home), pr.held.branch || '');
      if (!picked?.branch) {
        die(`${task.id}: no build of branch ${pr.held.branch || '<branch>'} is registered, so Open project would have nothing to open. Build the branch's app in its worktree (agentsynth profile slot build) and pass --build-app <path to the .app>.`);
      }
      pr.held.buildApp = picked.app;
    }
  }
  {
    // FRO1979: the held check inherits the project/video of the review's other checks (else the ticket's own).
    const own = checkItems.length ? checkItems.slice() : (task.checks || []);
    const held = pr.checks.map(text => inheritHeldCheckEvidence({ text }, own, { project: task.project }));
    // AGE162: the steps go through the same owner gate as any check ("run the eval" is refused).
    // WEB39: the launch command a website ticket must carry is setup for Tal's look, not a task for Tal, so it is not judged.
    assertChecksAreTals(held.map(h => ({ ...h, text: h.text.replace(/`scripts\/launch-web-branch\.sh[^`]*`/g, 'the branch site') })), values['allow-check-owner']);
    assertChecksWorthReviewer(held.map(h => ({ ...h, heldPr: true })), values['allow-check-owner']);
    // PRO224: a plain check and its "Try on branch" twin are one judgement: the held one stays, with the plain one's question.
    for (const [i, h] of values['not-same'] === undefined ? held.entries() : []) {
      const { text, dropped } = absorbIntoHeld(h.text, checkItems);
      if (!dropped.length) continue;
      held[i] = keepFoldedEvidence(inheritHeldCheckEvidence({ text }, [...dropped, ...own], { project: task.project }), dropped[0]);
      for (const d of dropped) checkItems.splice(checkItems.indexOf(d), 1);
      if (!values.json) print(`review: ${dropped.length} check(s) folded into the "Try on branch" check (same judgement)`);
    }
    // FRO3102: these join after the gates above, on an inherited project, so the chat rule runs on them here.
    heldChatProblem = gatesOff ? null : chatCheckProblem(held, { hasChat, label: 'try-steps check' });
    if (heldChatProblem && !forceReason) die(heldChatProblem);
    checkItems.push(...held);
  }
  assertChecksNotRepeated(doc, task, checkItems, values['not-same'], { linkable: true });
  if (values['not-same'] === undefined) {
    const asked = (values.ask || []).map(text => reviewAskRepeatMessage(doc, task, text)).find(Boolean);
    if (asked) die(`review: ${asked}`);
  }
  if (pr.held) {
    task.heldPr = pr.held;
    // PRO92: every check of this review is about a build of the unmerged PR's branch.
    for (const item of checkItems) item.heldPr = { pr: pr.held.pr, branch: pr.held.branch || '', ...(pr.held.buildApp ? { buildApp: pr.held.buildApp } : {}) };
  }
  if (newLinks.length) task.links = [...(task.links || []), ...newLinks];

  // PRO90: one judgement, one card: a new check that repeats an open question (or a --ask that repeats a check) links or says it differs.
  if (values['same-judgement'] && values['not-same'] !== undefined) die('review: pass --same-judgement or --not-same, not both');
  if (values['not-same'] !== undefined && !values['not-same'].trim()) die('review: --not-same needs a reason: --not-same "<why these are different judgements>"');
  const overlap = reviewOverlap(doc, task, checkItems, { askTexts: values.ask || [], sameJudgement: !!values['same-judgement'], notSame: values['not-same'] });
  if (overlap.error) die(`review: ${overlap.error}`);
  applyLinks(overlap.links);
  // After --design-link / --add-link are on the ticket: FRO2771's board arrived in the review call itself.
  assertPickAnswered(task, fromSection.id, values['allow-unanswered-pick']);

  // FRO2829: the card's checks filed before today's rules (FRO1921 no project, FRO2449 "run the ... test") reach Tal
  // with it, so they pass the same filing rules now. --allow-check-owner or --force "<why>" keeps them, marked accepted.
  // The gates the new checks just passed are switched off the same way (CH_NO_CHECK_PROJECT_GATE / CH_NO_TURNKEY_GATE:
  // this repo's fixture tests only).
  const sweepOpts = {
    off: gatesOff ? ['project', 'turnkey'] : (process.env.CH_NO_TURNKEY_GATE === '1' ? ['turnkey'] : []),
    fixtures: gatesOff, alwaysOnPorts: readAlwaysOnPorts(dataRoot()),
  };
  const accepted = values['allow-check-owner'] ? 'kept with --allow-check-owner' : (forceReason ? `kept with --force: ${forceReason}` : null);
  {
    const cardIds = [task.id, epicOf(doc, task)?.task.id].filter(Boolean);
    const stale = openCheckFilingProblems(doc, { ids: cardIds, ...sweepOpts });
    if (stale.length && !accepted) die(storedChecksProblem(stale));
    for (const r of stale) {
      const c = findTask(doc, r.id)?.task.checks?.[r.n - 1];
      if (c) c.ruleOverride = accepted;
    }
  }
  // A new check filed past a rule on purpose is not flagged again by the sweep; only the ones that broke a rule are marked.
  if (accepted) {
    const ctx = { ...sweepOpts, labels: ticketAndEpic(doc, task).flatMap(t => t.labels || []), project: task.project, existing: openChecksOfTicketAndEpic(doc, task) };
    for (const item of checkItems) if (checkFilingProblems(item, ctx).length) item.ruleOverride = accepted.replace(/^kept/, 'filed');
  }
  if (result) task.result = result;
  if (evidenceRels.length) task.reviewEvidence = [...new Set([...(task.reviewEvidence || []), ...evidenceRels])];
  if ((proofProblem || projectProblem || heldChatProblem) && forceReason) task.forcedReview = { reason: forceReason, at: new Date().toISOString() };
  if (noChecksReason && !checkTexts.length && !(task.checks || []).length) task.noChecksReason = noChecksReason;
  applyUnverifiedEdits(task, values);
  (values.ask || []).forEach((text, i) => {
    try {
      addAsk(task, {
        text, by: values['ask-by'], checkRefs: overlap.askRefs[i], notSame: values['not-same'],
        details: (values['ask-details'] || [])[i], labels: ticketAndEpic(doc, task).flatMap(t => t.labels || []),
      });
    } catch (e) {
      die(`--ask: ${e.message}${/seen or heard/.test(e.message) ? `. review --ask has no media flags: use ch tasks ask ${task.id} "<question>" --details "..." with --video/--audio/--image/--project/--board` : ''}`);
    }
  });
  const filed = values['file-left'] ? fileLeftovers(doc, task) : [];
  const today = todayStr();

  // A ticket under an epic hands its result and checks to the epic and goes to Done, so
  // "Ready for review" only ever holds epics (and standalone tickets).
  // PRO94: a check the agent already verified on the child keeps its marker on the epic's copy.
  for (const item of checkItems) {
    const own = (task.checks || []).find(c => c.text === item.text && c.agentVerified);
    if (own && !item.agentVerified) item.agentVerified = own.agentVerified;
  }
  const rolled = epicOf(doc, task) ? rollUpIntoEpic(doc, task, checkItems) : null;
  if (rolled) {
    const doneSection = sectionById(doc, 'done');
    task.checked = true;
    task.updated = today;
    if (fromSection.id !== 'done') {
      fromSection.tasks = fromSection.tasks.filter(t => t.id !== id);
      appendHistory(task, { event: 'moved', from: fromSection.id, to: 'done', note: task.noChecksReason ? `no checks: ${task.noChecksReason}` : undefined });
      doneSection.tasks.push(task);
    }
    const { epic, epicSection } = rolled;
    if (rolled.moveEpicToReview || rolled.moveEpicToDone) epic.checked = true;
    epic.updated = today;
    if (rolled.moveEpicToReview || rolled.moveEpicToDone) {
      const dest = rolled.moveEpicToDone ? doneSection : toSection;
      const src = sectionById(doc, epicSection);
      src.tasks = src.tasks.filter(t => t.id !== epic.id);
      appendHistory(epic, { event: 'moved', from: epicSection, to: dest.id });
      dest.tasks.push(epic);
    }
    const unpinned = autoUnpin(doc, task);
    save(doc);
    if (values.json) {
      jsonOut({ id, section: 'done', from: fromSection.id, epic: epic.id, epicMoved: rolled.moveEpicToReview || rolled.moveEpicToDone, epicTo: rolled.moveEpicToDone ? 'done' : rolled.moveEpicToReview ? 'review' : null, added: rolled.added, result: task.result || null, unpinned, filed });
      return;
    }
    ok(`review ${id} -> done; result and ${rolled.added} check(s) rolled up into epic ${epic.id}${rolled.moveEpicToDone ? ' (no checks: epic now done)' : rolled.moveEpicToReview ? ' (now in review)' : ''}${unpinNote(unpinned)}${filedNote(filed)}`);
    printAsksNotice(doc);
    return;
  }

  const added = addChecks(task, checkItems);
  task.checked = true;
  task.updated = today;

  // PRO205: nothing to check and no open question: straight to Done (its Left and Unverified lines stay on it).
  const destSection = nothingForTal(task) ? sectionById(doc, 'done') : toSection;
  const moved = fromSection.id !== destSection.id;
  if (moved) {
    fromSection.tasks = fromSection.tasks.filter(t => t.id !== id);
    appendHistory(task, { event: 'moved', from: fromSection.id, to: destSection.id, note: task.noChecksReason ? `no checks: ${task.noChecksReason}` : undefined });
    destSection.tasks.push(task);
  }
  const unpinned = autoUnpin(doc, task);
  save(doc);

  if (values.json) {
    jsonOut({ id, section: destSection.id, from: fromSection.id, moved, checks: (task.checks || []).length, added, noChecksReason: task.noChecksReason || null, result: task.result || null, unpinned, filed });
    return;
  }
  ok(`review ${id}${moved ? ` moved from ${fromSection.id}${destSection.id === 'done' ? ' to done (nothing for you to check)' : ''}` : ` (already in ${destSection.id === 'done' ? 'done' : 'review'})`}, ${added} check(s) added${task.noChecksReason ? ` (no checks: ${task.noChecksReason})` : ''}${unpinNote(unpinned)}${filedNote(filed)}`);
  printAsksNotice(doc);
}

/** PRO73: after review / done, say how many asks wait for Tal on the Plan page (nothing when none). */
function printAsksNotice(doc) {
  const line = asksNotice(countAsks(doc));
  if (line) print(line);
}

/** --clear-unverified / --resolve-unverified N on a ticket's result (review and update). Returns true when it changed anything. */
function applyUnverifiedEdits(task, values) {
  let changed = false;
  if (values['clear-unverified']) {
    clearUnverified(task);
    changed = true;
  } else if (values['resolve-unverified'] !== undefined) {
    const n = Number(values['resolve-unverified']);
    try { resolveUnverified(task, n); } catch (e) { die(e.message); }
    changed = true;
  }
  return changed;
}

/** A ticket that is a design pick or design review (label `design`, or a Co-task pick / Design: title). */
function isDesignTicket(task) {
  return (task.labels || []).includes('design') || /^(Co-task: pick|Design:)/i.test(task.title || '');
}

/** True when the ticket links a published design artifact (a claude.ai artifact page). */
function hasDesignLink(task) {
  return (task.links || []).some(l => /^https:\/\/claude\.ai\/(code\/)?artifact\//.test(l.url || ''));
}

/**
 * `review --file-left`: one follow-up ticket per left-over / unverified line of `task`'s
 * result, under the same epic (else the same parent), linked back with reviewOf and listed
 * in the result's `opened`. A line already filed for this ticket is skipped, so re-running
 * the review doesn't duplicate. Returns [{ id, title, kind }].
 */
function fileLeftovers(doc, task) {
  const parentId = epicOf(doc, task)?.task.id || task.parentId || null;
  const existing = new Set(flatTasks(doc).filter(t => t.reviewOf === task.id).map(t => t.title));
  const todo = sectionById(doc, 'todo');
  if (!todo) die('section "todo" not found in document. Try \'ch tasks lint --fix\'');
  const filed = [];
  for (const [kind, lines] of [['left', task.result?.left], ['unverified', task.result?.unverified]]) {
    for (const line of lines || []) {
      const title = kind === 'unverified' ? `Verify: ${line}` : line;
      if (existing.has(title)) continue;
      existing.add(title);
      const id = nextId(doc, task.project || null);
      const why = kind === 'unverified' ? 'could not be checked' : 'was left over';
      const child = {
        id,
        title,
        checked: false,
        priority: 'medium',
        type: DEFAULT_TICKET_TYPE_ID,
        created: todayStr(),
        updated: null,
        subtasks: [],
        checks: [],
        description: `## In plain words\n**What you'll notice:** ${line}\n**Why it matters:** this ${why} when ${task.id} shipped.\n**How to check it:** see ${task.id}'s review card.\n\n## Technical detail (for Claude)\nFiled by \`ch tasks review ${task.id} --file-left\` from its result's \`${kind}\` list.`,
        reviewOf: task.id,
        labels: ['model:sonnet'],
      };
      if (parentId) child.parentId = parentId;
      if (task.project) child.project = task.project;
      appendHistory(child, { event: 'created', to: 'todo' });
      todo.tasks.push(child);
      filed.push({ id, title, kind });
    }
  }
  if (filed.length && task.result) {
    task.result.opened = [...(task.result.opened || []), ...filed.map(f => `${f.id}: ${f.title}`)];
  }
  return filed;
}

const filedNote = (filed) => (filed.length ? `; filed ${filed.map(f => f.id).join(', ')}` : '');

/** PRO252: a closed ticket hides its open tickets from the epic above (they still hold it open). Warn, never refuse. */
function warnOpenChildren(doc, id, verb) {
  const open = openDescendants(doc, id).map(r => r.task.id);
  if (!open.length) return;
  printErr(`${verb}: warning: ${id} still has ${open.length} open ticket${open.length === 1 ? '' : 's'} under it (${open.join(', ')}): close ${open.length === 1 ? 'it' : 'them'}, or move with ch tasks update <id> --parent <epic>`);
}

function cmdDone(argv) {
  const { values, positionals } = parse(argv, {
    section: { type: 'string',  short: 's' },
    json:    { type: 'boolean', short: 'j' },
    force:   { type: 'boolean' },
    'allow-unanswered-pick': { type: 'string' },
  });

  const id = positionals[0];
  if (!id) die('usage: ch tasks done <id> [--force] [--allow-unanswered-pick "<why>"]');

  const doc = load();
  const { task, section: fromSection } = resolveTask(doc, id, values.section);
  if (fromSection.id !== 'done') {
    assertNoOpenAsk(task);
    assertReviewNotClosedBySession(task, fromSection.id, values.force);
    assertNoOpenSubtasks(task, values.force);
  }
  assertPickAnswered(task, fromSection.id, values['allow-unanswered-pick']);
  const epicBefore = epicOf(doc, task)?.task.id;

  const doneSection = sectionById(doc, 'done');
  if (!doneSection) die('section "done" not found in document. Try \'ch tasks lint --fix\'');

  const alreadyDone = fromSection.id === 'done';

  // Mark checked
  task.checked = true;
  const today = todayStr();
  task.updated = today;

  if (!alreadyDone) {
    fromSection.tasks = fromSection.tasks.filter(t => t.id !== id);
    appendHistory(task, { event: 'moved', from: fromSection.id, to: 'done' });
    doneSection.tasks.push(task);
  }

  warnOpenChildren(doc, id, 'done');
  const spawned = !alreadyDone ? maybeSpawnRecurrence(doc, task, today) : null;
  const rolled = epicBefore ? rollUpEpics(doc, epicBefore) : { epics: [], unpinned: [] };
  const unpinned = [...new Set([...autoUnpin(doc, task), ...rolled.unpinned])];
  save(doc);

  if (values.json) {
    jsonOut({ id, section: 'done', checked: true, spawned: spawned?.id || null, unpinned, epicMoved: rolled.epics });
    return;
  }
  ok(`done ${id}${alreadyDone ? ' (already in done)' : ` moved from ${fromSection.id}`}${spawned ? ` (spawned ${spawned.id})` : ''}${unpinNote(unpinned)}${epicNote(rolled.epics)}`);
  printAsksNotice(doc);
}

/** Copy --note-image files into attachments/<id>/; dies with a clear message on a bad file. */
function storeNoteImages(id, files) {
  const out = [];
  for (const f of files || []) {
    try { out.push(storeImageFile(dataRoot(), id, path.resolve(f))); } catch (e) { die(e.message); }
  }
  return out;
}

function cmdUpdate(argv) {
  const { values, positionals } = parse(argv, {
    description:     { type: 'string' },
    'add-description': { type: 'string' },
    note:            { type: 'string' }, // legacy alias for description
    'add-note':      { type: 'string' },
    'note-image':    { type: 'string', multiple: true }, // image file(s) for --add-note / --edit-note
    'edit-note':     { type: 'string' },  // N (1-based); pairs with --note-text
    'note-text':     { type: 'string' },
    title:           { type: 'string', short: 't' },
    priority:        { type: 'string', short: 'p' },
    type:            { type: 'string' },
    parent:          { type: 'string' },
    'clear-parent':  { type: 'boolean' },
    color:           { type: 'string' },
    'clear-color':   { type: 'boolean' },
    due:             { type: 'string' },
    'clear-due':     { type: 'boolean' },
    start:           { type: 'string' },
    'clear-start':   { type: 'boolean' },
    jira:            { type: 'string' },
    'clear-jira':    { type: 'boolean' },
    issue:           { type: 'string' },
    'clear-issue':   { type: 'boolean' },
    project:         { type: 'string' },
    'clear-project': { type: 'boolean' },
    energy:          { type: 'string' },
    'clear-energy':  { type: 'boolean' },
    lane:            { type: 'string' },
    'clear-lane':    { type: 'boolean' },
    'auto-priority': { type: 'string' },
    'auto-rank':     { type: 'string' },
    'clear-auto-rank': { type: 'boolean' },
    model: { type: 'string' },
    'clear-model': { type: 'boolean' },
    snooze:          { type: 'string' },
    'clear-snooze':  { type: 'boolean' },
    decision:        { type: 'string' },
    'no-check-line': { type: 'string' },
    'remove-decision': { type: 'string' },
    'clear-decisions': { type: 'boolean' },
    'remove-note':   { type: 'string' },
    'clear-notes':   { type: 'boolean' },
    'remove-time-entry': { type: 'string' },
    'clear-time-entries': { type: 'boolean' },
    'log-time':      { type: 'string' },
    'clear-logged':  { type: 'boolean' },
    'set-logged':    { type: 'string' },
    recur:           { type: 'string' },
    'recur-interval': { type: 'string' },
    'clear-recur':   { type: 'boolean' },
    blocked:         { type: 'boolean' },
    unblocked:       { type: 'boolean' },
    'waiting-on':    { type: 'string' },
    'clear-waiting-on': { type: 'boolean' },
    'add-label':     { type: 'string', multiple: true },
    'remove-label':  { type: 'string', multiple: true },
    'clear-labels':  { type: 'boolean' },
    'add-link':      { type: 'string', multiple: true },
    'link-label':    { type: 'string', multiple: true },
    'remove-link':   { type: 'string' },
    'clear-links':   { type: 'boolean' },
    'add-blocked-by': { type: 'string', multiple: true },
    'remove-blocked-by': { type: 'string', multiple: true },
    'clear-blocked-by': { type: 'boolean' },
    assignee:        { type: 'string' },
    'clear-assignee': { type: 'boolean' },
    estimate:        { type: 'string' },
    'clear-estimate': { type: 'boolean' },
    'add-subtask':   { type: 'string', multiple: true },
    'check-subtask': { type: 'string' },  // N (1-based) as string
    'uncheck-subtask': { type: 'string' },
    'remove-subtask': { type: 'string' },  // N (1-based) as string
    'clear-subtasks': { type: 'boolean' },
    'edit-subtask':  { type: 'string' },  // N (1-based); pairs with --subtask-text
    'subtask-text':  { type: 'string' },
    'add-check':     { type: 'string', multiple: true },
    'allow-check-owner': { type: 'boolean' },
    'not-same':      { type: 'string' },  // PRO224: why an --add-check is not a repeat
    'allow-unanswered-pick': { type: 'string' },
    'check-check':   { type: 'string' },  // N (1-based) as string
    'uncheck-check': { type: 'string' },
    'verify-check':  { type: 'string' },   // N (1-based): record an agent verification (never ticks)
    'verify-note':   { type: 'string' },
    'verify-result': { type: 'string' },
    'verify-by':     { type: 'string' },
    'unverify-check': { type: 'string' },
    'check-project': { type: 'string', multiple: true },   // N=<path>: attach to the Nth existing check
    'check-video':   { type: 'string', multiple: true },
    'check-audio':   { type: 'string', multiple: true },
    'check-no-ref':  { type: 'string', multiple: true },
    'check-measured': { type: 'string', multiple: true },
    'check-no-video': { type: 'string', multiple: true },
    'check-no-project': { type: 'string', multiple: true },
    'check-image':   { type: 'string', multiple: true },
    'check-link':    { type: 'string', multiple: true },
    'remove-check':  { type: 'string' },
    'clear-checks':  { type: 'boolean' },
    'check-all-checks': { type: 'boolean' },
    'review-of':     { type: 'string' },
    'clear-review-of': { type: 'boolean' },
    'clear-result':  { type: 'boolean' },
    'clear-unverified':   { type: 'boolean' },
    'resolve-left': { type: 'string' },
    'resolve-unverified': { type: 'string' },  // N (1-based) into result.unverified
    'promote-subtask':    { type: 'string' },  // N (1-based): turn the subtask into its own task
    'promote-parent':     { type: 'string' },  // parent of that new task (same as --parent with --promote-subtask)
    force:           { type: 'boolean' },      // finish a ticket in review even with open subtasks
    section:         { type: 'string',  short: 's' },
    uncheck:         { type: 'boolean' }, // reopen a task that was marked done
    check:           { type: 'boolean' }, // mark task checked (triggers recurrence spawn)
    json:            { type: 'boolean', short: 'j' },
  });

  let id = positionals[0];
  if (!id) die('usage: ch tasks update <id> [--title "..."] [--due YYYY-MM-DD] [--blocked] [--add-label L] [--add-link URL] [--add-blocked-by T1] ...');

  if (values.priority && !isPriority(values.priority)) {
    die(`unknown priority "${values.priority}". Valid: ${PRIORITIES.join(', ')}`);
  }
  if (values.color && !isHexColor(values.color)) {
    die(`invalid color "${values.color}". Use #RRGGBB`);
  }
  assertDueDate(values.due, '--due');
  assertDueDate(values.start, '--start');
  assertJiraKey(values.jira, '--jira');
  if (values.issue && !isHttpsUrl(values.issue)) {
    die(`invalid --issue "${values.issue}". Must be an HTTPS URL`);
  }
  if (values.energy && !isEnergy(values.energy)) {
    die(`invalid --energy "${values.energy}". Valid: ${ENERGY_VALUES.join(', ')}`);
  }
  assertLane(values.lane);
  assertDueDate(values.snooze, '--snooze');
  assertRecurrenceFreq(values.recur, '--recur');

  const doc = load();
  const { task, section: taskSection } = resolveTask(doc, id, values.section);
  if (values['review-of'] !== undefined && !findTask(doc, values['review-of'])) {
    die(`--review-of task ${values['review-of']} not found. Try: ch tasks list`);
  }

  const wasChecked = task.checked;
  let changed = false;
  let parentPromoted = null;
  const promoting = values['promote-subtask'] !== undefined;
  if (!promoting && values['promote-parent'] !== undefined) die('--promote-parent requires --promote-subtask N');
  if (promoting && values['clear-parent']) die('--clear-parent changes this ticket\'s parent; it cannot be combined with --promote-subtask');
  if (promoting && values['promote-parent'] !== undefined && values.parent !== undefined && values.parent !== values['promote-parent']) {
    die('--parent and --promote-parent disagree: with --promote-subtask both name the NEW task\'s parent');
  }
  const promoteParent = promoting ? (values['promote-parent'] ?? values.parent) : undefined;
  // PRO32: the epic this ticket leaves when its parent changes.
  const epicBefore = (values['clear-parent'] || (values.parent !== undefined && !promoting)) ? epicOf(doc, task)?.task.id : null;

  if (values.title !== undefined) {
    task.title = values.title;
    changed = true;
  }
  const newDesc = values.description ?? values.note;
  if (newDesc !== undefined) {
    task.description = newDesc;
    delete task.note;
    changed = true;
  }
  const addDesc = values['add-description'] ?? (values.note !== undefined ? values.note : undefined);
  if (addDesc !== undefined) {
    const existing = taskDescription(task);
    task.description = existing ? existing + '\n' + addDesc : addDesc;
    delete task.note;
    changed = true;
  }
  if ((newDesc !== undefined || addDesc !== undefined || values['no-check-line'] !== undefined) && task.type !== 'epic' && values.type !== 'epic') {
    // The parent this update leaves the ticket under (--parent is applied further down; with --promote-subtask it names another task).
    const parentAfter = values['clear-parent'] ? null : (!promoting && values.parent) || task.parentId;
    const reason = enforceCheckLine(values, task.id, task.description, autoEpicAbove(doc, parentAfter));
    if (reason) {
      if (!Array.isArray(task.decisions)) task.decisions = [];
      task.decisions.push({ at: new Date().toISOString(), text: `No 'How to check it' line: ${reason}` });
      changed = true;
    }
  }
  if (values.priority !== undefined) {
    const prev = task.priority;
    task.priority = values.priority;
    if (prev !== values.priority) {
      appendHistory(task, { event: 'priority', from: prev, to: values.priority });
    }
    changed = true;
  }
  if (values.type !== undefined) {
    const typeIds = new Set(normalizeTicketTypes(doc.ticketTypes).map(t => t.id));
    if (!typeIds.has(values.type)) {
      die(`unknown type "${values.type}". Valid: ${[...typeIds].join(', ')}`);
    }
    task.type = values.type;
    changed = true;
  }
  if (values['clear-parent']) {
    delete task.parentId;
    changed = true;
  } else if (values.parent !== undefined && !promoting) { // with --promote-subtask, --parent names the new task's parent
    if (values.parent === id) die('parent cannot be the task itself');
    if (!findTask(doc, values.parent)) {
      die(`parent task ${values.parent} not found. Try: ch tasks list`);
    }
    task.parentId = values.parent;
    changed = true;
    // PRO138: a backlog ticket moved under an open epic is runnable work there (mirrors PRO108 in shared/review-filing.js).
    const newEpic = findTask(doc, values.parent);
    if (taskSection.id === 'backlog' && newEpic && epicIsOpenForWork(newEpic.task, newEpic.section.id)) {
      moveTicketToTodo(doc, task, taskSection);
      parentPromoted = newEpic.task.id;
    }
  }
  if (values.uncheck) {
    task.checked = false;
    changed = true;
  }
  if (values.check) {
    task.checked = true;
    changed = true;
  }
  if (values['clear-color']) {
    delete task.color;
    changed = true;
  } else if (values.color !== undefined) {
    task.color = values.color;
    changed = true;
  }

  if (values['clear-due']) {
    delete task.dueDate;
    changed = true;
  } else if (values.due !== undefined) {
    task.dueDate = values.due;
    changed = true;
  }

  if (values['clear-start']) {
    delete task.startDate;
    changed = true;
  } else if (values.start !== undefined) {
    task.startDate = values.start;
    changed = true;
  }

  if (values['clear-jira']) {
    delete task.jiraKey;
    changed = true;
  } else if (values.jira !== undefined) {
    task.jiraKey = values.jira.trim().toUpperCase();
    changed = true;
  }

  if (values['clear-issue']) {
    delete task.issueUrl;
    changed = true;
  } else if (values.issue !== undefined) {
    task.issueUrl = values.issue.trim();
    changed = true;
  }

  if (values['clear-project']) {
    delete task.project;
    changed = true;
  } else if (values.project !== undefined) {
    const projectId = values.project.trim();
    if (!projectId) {
      delete task.project;
      changed = true;
    } else {
      const result = migrateTaskToProjectInDoc(doc, id, projectId);
      changed = true;
      appendHistory(task, { event: 'project', to: projectId });
      if (result.migrated) {
        id = result.newId;
      }
    }
  }

  if (values['clear-energy']) {
    delete task.energy;
    changed = true;
  } else if (values.energy !== undefined) {
    task.energy = values.energy;
    changed = true;
  }

  if (values['clear-lane']) {
    delete task.lane;
    changed = true;
  } else if (values.lane !== undefined) {
    task.lane = values.lane.trim();
    changed = true;
  }
  // Auto queue (epics): where the epic starts among Auto epics. --priority stays the ticket priority.
  if (values['auto-priority'] !== undefined) {
    const p = values['auto-priority'].trim().toLowerCase();
    if (!['high', 'normal', 'low'].includes(p)) die(`invalid --auto-priority "${values['auto-priority']}". Valid: high, normal, low`);
    if (task.type !== 'epic') die(`${id} is not an epic: --auto-priority only applies to epics`);
    task.autoPriority = p;
    changed = true;
  }
  if (values['clear-auto-rank']) {
    delete task.autoRank;
    changed = true;
  } else if (values['auto-rank'] !== undefined) {
    const raw = values['auto-rank'].trim();
    const n = Number(raw);
    if (raw === '' || !Number.isFinite(n)) die(`invalid --auto-rank "${values['auto-rank']}". Use a number (lower starts first)`);
    if (task.type !== 'epic') die(`${id} is not an epic: --auto-rank only applies to epics`);
    task.autoRank = n;
    changed = true;
  }
  // Only when this update makes it an epic or strips its lane; older lane-less epics stay editable.
  if ((values.type !== undefined || values['clear-lane']) && task.type === 'epic' && !task.lane && !isClosedSection(taskSection.id)) die(EPIC_LANE_HELP);
  const becomesEpic = values.type !== undefined && task.type === 'epic';
  if (values['waiting-on']) {
    const waitError = bareWaitError(values['waiting-on'], task);
    if (waitError) die(waitError);
  }

  if (values['clear-model']) {
    delete task.model;
    changed = true;
  } else if (values.model !== undefined) {
    task.model = normalizeModel(values.model);
    changed = true;
  }

  if (values['clear-snooze']) {
    delete task.snoozeUntil;
    changed = true;
  } else if (values.snooze !== undefined) {
    task.snoozeUntil = values.snooze;
    changed = true;
  }

  if (values['clear-decisions']) {
    delete task.decisions;
    changed = true;
  } else if (values['remove-decision'] !== undefined) {
    const n = parseInt(values['remove-decision'], 10);
    if (!Array.isArray(task.decisions) || isNaN(n) || n < 1 || n > task.decisions.length) {
      die(`--remove-decision N must be between 1 and ${(task.decisions || []).length}`);
    }
    task.decisions.splice(n - 1, 1);
    if (task.decisions.length === 0) delete task.decisions;
    changed = true;
  } else if (values.decision !== undefined) {
    if (!Array.isArray(task.decisions)) task.decisions = [];
    task.decisions.push({ at: new Date().toISOString(), text: values.decision.trim() });
    changed = true;
  }

  if (values['clear-logged']) {
    delete task.loggedMinutes;
    changed = true;
  } else if (values['set-logged'] !== undefined) {
    task.loggedMinutes = parseLoggedMinutes(values['set-logged'], '--set-logged');
    changed = true;
  } else if (values['log-time'] !== undefined) {
    const addMins = parseLoggedMinutes(values['log-time'], '--log-time');
    task.loggedMinutes = (task.loggedMinutes || 0) + addMins;
    changed = true;
  }

  if (values['clear-recur']) {
    delete task.recurrence;
    changed = true;
  } else if (values.recur !== undefined) {
    const interval = values['recur-interval'] != null
      ? parseInt(values['recur-interval'], 10)
      : (task.recurrence?.interval || 1);
    if (values['recur-interval'] != null && (isNaN(interval) || interval < 1)) {
      die(`invalid --recur-interval "${values['recur-interval']}". Must be a positive integer`);
    }
    task.recurrence = { freq: values.recur, interval: interval > 0 ? interval : 1 };
    changed = true;
  } else if (values['recur-interval'] !== undefined) {
    if (!task.recurrence?.freq) {
      die('--recur-interval requires an existing --recur frequency');
    }
    const interval = parseInt(values['recur-interval'], 10);
    if (isNaN(interval) || interval < 1) {
      die(`invalid --recur-interval "${values['recur-interval']}". Must be a positive integer`);
    }
    task.recurrence.interval = interval;
    changed = true;
  }

  if (values['clear-notes']) {
    delete task.notes;
    changed = true;
  } else if (values['remove-note'] !== undefined) {
    const n = parseInt(values['remove-note'], 10);
    if (!Array.isArray(task.notes) || isNaN(n) || n < 1 || n > task.notes.length) {
      die(`--remove-note N must be between 1 and ${(task.notes || []).length}`);
    }
    task.notes.splice(n - 1, 1);
    if (task.notes.length === 0) delete task.notes;
    changed = true;
  } else if (values['add-note'] !== undefined) {
    if (!Array.isArray(task.notes)) task.notes = [];
    const note = { at: new Date().toISOString(), text: values['add-note'].trim() };
    const imgs = storeNoteImages(id, values['note-image']);
    if (imgs.length) note.images = imgs;
    task.notes.push(note);
    // PRO160: "merged into <ID>" on a ticket whose replacement shipped drops the checks it left on its epic.
    const epicRow = epicOf(doc, task);
    if (epicRow) pruneSupersededChecks(doc, epicRow.task);
    changed = true;
  } else if (values['edit-note'] === undefined && values['note-text'] === undefined && values['note-image']?.length) {
    die('--note-image requires --add-note "..." or --edit-note N');
  }

  if (values['edit-note'] !== undefined && values['clear-notes'] === undefined) {
    if (values['note-text'] === undefined) die('--edit-note N requires --note-text "new text"');
    const n = parseInt(values['edit-note'], 10);
    if (!Array.isArray(task.notes) || isNaN(n) || n < 1 || n > task.notes.length) {
      die(`--edit-note N must be between 1 and ${(task.notes || []).length}`);
    }
    if (values['add-note'] !== undefined || values['remove-note'] !== undefined) die('--edit-note cannot be combined with --add-note or --remove-note');
    const note = task.notes[n - 1];
    const text = values['note-text'].trim();
    const imgs = storeNoteImages(id, values['note-image']);
    if (imgs.length) note.images = [...new Set([...(note.images || []), ...imgs])];
    if (!text && !(note.images && note.images.length)) die('--note-text cannot be empty (the note has no images)');
    note.text = text;
    note.edited = new Date().toISOString();
    changed = true;
  } else if (values['note-text'] !== undefined) {
    die('--note-text requires --edit-note N');
  }

  if (values['clear-time-entries']) {
    delete task.timeEntries;
    changed = true;
  } else if (values['remove-time-entry'] !== undefined) {
    const n = parseInt(values['remove-time-entry'], 10);
    if (!Array.isArray(task.timeEntries) || isNaN(n) || n < 1 || n > task.timeEntries.length) {
      die(`--remove-time-entry N must be between 1 and ${(task.timeEntries || []).length}`);
    }
    const removed = task.timeEntries.splice(n - 1, 1)[0];
    if (task.timeEntries.length === 0) delete task.timeEntries;
    if (removed && typeof removed.minutes === 'number') {
      task.loggedMinutes = Math.max(0, (task.loggedMinutes || 0) - removed.minutes);
      if (task.loggedMinutes === 0) delete task.loggedMinutes;
    }
    changed = true;
  }

  if (values.unblocked) {
    if (task.blocked) appendHistory(task, { event: 'unblocked' });
    delete task.blocked;
    changed = true;
  } else if (values.blocked) {
    if (!task.blocked) appendHistory(task, { event: 'blocked', to: values['waiting-on'] || '' });
    task.blocked = true;
    changed = true;
  }

  if (values['clear-waiting-on']) {
    delete task.waitingOn;
    changed = true;
  } else if (values['waiting-on'] !== undefined) {
    task.waitingOn = values['waiting-on'];
    changed = true;
  }

  if (values['clear-labels']) {
    delete task.labels;
    changed = true;
  } else {
    if (values['add-label'] && values['add-label'].length) {
      if (!Array.isArray(task.labels)) task.labels = [];
      for (const lab of values['add-label']) {
        const trimmed = lab.trim();
        if (trimmed && !task.labels.includes(trimmed)) task.labels.push(trimmed);
      }
      changed = true;
    }
    if (values['remove-label'] && values['remove-label'].length) {
      if (Array.isArray(task.labels)) {
        const remove = new Set(values['remove-label'].map(l => l.trim()));
        task.labels = task.labels.filter(l => !remove.has(l));
        if (task.labels.length === 0) delete task.labels;
      }
      changed = true;
    }
  }

  // Turning a ticket into an epic needs a model label (existing or added now); older label-less epics stay editable.
  if (becomesEpic && !(task.labels || []).some(isModelLabel) && !isClosedSection(taskSection.id)) die(EPIC_MODEL_HELP);
  if (becomesEpic && !isClosedSection(taskSection.id)) task.labels = autoByDefault(task);

  if (values['clear-links']) {
    delete task.links;
    changed = true;
  } else {
    if (values['add-link'] && values['add-link'].length) {
      if (!Array.isArray(task.links)) task.links = [];
      const labels = values['link-label'] || [];
      values['add-link'].forEach((url, i) => {
        // A link already there is not added twice; re-adding it still labels checks below.
        const row = task.links.find(l => l.url === url);
        if (!row) task.links.push({ url, ...(labels[i] ? { label: labels[i] } : {}) });
        else if (labels[i]) row.label = labels[i];
      });
      changed = true;
    }
    if (values['remove-link'] !== undefined) {
      const n = parseInt(values['remove-link'], 10);
      if (!Array.isArray(task.links) || isNaN(n) || n < 1 || n > task.links.length) {
        die(`--remove-link N must be between 1 and ${(task.links || []).length}`);
      }
      task.links.splice(n - 1, 1);
      if (task.links.length === 0) delete task.links;
      changed = true;
    }
  }

  if (values['clear-blocked-by']) {
    delete task.blockedBy;
    changed = true;
  } else {
    if (values['add-blocked-by'] && values['add-blocked-by'].length) {
      if (!Array.isArray(task.blockedBy)) task.blockedBy = [];
      for (const depId of values['add-blocked-by']) {
        assertTaskId(depId, '--add-blocked-by', doc);
        if (depId === id) die('blocked-by cannot be the task itself');
        if (!findTask(doc, depId)) {
          die(`blocked-by task ${depId} not found. Try: ch tasks list`);
        }
        if (!task.blockedBy.includes(depId)) task.blockedBy.push(depId);
      }
      changed = true;
    }
    if (values['remove-blocked-by'] && values['remove-blocked-by'].length) {
      if (Array.isArray(task.blockedBy)) {
        const remove = new Set(values['remove-blocked-by']);
        task.blockedBy = task.blockedBy.filter(d => !remove.has(d));
        if (task.blockedBy.length === 0) delete task.blockedBy;
      }
      changed = true;
    }
  }

  if (values['clear-assignee']) {
    if (task.assignee) appendHistory(task, { event: 'assignee', from: task.assignee, to: '' });
    delete task.assignee;
    changed = true;
  } else if (values.assignee !== undefined) {
    const prev = task.assignee || '';
    task.assignee = values.assignee.trim();
    if (!task.assignee) delete task.assignee;
    appendHistory(task, { event: 'assignee', from: prev, to: task.assignee || '' });
    changed = true;
  }

  if (values['clear-estimate']) {
    if (task.estimateMinutes) {
      appendHistory(task, { event: 'estimate', from: formatEstimate(task.estimateMinutes), to: '' });
    }
    delete task.estimateMinutes;
    changed = true;
  } else if (values.estimate !== undefined) {
    const mins = parseEstimate(values.estimate);
    if (mins == null) {
      die(`invalid --estimate "${values.estimate}". Try 30m, 2h, 1h30m, 1d, or minutes as a number`);
    }
    const prev = task.estimateMinutes ? formatEstimate(task.estimateMinutes) : '';
    task.estimateMinutes = mins;
    appendHistory(task, { event: 'estimate', from: prev, to: formatEstimate(mins) });
    changed = true;
  }

  if (values['clear-subtasks']) {
    task.subtasks = [];
    changed = true;
  } else if (values['remove-subtask'] !== undefined) {
    const n = parseInt(values['remove-subtask'], 10);
    if (!Array.isArray(task.subtasks) || isNaN(n) || n < 1 || n > task.subtasks.length) {
      die(`--remove-subtask N must be between 1 and ${(task.subtasks || []).length}`);
    }
    task.subtasks.splice(n - 1, 1);
    changed = true;
  }
  if (values['add-subtask'] && values['add-subtask'].length) {
    if (!Array.isArray(task.subtasks)) task.subtasks = [];
    for (const text of values['add-subtask']) {
      task.subtasks.push({ text, checked: false });
    }
    changed = true;
  }
  if (values['check-subtask'] !== undefined) {
    const n = parseInt(values['check-subtask'], 10);
    if (isNaN(n) || n < 1 || n > (task.subtasks || []).length) {
      die(`--check-subtask N must be between 1 and ${(task.subtasks || []).length}`);
    }
    task.subtasks[n - 1].checked = true;
    changed = true;
  }
  if (values['uncheck-subtask'] !== undefined) {
    const n = parseInt(values['uncheck-subtask'], 10);
    if (isNaN(n) || n < 1 || n > (task.subtasks || []).length) {
      die(`--uncheck-subtask N must be between 1 and ${(task.subtasks || []).length}`);
    }
    task.subtasks[n - 1].checked = false;
    changed = true;
  }
  if (values['edit-subtask'] !== undefined) {
    if (values['subtask-text'] === undefined) {
      die('--edit-subtask N requires --subtask-text "new text"');
    }
    const n = parseInt(values['edit-subtask'], 10);
    if (isNaN(n) || n < 1 || n > (task.subtasks || []).length) {
      die(`--edit-subtask N must be between 1 and ${(task.subtasks || []).length}`);
    }
    task.subtasks[n - 1].text = values['subtask-text'];
    changed = true;
  } else if (values['subtask-text'] !== undefined) {
    die('--subtask-text requires --edit-subtask N');
  }

  if (values['clear-checks']) {
    task.checks = [];
    changed = true;
  } else if (values['remove-check'] !== undefined) {
    const n = parseInt(values['remove-check'], 10);
    if (!Array.isArray(task.checks) || isNaN(n) || n < 1 || n > task.checks.length) {
      die(`--remove-check N must be between 1 and ${(task.checks || []).length}`);
    }
    task.checks.splice(n - 1, 1);
    changed = true;
  }
  if (values['add-check'] && values['add-check'].length) {
    if (!Array.isArray(task.checks)) task.checks = [];
    const boardProblem = boardCheckProblem(values['add-check'], { tasks: ticketAndEpic(doc, task), extraLinks: values['add-link'] || [] })
      || boardAnsweredProblem(values['add-check'], task);
    if (boardProblem) die(boardProblem);
    assertChecksAreTals(values['add-check'].map(text => ({ text })), values['allow-check-owner']);
    assertChecksWorthReviewer(values['add-check'].map(text => ({ text })), values['allow-check-owner'], openChecksOfTicketAndEpic(doc, task));
    assertChecksNotRepeated(doc, task, values['add-check'].map(text => ({ text })), values['not-same']);
    for (const raw of values['add-check']) {
      const text = raw.replace(REASON_TAG_RE, '');
      task.checks.push({ text, checked: false, addedAt: new Date().toISOString() });
    }
    changed = true;
  }
  let ticked = false;
  for (const [flag, state] of [['check-check', true], ['uncheck-check', false]]) {
    if (values[flag] === undefined) continue;
    const n = parseInt(values[flag], 10);
    if (isNaN(n) || n < 1 || n > (task.checks || []).length) {
      die(`--${flag} N must be between 1 and ${(task.checks || []).length}`);
    }
    task.checks[n - 1].checked = state;
    if (state) ticked = true;
    changed = true;
  }
  if (applyAgentVerification(task, values)) changed = true;
  if (applyCheckEvidence(task, values)) changed = true;
  if (!values['allow-check-owner']) {
    // PRO224: judged once the evidence of the same call is on: new checks for clearness, new and re-clipped ones for joined clips.
    const added = (values['add-check'] || []).length ? task.checks.slice(-values['add-check'].length) : [];
    assertChecksClear(added, false);
    const clipped = parseCheckAudioFlags(values['check-audio'], (task.checks || []).length).map(a => task.checks[a.n - 1]);
    const joined = [...new Set([...added, ...clipped])].filter(c => c?.audio).map(c => ({ t: c.text, why: joinedClipProblem(c.text, { audio: (c.clips || [c]).map(x => x.audio), noRef: c.noRef }) })).find(x => x.why);
    if (joined) die(`"${joined.t}": ${joined.why} (--allow-check-owner overrides.)`);
  }
  if (values['check-all-checks']) {
    for (const c of task.checks || []) c.checked = true;
    ticked = true;
    changed = true;
  }
  if (values['clear-review-of']) {
    delete task.reviewOf;
    changed = true;
  } else if (values['review-of'] !== undefined) {
    if (values['review-of'] === id) die('--review-of cannot be the task itself');
    task.reviewOf = values['review-of'];
    changed = true;
  }
  if (values['clear-result']) {
    delete task.result;
    changed = true;
  }
  const unverified = [...(task.result?.unverified || [])];
  if (applyUnverifiedEdits(task, values)) {
    dropRolledCopies(doc, task.id, 'unverified', unverified.filter(l => !(task.result?.unverified || []).includes(l)));
    changed = true;
  }
  if (values['resolve-left'] !== undefined) {
    try { resolveLeft(doc, task, Number(values['resolve-left'])); } catch (e) { die(e.message); }
    changed = true;
  }
  let promoted = null;
  if (promoting) {
    const n = Number(values['promote-subtask']);
    try { promoted = promoteSubtask(doc, task, n, { parent: promoteParent }); } catch (e) { die(e.message.replace(/^subtask N/, '--promote-subtask N')); }
    changed = true;
  }

  if (!changed) {
    die('no update flags provided. See: ch tasks update --help');
  }

  const today = todayStr();
  task.updated = today;

  // A PR linked after the review never passed the open-PR gate: label its checks now.
  for (const url of values['add-link'] || []) {
    if ((task.links || []).some(l => l.url === url)) stampLinkedPr(doc, task, url, { today });
  }

  let spawned = null;
  if (values.check && !wasChecked && task.checked && task.recurrence?.freq) {
    spawned = maybeSpawnRecurrence(doc, task, today);
  }
  // Ticking the last check of a ticket in review finishes it.
  let movedToDone = false;
  if (values.check && !wasChecked && !isClosedSection(taskSection.id)) assertPickAnswered(task, taskSection.id, values['allow-unanswered-pick']);
  // PRO180: ticking is never refused, but an unanswered pick stays in review.
  const completes = reviewComplete(task, taskSection.id, { ticked });
  const unanswered = completes && !values['allow-unanswered-pick'] ? unansweredPickBlock(task) : '';
  if (unanswered) printErr(`update: left in review: ${unanswered}`);
  if (completes && !unanswered) {
    assertPickAnswered(task, taskSection.id, values['allow-unanswered-pick']);
    assertNoOpenSubtasks(task, values.force);
    const doneSection = sectionById(doc, 'done');
    if (!doneSection) die('section "done" not found in document. Try \'ch tasks lint --fix\'');
    taskSection.tasks = taskSection.tasks.filter(t => t.id !== task.id);
    task.checked = true;
    appendHistory(task, { event: 'moved', from: taskSection.id, to: 'done' });
    doneSection.tasks.push(task);
    movedToDone = true;
  }
  // PRO111: a run that verifies the last mechanical check of an epic in review closes it; taste, hardware and hearing checks stay Tal's tick.
  if (!movedToDone && values['verify-check'] !== undefined && task.type === 'epic' && taskSection.id === REVIEW_SECTION
      && (task.checks || []).length && !epicNeedsTal(task) && !hasUnsentNotes(task) && !(task.asks || []).some(a => a.state === 'open')) {
    const doneSection = sectionById(doc, 'done');
    if (doneSection) {
      settleMechanicalChecks(task);
      taskSection.tasks = taskSection.tasks.filter(t => t.id !== task.id);
      task.checked = true;
      appendHistory(task, { event: 'moved', from: taskSection.id, to: 'done' });
      doneSection.tasks.push(task);
      movedToDone = true;
    }
  }
  const heldByNotes = !movedToDone && ticked && taskSection.id === REVIEW_SECTION && allChecksTicked(task) && hasUnsentNotes(task)
    ? unsentNotes(task).length : 0;
  // PRO32: the last open child closing (finished here, or leaving the epic) closes the epic too.
  const epicToCheck = movedToDone ? epicOf(doc, task)?.task.id : null;
  const rolledEpics = [];
  const rolledUnpinned = [];
  for (const eid of new Set([epicBefore, epicToCheck].filter(Boolean))) {
    // PRO114: the epic a ticket was moved out of closes when it is an emptied "later" bucket.
    const r = rollUpEpics(doc, eid, eid === epicBefore ? { closeEmptyLater: true } : undefined);
    rolledEpics.push(...r.epics);
    rolledUnpinned.push(...r.unpinned);
  }
  const unpinned = [...new Set([...(movedToDone ? autoUnpin(doc, task) : []), ...rolledUnpinned])];
  const pinned = autoPinLaneEpic(doc, task, movedToDone ? 'done' : taskSection.id);
  save(doc);

  if (values.json) {
    const out = spawned ? { ...task, spawned: spawned.id } : { ...task };
    if (movedToDone) out.movedToDone = true;
    if (promoted) out.promoted = promoted.id;
    if (rolledEpics.length) out.epicMoved = rolledEpics;
    if (unpinned.length) out.unpinned = unpinned;
    if (pinned) out.pinned = true;
    if (heldByNotes) out.unsentNotes = heldByNotes;
    jsonOut(out);
    return;
  }
  if (heldByNotes) print(`${heldByNotes} review note(s) unsent: ch tasks notes --ticket ${id}`);
  if (parentPromoted) print(`moved ${id} backlog -> todo: its new epic ${parentPromoted} is open`);
  ok(`updated ${id}${spawned ? ` (spawned ${spawned.id})` : ''}${movedToDone ? ' (all checks ticked: moved to done)' : ''}${promoted ? ` (created ${promoted.id} from subtask ${values['promote-subtask']})` : ''}${epicNote(rolledEpics)}${unpinNote(unpinned)}${pinned ? ' (pinned to the plan)' : ''}`);
}

/** ch tasks notes — list, add and dismiss review notes. */
function cmdNotes(argv) {
  const sub = argv[0];
  if (sub === 'add' && isFreeAdd(argv.slice(1))) { cmdFreeNoteAdd(argv.slice(1)); return; }
  if ((sub === 'dismiss' || sub === 'edit') && isFreeHandleArg(argv.slice(1))) { cmdFreeNoteChange(sub, argv.slice(1)); return; }
  if (sub === 'add' || sub === 'dismiss' || sub === 'edit') {
    const { values, positionals } = parse(argv.slice(1), {
      kind:    { type: 'string' },
      check:   { type: 'string' },
      area:    { type: 'string' },
      image:   { type: 'string', multiple: true },
      section: { type: 'string', short: 's' },
      json:    { type: 'boolean', short: 'j' },
    });
    const doc = load();
    if (sub === 'add') {
      const [id, text] = positionals;
      if (!id || (!text && !values.image?.length)) die('usage: ch tasks notes add <id> "<text>" [--kind fix|idea|design] [--check N] [--area <lane>] [--image <file>]...');
      if (values.area && !isLaneSlug(values.area.trim())) die(`invalid --area "${values.area}". Use lowercase letters, digits and hyphens`);
      const { task } = resolveTask(doc, id, values.section);
      let check;
      if (values.check !== undefined) {
        const n = parseInt(values.check, 10);
        if (isNaN(n) || n < 1 || n > (task.checks || []).length) {
          die(`--check N must be between 1 and ${(task.checks || []).length}`);
        }
        check = task.checks[n - 1].text;
      }
      let note;
      const images = storeNoteImages(task.id, values.image);
      try { note = addReviewNote(task, { text, kind: values.kind || 'fix', check, area: values.area?.trim(), images }); } catch (e) { die(e.message); }
      task.updated = todayStr();
      save(doc);
      if (values.json) { jsonOut({ id, ...note }); return; }
      ok(`added ${id}#${note.n}`);
      return;
    }
    const handle = parseNoteHandle(positionals[0]);
    if (sub === 'edit') {
      if (!handle || (positionals[1] === undefined && !values.kind)) die('usage: ch tasks notes edit <id>#<n> ["<text>"] [--kind fix|idea|design]');
      const { task } = resolveTask(doc, handle.id, values.section);
      let note;
      try { note = editReviewNote(task, handle.n, { text: positionals[1], kind: values.kind }); } catch (e) { die(e.message); }
      task.updated = todayStr();
      save(doc);
      if (values.json) { jsonOut({ id: handle.id, ...note }); return; }
      ok(`edited ${handle.id}#${handle.n}`);
      return;
    }
    const askHandle = handle ? null : parseAskHandle(positionals[0]);
    if (askHandle) {
      const { task } = resolveTask(doc, askHandle.id, values.section);
      try { dismissAnswer(task, askHandle.askN); } catch (e) { die(e.message); }
      task.updated = todayStr();
      save(doc);
      if (values.json) { jsonOut({ id: askHandle.id, ask: askHandle.askN, filedAs: 'dismissed' }); return; }
      ok(`dismissed ${askHandle.id}#ask${askHandle.askN}`);
      return;
    }
    if (!handle) die('usage: ch tasks notes dismiss <id>#<n> | <id>#ask<n>');
    const { task } = resolveTask(doc, handle.id, values.section);
    try { setNoteState(task, handle.n, 'dismissed'); } catch (e) { die(e.message); }
    task.updated = todayStr();
    save(doc);
    if (values.json) { jsonOut({ id: handle.id, n: handle.n, state: 'dismissed' }); return; }
    ok(`dismissed ${handle.id}#${handle.n}`);
    return;
  }

  if (sub === 'prep') { cmdNotesPrep(argv.slice(1)); return; }
  if (sub === 'report') { cmdNotesReport(argv.slice(1)); return; }
  if (sub === 'fill') { cmdNotesFill(argv.slice(1)); return; }
  if (sub === 'unfilled') { cmdNotesUnfilled(argv.slice(1)); return; }

  if (sub === 'route' || sub === 'send') {
    const { values } = parse(argv.slice(1), {
      ticket: { type: 'string' },
      json:   { type: 'boolean', short: 'j' },
    });
    const doc = load();
    if (values.ticket && values.ticket !== 'free') resolveTask(doc, values.ticket);
    const plan = planFiling(doc, { ticket: values.ticket });
    if (sub === 'route') {
      if (values.json) { jsonOut(plan); return; }
      if (!plan.groups.length && !plan.unrouted.length) { print('No new review notes.'); return; }
      for (const g of plan.groups) {
        const e = g.epic;
        const where = e.isNew ? `new epic "${e.title}" (${e.section})` : `${e.id} ${e.title} (${e.section})`;
        print(`${g.area ? laneDisplayName(g.area) : 'No area'} -> ${where}`);
        for (const it of g.items) print(`  ${it.handle} [${it.askN ? 'answer' : it.noteKind}] ${it.title}`);
      }
      if (plan.unrouted.length) {
        print('Needs an area:');
        for (const u of plan.unrouted) print(`  ${u.handle}`);
      }
      return;
    }
    // PRO185: the duplicate hints become fixed lines of each ticket's skeleton.
    const hints = Object.fromEntries(prepNotes(doc, { ticket: values.ticket }).items.map(i => [i.handle, { dupes: i.dupes }]));
    const res = applyFiling(doc, plan, { newId: (project) => nextId(doc, project), hints });
    const pinned = []; // new follow-up epics are no longer pinned : pins mean this week's focus (PRO61)
    const unpinned = res.movedToDone.flatMap(id => autoUnpin(doc, findTask(doc, id).task));
    if (res.created.length || res.movedToDone.length) save(doc);
    if (values.json) { jsonOut({ ...res, pinned, unpinned, unrouted: plan.unrouted }); return; }
    if (!res.filed.length) print('Nothing filed.');
    for (const f of res.filed) {
      print(`filed ${f.handle} -> ${f.id} (in ${findTask(doc, f.id).task.parentId})`);
    }
    for (const id of res.movedToDone) print(`moved ${id} to done`);
    if (plan.unrouted.length) print(`Needs an area: ${plan.unrouted.map(u => u.handle).join(', ')}`);
    return;
  }

  const { values } = parse(argv, {
    ticket: { type: 'string' },
    json:   { type: 'boolean', short: 'j' },
  });
  const doc = read();
  const pending = pendingReviewNotes(doc).filter(t => !values.ticket || t.id === values.ticket);
  // PRO104: answered asks on closed tickets join the list, one entry per ticket (notes first).
  for (const a of pendingAnswers(doc, { ticket: values.ticket })) {
    let t = pending.find(x => x.id === a.task.id);
    if (!t) {
      t = { id: a.task.id, title: a.task.title, type: a.task.type, lane: a.task.lane, section: a.section, notes: [] };
      pending.push(t);
    }
    (t.answers ||= []).push({ handle: a.handle, n: a.ask.n, question: a.ask.text, answer: a.ask.answer });
  }
  if (values.json) { jsonOut(pending); return; }
  if (!pending.length) { print('No new review notes.'); return; }
  const clip = (str, n) => (str.length > n ? `${str.slice(0, n - 1)}…` : str);
  for (const t of pending) {
    print(t.type === 'free' ? freeEntryLine(t) : `${t.id} ${t.type || 'task'}${t.lane ? ` lane:${t.lane}` : ''} ${clip(t.title || '', 60)}`);
    for (const a of t.answers || []) print(`  ${a.handle} [answer] ${clip(a.question, 60)}: ${a.answer}`);
    for (const x of t.notes) {
      print(`  ${noteLine(t.id, x)}`);
      for (const img of x.images || []) {
        let shown = img;
        try { shown = attachmentAbsPath(dataRoot(), img); } catch { /* keep the stored value */ }
        print(`    image: ${shown}`);
      }
    }
  }
}

function cmdSetPriority(argv) {
  const { values, positionals } = parse(argv, {
    section: { type: 'string',  short: 's' },
    json:    { type: 'boolean', short: 'j' },
  });

  const [id, priority] = positionals;
  if (!id || !priority) die('usage: ch tasks set-priority <id> <low|medium|high>');

  if (!isPriority(priority)) {
    die(`unknown priority "${priority}". Valid: ${PRIORITIES.join(', ')}`);
  }

  const doc = load();
  const { task } = resolveTask(doc, id, values.section);

  const prev = task.priority;
  task.priority = priority;
  task.updated = todayStr();
  if (prev !== priority) {
    appendHistory(task, { event: 'priority', from: prev, to: priority });
  }
  save(doc);

  if (values.json) {
    jsonOut({ id, priority, prev });
    return;
  }
  ok(`${id} priority ${prev} -> ${priority}`);
}

/** --verify-check N --verify-note "..." [--verify-result pass|fail] [--verify-by name] / --unverify-check N. Never touches `checked`. */
function applyAgentVerification(task, values) {
  const n_ = (flag) => {
    const n = parseInt(values[flag], 10);
    if (isNaN(n) || n < 1 || n > (task.checks || []).length) die(`--${flag} N must be between 1 and ${(task.checks || []).length}`);
    return n;
  };
  let changed = false;
  if (values['verify-check'] === undefined) {
    for (const f of ['verify-note', 'verify-result', 'verify-by']) if (values[f] !== undefined) die(`--${f} needs --verify-check N`);
  } else {
    const n = n_('verify-check');
    const note = (values['verify-note'] || '').trim();
    if (note.length < 10) die('--verify-check needs --verify-note "<how it was run>" (at least 10 characters)');
    const result = values['verify-result'] ?? 'pass';
    if (result !== 'pass' && result !== 'fail') die('--verify-result must be pass or fail');
    const by = (values['verify-by'] ?? 'agent').trim();
    if (!by) die('--verify-by must not be empty');
    task.checks[n - 1].agentVerified = { at: new Date().toISOString(), by, result, note };
    changed = true;
  }
  if (values['unverify-check'] !== undefined) {
    const n = n_('unverify-check');
    delete task.checks[n - 1].agentVerified;
    changed = true;
  }
  return changed;
}

/** ch tasks checks [--json]: unticked, not handed-off, agent-unverified checks on open epics and in-progress/review tickets. */
function cmdChecks(argv) {
  const { values } = parse(argv, { json: { type: 'boolean', short: 'j' }, lint: { type: 'boolean' }, turnkey: { type: 'boolean' } });
  const doc = read();
  if (values.lint || values.turnkey) { // AGE214 / AGE215: sweeps over every open check; exit 1 when any offends
    // FRO2829: --turnkey runs every filing rule `ch tasks review` applies (shared/open-check-sweep.js), not only the turnkey ones.
    const lines = [...(values.lint ? boardSweepProblems(doc) : []), ...(values.turnkey ? [...openCheckFilingLines(doc, { alwaysOnPorts: readAlwaysOnPorts(dataRoot()) }), ...missingHeldBuildLines(doc, fs.existsSync)] : [])];
    if (values.json) jsonOut({ problems: lines });
    else print(lines.length ? lines.join('\n') : 'Every open check passes.');
    if (lines.length) process.exitCode = 1;
    return;
  }
  const rows = [];
  for (const section of doc.sections || []) {
    if (section.id === 'done' || section.id === 'archive') continue;
    for (const t of section.tasks || []) {
      if (t.type !== 'epic' && section.id !== 'in-progress' && section.id !== REVIEW_SECTION) continue;
      const checks = [];
      (t.checks || []).forEach((c, i) => {
        if (c && !c.checked && !c.handedTo && !c.agentVerified) checks.push({ n: i + 1, text: c.text });
      });
      if (checks.length) rows.push({ id: t.id, title: t.title, section: section.id, checks });
    }
  }
  if (values.json) { jsonOut(rows); return; }
  if (!rows.length) { print('No unverified checks.'); return; }
  for (const r of rows) {
    print(`${r.id} ${r.title} [${r.section}]`);
    for (const c of r.checks) print(`  ${r.id}#${c.n} ${c.text}`);
  }
}

function cmdNextId(argv) {
  const { values } = parse(argv, {
    project: { type: 'string' },
    json: { type: 'boolean', short: 'j' },
  });

  const doc = read();
  const id = nextId(doc, values.project?.trim() || null);

  if (values.json) {
    jsonOut({ nextId: id });
    return;
  }
  print(id);
}

function cmdDump(argv) {
  const { values } = parse(argv, {
    active: { type: 'boolean', short: 'a' },
    json:   { type: 'boolean', short: 'j' },
  });

  const doc = read();
  const tasks = flatTasks(doc, { active: values.active || false });

  // Compact dump: id, title, section, priority, checked, description, due, blocked, labels, links, deps
  const out = tasks.map(t => ({
    id: t.id,
    section: t.section,
    title: t.title,
    description: taskDescription(t),
    priority: t.priority,
    checked: t.checked,
    dueDate: t.dueDate || null,
    startDate: t.startDate || null,
    jiraKey: t.jiraKey || null,
    issueUrl: t.issueUrl || null,
    project: t.project || null,
    energy: t.energy || null,
    model: t.model || null,
    snoozeUntil: t.snoozeUntil || null,
    blocked: !!t.blocked,
    waitingOn: t.waitingOn || null,
    labels: Array.isArray(t.labels) ? t.labels : [],
    links: Array.isArray(t.links) ? t.links : [],
    blockedBy: Array.isArray(t.blockedBy) ? t.blockedBy : [],
    assignee: t.assignee || null,
    estimateMinutes: t.estimateMinutes ?? null,
    estimate: t.estimateMinutes ? formatEstimate(t.estimateMinutes) : null,
    loggedMinutes: t.loggedMinutes ?? null,
    logged: t.loggedMinutes ? formatEstimate(t.loggedMinutes) : null,
    timeEntries: Array.isArray(t.timeEntries) ? t.timeEntries.length : 0,
    decisions: Array.isArray(t.decisions) ? t.decisions.length : 0,
    recurrence: t.recurrence || null,
    notes: Array.isArray(t.notes) ? t.notes.length : 0,
    subtasks: (t.subtasks || []).length,
    subtasksDone: (t.subtasks || []).filter(s => s.checked).length,
    reviewNotesNew: unsentNotes(t).length,
  }));

  // dump always outputs JSON (compact)
  jsonOut(out);
}

async function cmdExport(argv) {
  const { values } = parse(argv, {
    md:   { type: 'boolean' },
    json: { type: 'boolean', short: 'j' },
  });

  const doc = read();

  // Import toMarkdown from dashboard (ESM — dynamic import to keep errors clean)
  let toMarkdown;
  try {
    const mod = await import('../../dashboard/js/tasks-parser.js');
    toMarkdown = mod.toMarkdown;
  } catch (e) {
    die(`failed to load dashboard/js/tasks-parser.js: ${e.message}`, 2);
  }

  const { sections, tasks } = docToDashboardShape(doc);
  const md = toMarkdown(sections, tasks);

  if (values.json) {
    jsonOut({ markdown: md });
    return;
  }
  print(md.trimEnd());
}

function cmdLint(argv) {
  const { values } = parse(argv, {
    fix:  { type: 'boolean' },
    json: { type: 'boolean', short: 'j' },
  });

  // Read without load() — lint must work even when validation would throw. --fix saves, so it takes the lock first.
  let doc;
  try {
    if (values.fix) lockForSave();
    doc = normalizeTasksDoc(readTasksDoc(dataRoot()));
  } catch (e) {
    if (values.json) {
      jsonOut({ valid: false, errors: [e.message], duplicateIds: [] });
    } else {
      printErr(`lint: cannot read tasks.json: ${e.message}`);
    }
    process.exit(2);
  }

  let sectionsAdded = [];
  if (values.fix) {
    const ensured = ensureSections(doc);
    sectionsAdded = ensured.added || [];
    doc.meta = normalizeMeta(doc.meta);
  }

  const result = validateTasksDoc(doc);
  for (const w of layoutWarnings(dataRoot())) printErr(`lint: warning: ${w}`);
  // PRO241: lines on closed tickets that wait on Tal with no question (the Home Alerts card lists the same).
  const waits = waitingLines(doc, { commands: syncCommands(dataRoot()) });
  for (const w of waits) printErr(`lint: warning: ${w.id} is closed but a line waits on Tal with no question: "${w.line}" (ask it on an open ticket, naming ${w.id} in --details; if settled: ch tasks update ${w.id} --resolve-${w.field} ${w.n})`);
  const noLane = openEpicsWithoutLane(doc);
  for (const t of noLane) printErr(`lint: warning: epic ${t.id} has no lane (ch tasks update ${t.id} --lane <slug>)`);
  for (const t of openEpicsWithoutModel(doc)) printErr(`lint: warning: epic ${t.id} has no model label (ch tasks update ${t.id} --add-label model:opus|sonnet)`);

  // AGE347: an open epic with neither label is picked up by no automatic run.
  for (const sec of doc.sections.filter(x => ['inbox', 'todo', 'in-progress', 'backlog'].includes(x.id))) {
    for (const t of sec.tasks || []) {
      if (t.type === 'epic' && wantsAutoChoice(t)) printErr(`lint: warning: epic ${t.id} has neither auto nor no-auto (ch tasks update ${t.id} --add-label auto|no-auto)`);
    }
  }

  // An open ticket with no How to check it line keeps its epic from auto-running.
  for (const sec of doc.sections.filter(x => ['todo', 'in-progress', 'backlog'].includes(x.id))) {
    for (const t of sec.tasks || []) {
      if (t.type === 'epic' || !t.parentId) continue;
      const parent = findTask(doc, t.parentId)?.task;
      if (!parent || parent.type !== 'epic' || parent.checked) continue;
      if (howToCheckText(t) !== null) continue;
      // Readiness skips backlog tickets, so a parked one only needs the line before it is promoted.
      const why = sec.id === 'backlog' ? `add it before moving it to todo, or ${parent.id} stops auto-running` : `its epic ${parent.id} cannot auto-run`;
      printErr(`lint: warning: ${t.id} has no How to check it (${why})`);
    }
  }

  // PRO72: an open epic whose only open tickets are in backlog can never start.
  const parked = parkedEpics(doc);
  for (const r of parked) printErr(`lint: warning: epic ${r.id} is in ${r.section} but its only open tickets are in backlog (${r.parked.join(', ')}); move them to todo or to a "(later)" epic`);

  // PRO114: a "later" epic with nothing open under it is clutter.
  for (const r of emptyLaterEpics(doc)) printErr(`lint: warning: epic ${r.id} is an empty later bucket (nothing open under it); close it: ch tasks done ${r.id}`);

  // PRO133: tickets and epics that wait on each other in a loop can never run.
  const loops = dependencyLoops(doc);
  for (const l of loops) printErr(`lint: warning: Not ready: loop ${l.path.join(' -> ')}`);

  // Reviews are Tal's: a ticket that went review -> done within minutes was probably closed by a session.
  for (const t of doc.sections.filter(s => s.id === 'done').flatMap(s => s.tasks)) {
    if (reviewClosedTooFast(t)) printErr(`lint: warning: ${t.id} went review -> done within ${REVIEW_DONE_FAST_MS / 60000} minutes; Tal may not have reviewed it`);
  }

  if (result.valid) {
    // Persist note→description, missing sections, meta when --fix is set
    if (values.fix) {
      save(doc);
      if (values.json) {
        jsonOut({
          valid: true,
          errors: [],
          duplicateIds: [],
          migrated: true,
          sectionsAdded,
        });
        return;
      }
      const extra = sectionsAdded.length
        ? ` (added sections: ${sectionsAdded.join(', ')})`
        : '';
      ok(`lint: valid (normalized legacy fields)${extra}`);
      return;
    }
    if (values.json) {
      jsonOut({ valid: true, errors: [], duplicateIds: [], epicsWithoutLane: noLane.map(t => t.id), epicsWithoutModel: openEpicsWithoutModel(doc).map(t => t.id), parkedEpics: parked.map(r => r.id), dependencyLoops: loops });
      return;
    }
    ok('lint: valid (no errors)');
    return;
  }

  // Report errors
  const nonDupErrors = result.errors.filter(e => !e.startsWith('duplicate task id'));
  const dupIds = result.duplicateIds;

  if (!values.json) {
    if (nonDupErrors.length > 0) {
      printErr(`lint errors (${nonDupErrors.length}):`);
      nonDupErrors.forEach(e => printErr(`  - ${e}`));
    }
    if (dupIds.length > 0) {
      printErr(`\nduplicate task ids (${dupIds.length}): ${dupIds.join(', ')}`);
    }
  }

  // Handle --fix for duplicates: keep the most "complete" copy, remove stragglers.
  // Section preference order (highest to lowest): done > in-progress > todo > backlog > archive > inbox.
  // Tiebreak: prefer copies with a valid title string.
  if (values.fix && dupIds.length > 0) {
    let fixedCount = 0;
    for (const dupId of dupIds) {
      const matches = findAll(doc, dupId);
      const sectionPriority = ['done', 'in-progress', 'todo', 'backlog', 'inbox', 'archive'];
      // Score each match: lower score = higher priority to keep
      const scored = matches.map(m => {
        const sIdx = sectionPriority.indexOf(m.section.id);
        const sectionRank = sIdx === -1 ? sectionPriority.length : sIdx;
        // 0 = has valid title (good), 1 = no title (bad)
        const missingTitle = typeof m.task.title === 'string' ? 0 : 1;
        return { m, sectionRank, missingTitle };
      });
      // Primary: prefer copies with a valid title. Secondary: prefer section (done > in-progress > todo...).
      scored.sort((a, b) => a.missingTitle - b.missingTitle || a.sectionRank - b.sectionRank);
      const keep = scored[0].m;
      void keep;

      // Remove all others
      for (const { m } of scored.slice(1)) {
        m.section.tasks = m.section.tasks.filter(t => t.id !== dupId);
        fixedCount++;
      }
    }

    ensureSections(doc);
    doc.meta = normalizeMeta(doc.meta);

    // Re-validate after fix
    const recheck = validateTasksDoc(doc);
    if (!recheck.valid && recheck.duplicateIds.length === 0) {
      // Still invalid for other reasons
      if (values.json) {
        jsonOut({ valid: false, errors: recheck.errors, duplicateIds: [], fixed: fixedCount });
      } else {
        printErr(`\nremaining errors after fix (${recheck.errors.length}):`);
        recheck.errors.forEach(e => printErr(`  - ${e}`));
      }
      process.exit(2);
    }

    if (recheck.valid) {
      save(doc);
      if (values.json) {
        jsonOut({ valid: true, errors: [], duplicateIds: [], fixed: fixedCount, sectionsAdded });
      } else {
        ok(`fixed: removed ${fixedCount} duplicate task(s). Document is now valid.`);
      }
      return;
    }

    // Still dupes or other errors
    if (values.json) {
      jsonOut({ valid: false, errors: recheck.errors, duplicateIds: recheck.duplicateIds, fixed: fixedCount });
    } else {
      printErr('\nfix incomplete — remaining errors:');
      recheck.errors.forEach(e => printErr(`  - ${e}`));
    }
    process.exit(2);
  }

  if (values.json) {
    jsonOut({ valid: false, errors: result.errors, duplicateIds: dupIds });
  } else if (dupIds.length > 0 && !values.fix) {
    printErr('\nHint: run with --fix to auto-remove duplicate task copies (keeps copy in "done")');
  }

  process.exit(2);
}

/** Capture: shorthand add into inbox. */
function cmdCapture(argv) {
  const { values, positionals } = parse(argv, {
    priority: { type: 'string', short: 'p', default: 'medium' },
    project:  { type: 'string' },
    'no-project': { type: 'boolean' },
    json:     { type: 'boolean', short: 'j' },
  });
  const title = positionals[0];
  if (!title) die('usage: ch tasks capture "<title>" (--project slug | --no-project)');

  // Reuse add with --section inbox
  const rest = [title, '--section', 'inbox'];
  if (values.priority) rest.push('--priority', values.priority);
  if (values.project) rest.push('--project', values.project);
  if (values['no-project']) rest.push('--no-project');
  if (values.json) rest.push('--json');
  return cmdAdd(rest, { skipCheckLine: true });
}

const EPIC_MODEL_HELP = 'an epic needs a model label naming who orchestrates it: --label model:opus (judgment, many tickets sharing files) or model:sonnet (a few independent tickets); also model:haiku or model:local';

/** True for a `model:<opus|sonnet|haiku|local>` label. */
function isModelLabel(label) {
  return /^model:\s*(opus|sonnet|haiku|local)\s*$/i.test(String(label));
}

const EPIC_LANE_HELP = 'an epic needs a lane so it shows up in Home > Lanes. Add --lane <slug> (e.g. canvas, website); existing lanes: ch tasks list --json';

/** Sections whose epics no longer need a lane. */
const isClosedSection = (id) => ['done', REVIEW_SECTION, 'archive'].includes(id);

/** Reject a --lane value that is not a lowercase slug. */
function assertLane(value) {
  if (value !== undefined && !isLaneSlug(String(value).trim())) {
    die(`invalid --lane "${value}". Use lowercase letters, digits and hyphens`);
  }
}

/** The "Ready state" block of `runplan`: every open epic as Ready / Ready \u00b7 Auto / Not ready: reason. */
function printReadyState(readiness) {
  if (!readiness?.length) return;
  print('Ready state (an epic runs by itself only when it is Ready and Auto is on):');
  for (const e of readiness) print(`  ${e.id}  ${e.title}  -  ${readinessLabel(e)}`);
}

/** Run plan: which in-progress, Ready or pinned epics can be launched now, as parallel lanes. */
function cmdRunPlan(argv) {
  const { values } = parse(argv, { json: { type: 'boolean', short: 'j' } });
  const plan = computeRunPlan(read());
  if (values.json) return jsonOut(plan);

  print(totalsLine(plan.totals).text);
  printReadyState(plan.readiness);
  if (plan.lanes.length === 0) {
    print('No epic is in progress or Ready, and none is pinned.');
  }
  const line = (c, prev) => {
    const mark = c.inProgress && (c.state === 'ready' || c.state === 'partial')
      ? '[running]'
      : { ready: '[ready]  ', partial: '[partial]', later: '[later]  ', notready: '[not rdy]', pick: '[you]    ' }[c.state] || c.state;
    const rest = c.isRest ? ' (rest)' : '';
    const alongside = prev && prev.step === c.step ? '\u2016' : ' '; // ‖ = runs alongside the card above
    return ` ${alongside}${mark} ${c.id}  ${c.title}${rest}${c.why ? `  - ${c.why}` : ''}`;
  };
  for (const lane of plan.lanes) {
    print(`Lane: ${lane.name}${lane.needsBuild ? ' (app build)' : ''}`);
    lane.now.forEach((c, i) => {
      print(line(c, lane.now[i - 1]));
      if (c.command) print(`      ${c.isPrompt ? 'prompt: ' : ''}${c.command}${c.model ? `  (model: ${c.model})` : ''}`);
    });
    if (lane.later.length) {
      const { picks, epics } = lane.waitsOn || { picks: [], epics: [] };
      const pickWords = `your ${picks.length > 1 ? 'picks' : 'pick'} ${picks.join(', ')}`;
      const words = epics.length && picks.length ? `${epics.join(', ')} and ${pickWords}`
        : epics.length ? epics.join(', ') : picks.length ? pickWords : 'later';
      print(`  -- ${words === 'later' ? 'later' : `after ${words}`} --`);
      lane.later.forEach((c, i) => print(line(c, lane.later[i - 1])));
    }
    if ((lane.laterEpics || []).length) {
      print(`  -- Later (${lane.laterEpics.length}): cannot start yet --`);
      for (const c of lane.laterEpics) print(`  ${c.state === 'backlog' ? '[backlog] ' : '[not rdy]'} ${c.id}  ${c.title}  - ${c.why}`);
    }
  }
  if (plan.review && plan.review.length) {
    print(`Ready for review (${plan.review.length}), oldest first:`);
    for (const r of plan.review) {
      const since = (r.enteredAt || '').slice(0, 10) || 'n/a';
      const fu = r.followUps.length ? ` · follow-ups ${r.followUps.map(f => `${f.id} (${f.section})`).join(', ')}` : '';
      print(`  ${r.id}  ${r.title} · checks ${r.checks.done}/${r.checks.total} · since ${since}${fu}`);
    }
  }
  if (plan.openChecks && plan.openChecks.length) {
    print(`Checks on epics still in progress (${plan.openChecks.length} tickets):`);
    for (const r of plan.openChecks) print(`  ${r.id}  ${r.title} · checks ${r.checks.done}/${r.checks.total}`);
  }
  if (plan.doneEpics.length) print(`Done epics, still pinned: ${plan.doneEpics.join(', ')} (unpin with ch tasks plan --unpin <id>)`);
  print('Epics in one lane run in order; lanes run side by side; cards in a lane run top to bottom; a \u2016 line runs alongside the card above it');
  print(`At most ${plan.machineCap} app builds at once (${plan.appStartCount} could start now)`);
}

/**
 * Open tickets nobody has touched for --days (default 30): last touch is the newest of
 * created, updated and any history / note / decision time. Oldest first.
 */
function cmdStale(argv) {
  const { values } = parse(argv, {
    days: { type: 'string', default: '30' },
    json: { type: 'boolean', short: 'j' },
  });
  const days = Number(values.days);
  if (!Number.isInteger(days) || days < 0) die(`invalid --days "${values.days}". Must be a whole number`);

  const doc = read();
  const now = Date.now();
  const DAY = 86400000;
  const rows = [];
  for (const section of doc.sections || []) {
    if (['done', REVIEW_SECTION, 'archive'].includes(section.id)) continue;
    for (const task of section.tasks || []) {
      const stamps = [task.created, task.updated,
        ...(task.history || []).map(h => h.at),
        ...(task.notes || []).map(n => n.at),
        ...(task.decisions || []).map(d => d.at)]
        .map(t => (t ? Date.parse(t) : NaN)).filter(Number.isFinite);
      if (!stamps.length) continue;
      const last = Math.max(...stamps);
      const age = Math.floor((now - last) / DAY);
      if (age < days) continue;
      rows.push({
        id: task.id,
        section: section.id,
        ageDays: age,
        lastTouched: new Date(last).toISOString().slice(0, 10),
        epic: epicOf(doc, task)?.task.id || null,
        title: task.title,
      });
    }
  }
  rows.sort((a, b) => b.ageDays - a.ageDays);

  if (values.json) { jsonOut({ days, count: rows.length, tasks: rows }); return; }
  if (!rows.length) { ok(`no open tickets untouched for ${days}+ days`); return; }
  print(`${rows.length} open ticket(s) untouched for ${days}+ days, oldest first:`);
  for (const r of rows) {
    const title = r.title.length > 70 ? `${r.title.slice(0, 69)}\u2026` : r.title;
    print(`  ${r.id} [${r.section}] ${r.ageDays}d${r.epic ? ` epic ${r.epic}` : ''}  ${title}`);
  }
}

/** Today plan: show / pin / unpin / carry unfinished pins. */
function cmdPlan(argv) {
  const { values } = parse(argv, {
    pin:    { type: 'string', multiple: true },
    unpin:  { type: 'string', multiple: true },
    carry:  { type: 'boolean' },
    'cleanup-pins': { type: 'boolean' },
    'dry-run': { type: 'boolean' },
    json:   { type: 'boolean', short: 'j' },
  });

  const doc = load();
  if (!doc.meta) doc.meta = defaultMeta();
  doc.meta = normalizeMeta(doc.meta);

  const today = todayStr();
  let plan = doc.meta.dailyPlan;
  let changed = false;

  // Date rollover: unfinished pins → carriedIds, then re-pin
  if (plan.date && plan.date !== today) {
    const unfinished = (plan.taskIds || []).filter(id => {
      const found = findTask(doc, id);
      if (!found) return false;
      if (found.task.checked && !isLiveCheckedEpic(found.task, found.section.id)) return false;
      if (found.section.id === 'done' || found.section.id === 'archive') return false;
      return true;
    });
    plan = {
      date: today,
      taskIds: unfinished,
      carriedIds: [...unfinished],
      handPinnedIds: (plan.handPinnedIds || []).filter(id => unfinished.includes(id)),
    };
    doc.meta.dailyPlan = plan;
    changed = true;
  } else if (!plan.date) {
    plan.date = today;
    changed = true;
  }

  if (values.carry) {
    const unfinished = (plan.taskIds || []).filter(id => {
      const found = findTask(doc, id);
      if (!found) return false;
      if (found.task.checked && !isLiveCheckedEpic(found.task, found.section.id)) return false;
      if (found.section.id === 'done' || found.section.id === 'archive') return false;
      return true;
    });
    plan.taskIds = unfinished;
    plan.carriedIds = [...unfinished];
    plan.date = today;
    changed = true;
  }

  if (values.pin && values.pin.length) {
    if (!Array.isArray(plan.taskIds)) plan.taskIds = [];
    for (const id of values.pin) {
      assertTaskId(id, '--pin', doc);
      if (!findTask(doc, id)) die(`task ${id} not found. Try: ch tasks list`);
      if (!plan.taskIds.includes(id)) plan.taskIds.push(id);
      handPin(doc, id);
    }
    plan.date = today;
    changed = true;
  }

  if (values.unpin && values.unpin.length) {
    const remove = new Set(values.unpin);
    plan.taskIds = (plan.taskIds || []).filter(id => !remove.has(id));
    plan.carriedIds = (plan.carriedIds || []).filter(id => !remove.has(id));
    for (const id of remove) handUnpin(doc, id);
    changed = true;
  }

  let cleaned = null;
  if (values['cleanup-pins']) {
    doc.meta.dailyPlan = plan;
    cleaned = cleanupPins(doc, { dryRun: values['dry-run'] });
    if (cleaned.length && !values['dry-run']) changed = true;
  }

  doc.meta.dailyPlan = plan;
  if (changed) save(doc);

  const rows = (plan.taskIds || []).map(id => {
    const found = findTask(doc, id);
    return {
      id,
      title: found?.task?.title || '(missing)',
      section: found?.section?.id || null,
      estimateMinutes: found?.task?.estimateMinutes ?? null,
      carried: (plan.carriedIds || []).includes(id),
    };
  });

  if (values.json) {
    jsonOut({ date: plan.date, taskIds: plan.taskIds, carriedIds: plan.carriedIds || [], handPinnedIds: plan.handPinnedIds || [], tasks: rows, ...(cleaned ? { unpinned: cleaned, dryRun: !!values['dry-run'] } : {}) });
    return;
  }
  if (cleaned) {
    const verb = values['dry-run'] ? 'would unpin' : 'unpinned';
    for (const c of cleaned) print(`${verb} ${c.id} ${c.title} (${c.why})`);
    print(cleaned.length ? `${verb} ${cleaned.length} pin(s)` : 'no pins to clean up');
  }

  print(`Today plan (${plan.date}):`);
  if (rows.length === 0) {
    print('  (empty — pin with: ch tasks plan --pin T1)');
    return;
  }
  for (const r of rows) {
    const est = r.estimateMinutes ? ` ~${formatEstimate(r.estimateMinutes)}` : '';
    const carried = r.carried ? ' [carried]' : '';
    print(`  ${r.id} [${r.section || '?'}] ${r.title}${est}${carried}`);
  }
}

function cmdArchiveDone(argv) {
  const { values } = parse(argv, {
    json: { type: 'boolean', short: 'j' },
  });

  const ARCHIVE_DAYS = 7;
  const doc = load();

  const doneSection = sectionById(doc, 'done');
  if (!doneSection || doneSection.tasks.length === 0) {
    if (values.json) { jsonOut({ archived: 0 }); return; }
    ok('archive-done: nothing to archive');
    return;
  }

  const now = new Date();
  const toMove = [];
  const toKeep = [];

  for (const task of doneSection.tasks) {
    const dateStr = task.updated || task.created;
    if (!dateStr) {
      toKeep.push(task);
      continue;
    }
    const taskDate = new Date(dateStr + 'T00:00:00');
    const diffDays = (now - taskDate) / (1000 * 60 * 60 * 24);
    if (diffDays >= ARCHIVE_DAYS) {
      toMove.push(task);
    } else {
      toKeep.push(task);
    }
  }

  if (toMove.length === 0) {
    if (values.json) { jsonOut({ archived: 0 }); return; }
    ok(`archive-done: 0 tasks archived (none older than ${ARCHIVE_DAYS} days)`);
    return;
  }

  // Ensure archive section exists
  let archiveSection = sectionById(doc, 'archive');
  if (!archiveSection) {
    archiveSection = { id: 'archive', name: 'Archive', tasks: [] };
    doc.sections.push(archiveSection);
  }

  // Move tasks
  doneSection.tasks = toKeep;
  for (const task of toMove) {
    task.updated = todayStr();
    archiveSection.tasks.push(task);
  }
  for (const task of toMove) warnOpenChildren(doc, task.id, 'archive-done');

  save(doc);

  if (values.json) {
    jsonOut({ archived: toMove.length, ids: toMove.map(t => t.id) });
    return;
  }
  ok(`archive-done: archived ${toMove.length} task(s) -> archive`);
}

async function cmdBackup(argv) {
  const { values } = parse(argv, { json: { type: 'boolean', short: 'j' } });
  const result = createTasksBackup();
  if (values.json) jsonOut(result);
  else ok(`backup: ${result.name} (${result.path})`);
}

async function cmdBackups(argv) {
  const { values } = parse(argv, { json: { type: 'boolean', short: 'j' } });
  const backups = listTasksBackups();
  if (values.json) jsonOut({ backups });
  else if (backups.length === 0) ok('backups: (none)');
  else {
    for (const b of backups) print(`${b.name}  ${b.mtime}  ${b.size}b`);
  }
}

async function cmdSplit(argv) {
  const { values } = parse(argv, { json: { type: 'boolean', short: 'j' } });
  const root = dataRoot();
  // Validate first: a document `ch` can't load shouldn't be migrated.
  load();
  const moveSingleTo = path.join(ensureBackupDir(), backupFileName());
  const result = migrateToSplit(root, { moveSingleTo });
  if (values.json) {
    jsonOut({ ...result, dir: splitDir(root) });
    return;
  }
  const counts = result.sections.map(s => `${s.id} ${s.count}`).join(', ');
  ok(`split: ${result.tickets} tickets -> ${splitDir(root)} (${counts}); verified; original moved to ${result.movedTo}`);
}

async function cmdRestore(argv) {
  const { positionals, values } = parse(argv, {
    json: { type: 'boolean', short: 'j' },
  });
  const name = positionals[0];
  if (!name) die('usage: ch tasks restore <backup-name>');
  const result = restoreTasksBackup(name);
  if (values.json) jsonOut(result);
  else ok(`restore: ${result.name}`);
}

// ---------------------------------------------------------------------------
// Usage / dispatch
// ---------------------------------------------------------------------------

const USAGE = `ch tasks <subcommand> [args...]

Subcommands:
  list [--section S] [--priority P] [--active] [--json]
  get <id> [--json]
  capture "<title>" (--project slug | --no-project) [--priority medium] [--json]
  notes [--ticket ID|free] [--json] | notes add|edit|dismiss|prep|route|send|report   review notes and free notes
  notes add --free "<text>" --project <slug> [--kind fix|idea|design] [--area <lane>] [--where <box>] [--image <file>]
  plan [--pin T1] [--unpin T1] [--carry] [--cleanup-pins [--dry-run]] [--json]
         (a pin means this week's focus; an epic pins itself only when it moves to in-progress; --cleanup-pins unpins every epic
          that is not in-progress and was not pinned by hand with --pin; task history records no hand pins, so hand pins are
          remembered in meta.dailyPlan.handPinnedIds)
  runplan [--json]
  ready [--json] [--auto] [--apply-auto [--dry-run]]   every open epic as Ready or Not ready (reasons), and Auto; --auto = Ready and Auto only (read-only);
                --apply-auto moves parked backlog tickets under open epics to todo, then adds auto to Ready epics (never one with no-auto); --dry-run writes nothing
  next-start [--json] [--live A,B] [--manual-busy N] [--now <iso>]   which Ready Auto epic autorun starts next, and when or why none (read-only)
  running [--json] [--repo <path>]... [--project <slug>]   which tickets have live work now (sessions, worktrees, recent commits, autorun): state, age, epic, PR; then stale and idle epics (read-only)
  automations [--project <slug>] [--json]   every automation and outside service in the project's home config: ok/late/failed/off/unknown, last and next run (read-only)
  sweep-idle [--hours 24] [--dry-run] [--no-collect] [--json]   move in-progress tickets (not epics) with no session work for --hours back to todo,
         with a decision saying why; a real run reads the Claude Code sessions first (--no-collect skips that, --dry-run changes nothing)
  next [--n 5] [--project P] [--json]   best ready tickets to start next (read-only)
  review <id> [--shipped "..."]... [--left "..."]... [--tests "..."]... [--ci "..."]
         [--proven "..."]... [--kinds "..."]... [--unverified "..."]... [--risk "..."]... [--fixed "..."]... [--opened "..."]...
         --proven: how it was proven for real (clicked in the app, frames checked, audio rendered and measured); --kinds (or --kind):
         bug kinds checked. A ui/audio ticket with neither --proven nor --unverified gets a warning and a flag on its card (PRO33).
         [--check "..."]... [--check-project N=<path>]... [--check-video N=<path>]... [--check-audio N=[<label>=]<path>]... [--check-no-ref N=<reason>]... [--check-measured N=<number>]... [--check-no-video N=<reason>]... [--check-no-project N=<reason>]... [--check-no-chat N=<reason>]...
         [--no-checks "<reason>"] [--clear-unverified] [--resolve-unverified N] [--force]
         [--evidence <path>]...   a saved proof file under $CH_HOME/evidence (screenshot, AX dump, render, run log)
         ui/audio tickets (label on the ticket or its epic): each --unverified line starts with taste: / hardware: /
         outside: / consent:, and the review needs --evidence (or a check with a file attached) or a tagged
         --unverified line; --force "<why>" overrides and records the reason on the ticket
         [--result-json '<json>'] [--file-left] [--design-link URL] [--allow-check-owner] [--allow-parked "<why>"] [--allow-design-no-checks "<why>"] [--allow-no-report "<why>"] [--allow-unanswered-pick "<why>"] [--json]
         --check-project / --check-video / --check-audio attach a saved .agsproj / short .mp4 / .wav (or .mp3 .m4a .ogg .flac) to the Nth --check of this call; every audio clip is named (repeat N=<label>=<path>,
         e.g. 2=ours=a.wav 2="real tawny owl"=b.wav; FRO2816: two or more WAV clips of one check must be level-matched, RMS within 1 dB, else refused unless --allow-check-owner), the text uses each name, and a lone clip needs --check-no-ref N=<reason> (3-200 chars); every clip needs a passing <clip>.verdict.json beside it (the project's clip judge) or --check-measured N="<what was measured, with the number>" (FRO2979); --check-no-video N=<reason> (3-200 chars) says why a check has no video (not with a video on the same check) (Open project / Play video / audio player
         on the Checks page); the path is absolute or relative to $CH_HOME/evidence, must lie inside it and exist; --result-json checks may be
         {"text","project","video","audio","clips":[{"label","audio"}],"noRef","noVideo","noProject"} objects
         every --check carries a project (--check-project N=<path>) or a reason there is none (--check-no-project N=<reason>, 3-200 chars,
         not both); a check with neither is refused, naming its number (--force "<why>" overrides; --no-checks needs none)
         a check about the AI chat (AI panel/chat/field/card, Synthy, assistant, chat message/chip/card, message field, your or an
         earlier/sent message, edit plan or song card) needs a project holding the conversation (<bundle>.agsproj/review-chat.json, written by the app's
         test-mode saveProject step), or --check-no-chat N=<reason> (3-200 chars; "noChat" in --result-json) when it needs none
         refuses checks a session should verify itself (CI green, running commands/evals/scripts, older projects, regressions, VoiceOver, measured results): put those in --tests;
         also refuses "nothing to check" texts (use --no-checks), file paths in a check without an attached project/video/audio (attach it),
         and AI-generated-content checks without --check-project (create the project with the AI yourself)
         and sound checks without --check-project (an ear check ships its project), and checks saying "two", "both" or "ours then the reference"
         with fewer than two attachments (attach both sides, or split into two adjacent checks that name each other as the pair)
         needs at least one --check (or checks in --result-json / already on the ticket) unless --no-checks "<reason>" says why
         there is nothing to check; refuses unchecked subtasks unless --force
         ship a ticket to "Ready for review": records the result and the checks to tick;
         --file-left files each left/unverified line as a follow-up ticket (same epic, review-of)
         a design ticket (label design) needs a design-board link: --design-link URL or an existing artifact link
         [--ask "<question for Tal>"]... [--ask-by YYYY-MM-DD]   each --ask becomes a decision on the ticket (on the Checks page)
         an --unverified "needs-tal: taste: <what to judge> | video=<path> project=<path>" line becomes a check
         (folded into an existing check on the same project); one with no media is refused (a taste question is never an ask)
  ask <id> "<question, max 140 chars>" [--option "A: ..."]... [--recommend A] [--details "..."]
      [--video|--image|--project <path>] [--audio [<label>=]<path>]... [--board <claude.ai artifact url>] [--same-as <id>] [--ask-by YYYY-MM-DD] [--merge-pr URL [--build-app <path.app>]] [--json]
         leave a decision for Tal and set the ticket's waitingOn; it shows on the Checks page while the
         ticket or its epic is open, with option buttons (Park is always offered), the media and a Details fold;
         --same-as shows it as one card with another ticket's ask; --merge-pr closes it once that PR merges
         --build-app (with --merge-pr) is the branch build Open project opens; a frontend merge ask with --project needs it
         an open --merge-pr also labels the ticket's unticked checks "on branch X, not merged"
  answer <id> [<key>] <A|B|"reply"> [--done | --dismiss | --park ["reason"]] [--json]
  answer <id> <key> --reopen [--json]    put a dismissed or answered question back to open (not once its follow-up has started)
         resolve an ask and its same-question twins (keys from ch tasks asks: the ask's number, L<i> for an older Left
         line ending in '?' or saying 'Merge it', W for a ticket whose waitingOn names Tal; the key may be left out when
         the ticket has one). Records the decision and clears waitingOn; on a done ticket it files a follow-up ticket
         instead; --park moves the ticket to backlog with the reason
  interpret <id> "<reading>" [--json]   record how you read a vague ticket (an 'Interpretation:' line in its description); the Checks page
         shows it with OK / Not this + text (a review note, newest on the ticket). Never blocks: no ask, no waitingOn
  asks [--ticket ID] [--refresh] [--json]   every decision on open work; --refresh first closes merge asks whose PR merged (needs gh)
  add "<title>" [--section todo] [--priority medium] [--description "..." (non-epics need a '## In plain words' section with a **How to check it:** line, or --no-check-line "<reason>", refused under an epic labelled auto)] [--color "#RRGGBB"]
      [--due YYYY-MM-DD] [--start YYYY-MM-DD] [--jira PROJECT-123] [--issue URL]
      (--project slug | --no-project; a --parent/--review-of child inherits its parent's project) [--energy deep|shallow|errands|creative] [--lane slug]
      [--model "claude-sonnet"] [--snooze YYYY-MM-DD]
      [--decision "..."] [--log-time 30m|2h]
      [--recur daily|weekly|monthly] [--recur-interval N] [--add-note "..."]
      [--estimate 2h|30m|1d] [--assignee name] [--blocked] [--waiting-on "..."]
      [--label L] [--link URL] [--blocked-by T1] [--review-of T1]
      (--type epic also needs --lane and --label model:opus|sonnet|haiku|local: the model that orchestrates it)
  move <id> <section> [--force]   moving to done refuses unchecked subtasks unless --force
  promote <epicId>                move that epic's own backlog tickets to todo, one 'ch tasks move' each (only an epic that is in backlog
                                  or whose only open tickets are in backlog; never a "later" bucket)
  done <id> [--force]             refuses unchecked subtasks (lists them), a ticket in review with open checks/notes, and an epic with open checks, unless --force
                                  (done / move done / update --parent|--clear-parent / ticking the last check also close the
                                  parent epic when nothing under it is open: to review if it has a result or checks, else done)
  update <id> [--title "..."] [--description "..."] [--add-description "..."] [--priority P]
             [--color "#RRGGBB"] [--clear-color]
             [--due YYYY-MM-DD] [--clear-due] [--start YYYY-MM-DD] [--clear-start]
             [--jira PROJECT-123] [--clear-jira] [--issue URL] [--clear-issue]
             [--project slug] [--clear-project] [--energy E] [--clear-energy]
             [--lane slug] [--clear-lane]
             [--model "name"] [--clear-model]
             [--snooze YYYY-MM-DD] [--clear-snooze] [--decision "..."]
             [--log-time 30m|2h] [--set-logged 2h] [--clear-logged]
             [--recur daily|weekly|monthly] [--recur-interval N] [--clear-recur]
             [--add-note "..."] [--remove-note N] [--clear-notes]
             [--note-image <file>]... [--edit-note N --note-text "..."]
             --note-image attaches png/jpg/webp/gif (max 8 MB) to the new or edited note; ch tasks get prints each as "image: <path>"
             [--decision "..."] [--remove-decision N] [--clear-decisions]
             [--remove-time-entry N] [--clear-time-entries]
             [--estimate 2h] [--clear-estimate]
             [--auto-priority high|normal|low] [--auto-rank N] [--clear-auto-rank]   (epics: place in the Auto queue)
             [--assignee name] [--clear-assignee] [--check] [--uncheck]
             [--blocked] [--unblocked] [--waiting-on "..."] [--clear-waiting-on]
             [--add-label L] [--remove-label L] [--clear-labels]
             [--add-link URL] [--link-label "..."] [--remove-link N] [--clear-links]
             [--add-blocked-by T1] [--remove-blocked-by T1] [--clear-blocked-by]
             [--add-subtask "text"] [--check-subtask N] [--uncheck-subtask N]
             [--remove-subtask N] [--clear-subtasks]
             [--add-check "text" [--not-same "<why it is no repeat>"]] [--check-check N] [--uncheck-check N]
             [--remove-check N] [--clear-checks] [--check-all-checks]
             [--review-of T1] [--clear-review-of] [--clear-result]
             [--clear-unverified] [--resolve-unverified N]   edit result.unverified (an epic's lines: use the epic's own numbering)
             [--resolve-left N]   drop a settled result.left line (numbered as listed) and its epic's rolled-up copy
             [--promote-subtask N [--parent EPIC | --promote-parent EPIC]]   subtask N becomes its own task in todo, linked
                 "Split from <id>"; with --promote-subtask, --parent / --promote-parent name the NEW task's parent
                 (default: the ticket's epic) and the ticket's own parent is left alone
             [--force]   finish a review ticket by ticking its last check even with open subtasks
  set-priority <id> <low|medium|high>
  checks [--json]   unticked, not handed-off checks no agent has verified, on open epics and in-progress/review tickets
  next-id
  dump [--active]
  export [--md]
  lint [--fix]
  archive-done
  backup [--json]
  backups [--json]
  restore <backup-name> [--json]
  split [--json]        move tasks.json into tasks.d/ (one file per ticket); backs up first`;

const SUBCOMMANDS = {
  list:          cmdList,
  get:           cmdGet,
  capture:       cmdCapture,
  plan:          cmdPlan,
  runplan:       cmdRunPlan,
  next:          cmdNext,
  ready:         cmdReady,
  pages:         cmdPages,
  'next-start':  cmdNextStart,
  running:       cmdRunning,
  'sweep-idle':  cmdSweepIdle,
  automations:   cmdAutomations,
  stale:         cmdStale,
  add:           cmdAdd,
  move:          cmdMove,
  promote:       cmdPromote,
  review:        cmdReview,
  ask:           cmdAsk,
  interpret:     cmdInterpret,
  answer:        cmdAnswer,
  'ask-eval':    cmdAskEval,
  asks:          cmdAsks,
  notes:         cmdNotes,
  done:          cmdDone,
  update:        cmdUpdate,
  'set-priority': cmdSetPriority,
  checks:        cmdChecks,
  'next-id':     cmdNextId,
  dump:          cmdDump,
  export:        cmdExport,
  lint:          cmdLint,
  'archive-done': cmdArchiveDone,
  backup:        cmdBackup,
  backups:       cmdBackups,
  restore:       cmdRestore,
  split:         cmdSplit,
};

const FILING_SUBCOMMANDS = new Set(['notes', 'answer', 'ask', 'asks']);

export default async function tasks(argv) {
  const sub = argv[0];

  if (!sub || sub === '--help' || sub === 'help') {
    print(USAGE);
    process.exit(0);
  }

  if (FILING_SUBCOMMANDS.has(sub)) loadLaneProjects(); // PRO163: File review files app lanes under their child project

  const handler = SUBCOMMANDS[sub];
  if (!handler) {
    die(`unknown subcommand: ${sub}\n${USAGE}`);
  }

  await handler(argv.slice(1));
}
