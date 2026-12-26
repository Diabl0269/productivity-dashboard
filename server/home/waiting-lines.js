/**
 * PRO241: the Alerts card's built-in source, read from the whole tracker on the server (the page holds old tickets
 * as one-line stubs). Not narrowed to the project shown: a line waiting on the owner must show somewhere.
 */

import { readTasksDoc, tasksLayout, tasksRev, tasksSignature } from '../../shared/tasks-files.js';
import { waitingLines } from '../../shared/waits-on-user.js';
import { syncCommands } from '../../cli/lib/sync-commands.js';

// A sweep reads and scans every ticket (a few hundred ms on a big tracker), so it runs only after a change. The split
// layout's write counter is one small file; its full signature costs as much as the read. The day is in the key
// because which open questions a page lists can change with the date.
const cache = new Map(); // dataRoot -> { key, waits }

function changeKey(dataRoot, commands) {
  const layout = tasksLayout(dataRoot);
  const rev = layout === 'split' ? tasksRev(dataRoot) : null;
  const mark = rev ? `${rev.rev} ${rev.at}` : tasksSignature(dataRoot);
  return JSON.stringify([mark, new Date().toDateString(), commands]);
}

/** @returns {{ waits: object[], waitsError: string|null }} never throws */
export function readWaitingLines(dataRoot) {
  try {
    const commands = syncCommands(dataRoot);
    const key = changeKey(dataRoot, commands); // taken before the read, so a write in between is seen next time
    const hit = cache.get(dataRoot);
    if (hit?.key === key) return { waits: hit.waits, waitsError: null };
    const waits = waitingLines(readTasksDoc(dataRoot), { commands });
    cache.set(dataRoot, { key, waits });
    return { waits, waitsError: null };
  } catch (e) {
    return { waits: [], waitsError: e.code === 'ENOENT' ? null : 'the tracker could not be read' };
  }
}
