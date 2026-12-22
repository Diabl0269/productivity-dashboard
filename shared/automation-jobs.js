/**
 * PRO187 (pure, no fs, no DOM): which LaunchAgent belongs to which row of the Automations page.
 *
 *   jobLabelCandidates(entry)       labels a config entry may run as: its launchctl status label, then the two conventional
 *                                   names (local.agent-automation.<id>, local.opencode.<id>)
 *   matchAgent(entry, agents)       the LaunchAgent (from GET /api/automations) that entry runs as, or null
 *   partitionJobs(entries, agents)  { matched: Map(entry id -> agent), others: [agent] }: `others` are the LaunchAgents no
 *                                   config entry points at ("Other jobs on this Mac")
 *   jobStateWord(agent)             the chip word of a LaunchAgent row
 */

export function jobLabelCandidates(entry) {
  const fromStatus = (entry?.status || []).find(s => s && s.type === 'launchctl' && s.label)?.label;
  const id = entry?.id;
  return [...new Set([fromStatus, id && `local.agent-automation.${id}`, id && `local.opencode.${id}`].filter(Boolean))];
}

export function matchAgent(entry, agents = []) {
  for (const label of jobLabelCandidates(entry)) {
    const hit = agents.find(a => a && a.label === label);
    if (hit) return hit;
  }
  return null;
}

export function partitionJobs(entries = [], agents = []) {
  const matched = new Map();
  const used = new Set();
  for (const e of entries) {
    if (e?.kind && e.kind !== 'launchd') continue; // a hook or CI row never runs as a LaunchAgent
    const hit = matchAgent(e, agents);
    if (hit) { matched.set(e.id, hit); used.add(hit.label); }
  }
  return { matched, others: agents.filter(a => a && !used.has(a.label)) };
}

export function jobStateWord(agent) {
  if (!agent) return 'not loaded';
  if (agent.error) return 'unreadable';
  return agent.state || 'unreadable';
}
