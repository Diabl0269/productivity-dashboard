#!/usr/bin/env node
// Synthetic CH_HOME and LaunchAgents for the one-Automations-page e2e (PRO187): the Home memory fixture (project `bakery`, whose
// home.config has the launchd job "Morning bake list" = label com.cornerbakery.bake-list) plus, under <dir>:
//   launchagents/  com.cornerbakery.bake-list.plist (a config job) and local.example.stray-job.plist (in no config: "Other jobs")
//   logs/          AUTOMATION_LOG_DIR
//   bin/           fake launchctl and plutil (JSON files stand in for plists), so nothing real is loaded or written
//   node dashboard/e2e/automations-merged-fixture.js <dir>
//   then: CH_HOME=<dir> LAUNCH_AGENTS_DIR=<dir>/launchagents AUTOMATION_LOG_DIR=<dir>/logs LAUNCHCTL_BIN=<dir>/bin/launchctl \
//         PLUTIL_BIN=<dir>/bin/plutil PORT=3187 node serve.js
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const dir = path.resolve(process.argv[2] || '');
if (!process.argv[2]) { console.error('usage: automations-merged-fixture.js <dir>'); process.exit(2); }
execFileSync(process.execPath, [path.join(__dirname, 'home-memory-fixture.js'), dir]);
for (const d of ['launchagents', 'logs', 'bin']) fs.mkdirSync(path.join(dir, d), { recursive: true });

const agent = (label, extra) => fs.writeFileSync(path.join(dir, 'launchagents', `${label}.plist`), JSON.stringify({
  Label: label, ProgramArguments: ['/bin/sh', path.join(dir, `${label}.sh`)],
  StandardOutPath: path.join(dir, 'logs', `${label}.log`), ...extra,
}));
for (const [label, line] of [['com.cornerbakery.bake-list', 'printed 12 loaves'], ['local.example.stray-job', 'stray job output line']]) {
  fs.writeFileSync(path.join(dir, `${label}.sh`), `#!/bin/sh\necho "${line}"\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(dir, 'logs', `${label}.log`), `${line}\n`);
}
agent('com.cornerbakery.bake-list', { StartCalendarInterval: { Hour: 18, Minute: 0 }, EnvironmentVariables: { BAKERY: 'corner' } });
agent('local.example.stray-job', { StartCalendarInterval: { Hour: 4, Minute: 30 } });

// plutil: a "plist" here is JSON, so reading is cat and writing is cp.
fs.writeFileSync(path.join(dir, 'bin', 'plutil'), `#!/bin/sh
case "$1" in
  -lint) exit 0;;
  -convert)
    if [ "$2" = json ]; then cat "$5"; exit 0; fi
    cp "$5" "$4"; exit 0;;
esac
exit 1
`, { mode: 0o755 });
// launchctl: "loaded" = a plist file exists; kickstart appends a line to that job's log, so Run shows in the log.
fs.writeFileSync(path.join(dir, 'bin', 'launchctl'), `#!/bin/sh
echo "$@" >> "${dir}/calls.log"
case "$1" in
  list)
    printf 'PID\\tStatus\\tLabel\\n'
    for f in "${dir}"/launchagents/*.plist; do [ -e "$f" ] && printf -- '-\\t0\\t%s\\n' "$(basename "$f" .plist)"; done;;
  kickstart)
    label="\${3##*/}"
    echo "ran $label (fake kickstart)" >> "${dir}/logs/$label.log";;
esac
exit 0
`, { mode: 0o755 });
