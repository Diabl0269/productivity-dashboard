/**
 * The commands of every `sync-check` alert in any configured home config (PRO241): a line naming one is held by
 * its Home row. A config that cannot be read adds none, so its lines are flagged rather than hidden.
 */

import { readHomeMap, loadProjectHomeConfig } from '../../server/home/project-config.js';

export function syncCommands(dataRoot) {
  return Object.keys(readHomeMap(dataRoot).map)
    .flatMap(slug => loadProjectHomeConfig(dataRoot, slug).config?.alerts || [])
    .filter(a => a.type === 'sync-check')
    .map(a => a.command);
}
