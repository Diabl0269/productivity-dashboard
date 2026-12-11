/**
 * shared/area-project.js — which tracker project an area (lane slug) files its tickets under (PRO163).
 *
 * A review note saved under the umbrella project (AgentSynth, prefix AGE) about an app lane must
 * become a child-project ticket (Frontend, FRO), not an AGE one. The lane -> project map lives in
 * one place, the project's home config (`groups[].areas[].lanes` + `projects`, the same place the
 * dashboard's note form reads), and is only applied when the note's project is an ancestor of the
 * mapped one: a lane the config does not know, or one that maps to the project itself, stays.
 *
 * Pure (no fs, no DOM).
 */

import { isProjectAncestor } from './projects.js';

/**
 * Lane slug -> project id from a (normalised) home config. A part falls back to its area, an area
 * to its group's first keyword project; the first place to name a lane wins.
 * @returns {Record<string,string>}
 */
export function laneProjectMap(config) {
  const map = {};
  const put = (lanes, project) => {
    if (!project) return;
    for (const lane of lanes || []) if (lane && !(lane in map)) map[lane] = project;
  };
  for (const g of config?.groups || []) {
    const groupProject = (g.keywordProjects || []).find(Boolean) || null;
    put(g.lanes, groupProject);
    for (const a of g.areas || []) {
      const areaProject = (a.projects || [])[0] || groupProject;
      put(a.lanes, areaProject);
      for (const p of a.parts || []) put(p.lanes, (p.projects || [])[0] || areaProject);
    }
  }
  return map;
}

/**
 * The project a ticket filed for `area` gets: the mapped child project when `project` is its
 * ancestor in `metaProjects`, else `project` unchanged.
 */
export function projectForArea(project, area, laneProjects, metaProjects) {
  const want = area && laneProjects ? laneProjects[area] : null;
  if (!project || !want || want === project) return project || null;
  return isProjectAncestor(metaProjects, project, want) ? want : project;
}
