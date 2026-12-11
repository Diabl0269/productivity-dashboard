/**
 * cli/lib/lane-projects.js — load the lane -> project map (PRO163) from the tracker's home configs
 * (config.json "home") and hand it to shared/review-filing.js, so File review files an app-lane note
 * saved under the umbrella project as a child-project ticket. Best effort: no config, no map.
 */

import { dataRoot } from './io.js';
import { loadProjectHomeConfig, readHomeMap } from '../../server/home/project-config.js';
import { laneProjectMap } from '../../shared/area-project.js';
import { setDefaultLaneProjects } from '../../shared/review-filing.js';

export function loadLaneProjects() {
  const map = {};
  try {
    for (const slug of Object.keys(readHomeMap(dataRoot()).map)) {
      const { config } = loadProjectHomeConfig(dataRoot(), slug);
      for (const [lane, project] of Object.entries(laneProjectMap(config))) if (!(lane in map)) map[lane] = project;
    }
  } catch { /* a broken home config never blocks filing: lanes then keep their project */ }
  setDefaultLaneProjects(map);
  return map;
}
