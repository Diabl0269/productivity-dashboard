# Home page

The Home tab shows one project on one page: a top bar, the active view in the centre, an inspector on
the right and a strip at the bottom. One selected place ("where": a group, area or part of the
project's map) is kept across every view and in the address, so a link opens the same view and place.

```
/dashboard/home/<view>?where=<box id>&hproject=<project slug>
```

Views, in order: Overview, Map, Lanes, Tickets, Automations. A view has no number key of its own: pages switch with `Cmd/Ctrl+number` (below) and `g` letters.
Arrows move inside the inspector tabs.

**Page layout (AGE454).** The dashboard has two layouts, one button in the header (`Shift+L`; saved in the browser as
`dashboard.layout`, `side` or `top`). **Sidebar** (default) is a 170 px column left of the pages: Now (Home, Checks,
Lanes), Work (Tickets, Tasks, Projects, Map), System (Automations, Metrics, Memory, Settings). **Top bar**
is Home, Checks, Lanes, Tickets, Map, Automations, Metrics and a More menu (Projects, Memory, Settings).
**Tickets in the top bar (AGE473)** holds the old Tasks page too: a switch beside the bar says All tickets (the table), Board or List
(the Tasks page), and Tickets stays lit on all three. The sidebar keeps Tickets and Tasks as two entries, and the palette opens either.
There is one Automations page (PRO187: the old Automations tab is gone; `/dashboard/automations` opens it). Both come from one list (`dashboard/js/layout.js`); an entry is a main tab or one of Home's views, so Home's own
second row of view tabs is hidden in both (the `Cmd/Ctrl+number` keys, `g` letters and the palette still switch views). **Page numbers (AGE488):** `Cmd/Ctrl+1` to `9` go to the page at that number in the order the layout draws, and the
number shows on each button while Cmd/Ctrl is held. Sidebar: top to bottom, so 1 Home, 2 Checks, 3 Lanes, 4 Tickets,
5 Tasks, 6 Projects, 7 Map, 8 Automations, 9 Metrics; Memory and Settings are reached from the palette (`Cmd+K`), which
lists every page. Top bar: 1 to 7 are the bar left to right and `Cmd+8` opens More. A bare number does nothing. The
numbers come from `numberedIds` in `dashboard/js/layout.js`, one function for the keys and the badges. Below
768 px wide the sidebar gives way to the top bar. The Checks page follows the layout: top bar = every item a closed
row with Open all / Close all; sidebar = a list of cards and the selected item beside it, filling the pane.

**Answered questions (AGE576, BAC305).** Answering a question, a reading or "Tick all and mark reviewed" holds it for 10
seconds: the card leaves and a message at the bottom says "Saved: <answer>" with **Undo** and a close button, one line per
waiting answer. Close saves it now and keeps it; Undo (or `⌘Z`) brings the card back; leaving the page saves it. Every
check of a ticket is a row of its check list: one an open question links is marked **Question** and shows the question's
card there (answer it in either place), and the ticket's or epic's other open questions follow, not counted in n/m.

**Checks: rows (AGE584).** In the top bar layout every item, questions, merges, readings and picks included, is one closed
full-width line: chevron, id, what is needed (the question itself for a question, else the title), kind, time, the day it
started waiting and n/m checked. A press anywhere on the line opens it in place into its card; **Open all /
Close all** act on every type. Open rows are remembered for the visit, not saved: a fresh load starts closed. An answered
question or reading leaves the list at once and its Undo is in the bottom message (below); Undo brings it back. Keys, on a row: Up, Down, Home, End move; Right opens, Left
closes; Shift+Right / Shift+Left do it to all; Enter goes into the card and Esc comes back (in the sidebar layout Enter and
Esc do the same between list and pane). A toggle never redraws the page; a redraw (a tick, new data) puts back focus,
scroll and the open rows. Code: `dashboard/js/checks-rows.js` (rows and keys), `checks-layout.js` (sidebar), `checks-view.js`.

**Checks: play the looks (PRO245).** **Play looks (n)** in the head, or **▶ n** on a row or card, opens a player that goes
through the look checks (a clip or a still) one at a time, in the page's order, each with its comment box. **Only Fine
ticks a check** (or Cmd+Enter in the comment box). Enter saves the comment and stays on the check, so several can be added;
Cmd+Enter (Ctrl+Enter) saves it, ticks the check and moves on, and never unticks. The same keys work in a check list's note
boxes; a note box with no check to tick just saves. A comment (Enter, or typed and then Fine / Skip / Back / Close) is saved as a review note on that check;
without Fine the check stays unticked and is not played again. **Skip** puts it at the end of the queue (remembered in this
browser), so closing and reopening carries on where you stopped. Left out: checks an open question draws, checks with a
note already, needs-tal lines and sound checks; a row's button plays that ticket's own looks. Keys: `F` or Enter on Fine,
`S` skip, `←` back, `C` comment, `Space` play/pause, `U` undo a Fine, `Esc` leave the comment box, then close. Back shows
what you answered; Undo Fine also takes back a move to Done that the Fine made (a follow-up a recurring ticket spawned
stays). Every action looks the ticket and check up again, so one ticked or removed elsewhere is passed over, never
unticked. Code: `dashboard/js/checks-player.js`, the queue in `shared/check-player.js`.

**Checks: kind and time (AGE472).** Every ticket says what kind of check it is and a rough time, worked out from what its
unticked checks carry (`shared/check-effort.js`, never typed): **Look** (a clip or still, ~1 min), **Listen** (audio, ~3),
**Try in app** (a project, or nothing attached so you do it yourself, ~5), **In person** (hardware, sign-in, consent, a
pick: ~10) and **Waiting** (the check is on an unmerged PR, no estimate, shown as an en dash). A ticket takes its heaviest
kind and the sum of its checks' minutes; needs-tal lines count too (hardware, outside and consent are in person, the rest
a look). **Short** (PRO236) is the one kind read from the ticket: a marketing short (project `marketing`, title
"Short: ..." or "Short 19: ...") with something open, or an epic holding an open check rolled up from one, so the sound
and the video check of a short both carry it. It wins over look, listen and try (minutes stay the checks'); an in-person
row and a short's questions (sound approval included, still under Decisions) keep their type chip and gain a second
Short chip, and the Short filter lists them all. A ticket whose epic still has other tickets open carries an "epic still open" chip. The controls bar under the
hint line: **Group** (Effort, the default, Type or None), **Sort** (Shortest first, the default, Oldest first, Newest first),
**Effort** (2 min or less, 5 min or less, over 5 min; a waiting item has no estimate and is in none), **Waited** (a day,
3 days or a week or more), a **Tag** select (only when a ticket has an area) and, on their own line, the epic buttons and
the type buttons (All, Look, Listen, ... with counts) with a divider between the two (PRO235). Each is saved per browser
(`checks.group`, `checks.sort`, `checks.effort`, `checks.waited`, `checks.tag`, `checks.area`, `checks.kind`); a saved
choice that matches nothing any more counts as All. Group by Effort goes by the item's own summed minutes (up to 2, 3 to 5,
6 to 15, over 15, then what waits on a merge); Group by Type gives each kind a heading. The heading still counts every item
before the filters.
**Fully done and In progress (PRO227):** under Decisions the checks sit in two areas, Fully done (the ticket's epic, or
a ticket under no epic, is in review or done) above In progress, each with its own groups. The **All epics / Fully
done / In progress** buttons (`checks.area`, an empty area has no button) keep one area and hide decisions. All controls are native, Tab-reachable, in the order
Hide finished, (Open all, Close all), Group, Sort, Effort, Waited, Tag, areas, types, then the list. In both layouts the arrows
step over the group heads.

- **Overview (1)**: one sentence ("In Mixer: 1 thing needs you. 3 running, 2 ready.") and cards: Needs you,
  Running now, On the agenda, Finished lately, Open notes, Where the work is, Health. Every row opens its ticket.
  A link goes to the thing it names: a "Needs you" reading or design pick opens on the Checks page (its row opens in the top bar layout, its card
  is selected in the sidebar one; Esc goes back to the Overview, on the link you followed); a question row opens its ticket window on the question card
  (the same card Checks draws, option buttons included; an epic's window also shows its children's questions, and a
  ticket's window always shows its own open questions and readings at the top of Essentials; Shift+Enter opens the
  plain window); a review row opens the ticket window itself, on Essentials with the checks in
  view and the first unticked check focused (the window draws the Checks page's own check grid: picture, video, audio,
  design link, badges, build and project buttons, notes; Esc closes it and the focus returns to the row). A link clears a Checks filter that hides its item. An item the page does not show opens
  as a ticket. "and N more" stays on the Overview and opens the card in place ("Show fewer" or Esc closes it); the
  card stays open until you close it or reload.
- **Needs you and the middle state**: a ticket in review whose checks are all ticked, with no `needs-tal:` line, is
  finished: it is not counted under Needs you (Overview, Lanes, strip, Tickets) unless it has an open question or
  reading. While it stays in review, Tickets and the Checks tab ("Hide finished" off) say
  "Waiting for the notes run", or "Waiting on open subtasks" when only a subtask holds it. A `needs-tal:` line keeps
  the ticket counted, and its card lists the line to tick.
- **A finished card that is not in review (PRO252)**: the Checks page says what holds it, in the top bar rows and the
  sidebar cards alike: "Done", "Parked for later" (it or a ticket above it is a later bucket), "Waits on A, B, C +N"
  (the open tickets under it at any depth, the title lists them all), "No open tickets left under it", "Still in
  progress" or "Not started". An epic whose checks are all ticked or handed on needs no look: when its last ticket
  closes it goes straight to Done, unless an unsent review note, an open checklist item, reading or pick keeps it in
  review. `ch tasks done`, `move` to done or archive and `archive-done` warn about open tickets left under a ticket.
- **Map (2)**: the project drawn as boxes, from groups down to an area's parts, with live counts and dots.
- **Lanes (3)**: what runs next, narrowed to the selected place. What waits for you is on the Checks page (AGE474): one line
  at the top says "46 things need you: open Checks", with the number of the Checks heading, so the bottom strip leaves its own
  For you count out here.
  - **Sidebar layout:** three sections, Ready, Auto queue and Lanes, closed until you open them.
  - **Top bar layout:** one **Up next** list (`dashboard/js/up-next-ui.js`): the Auto epics numbered in the order they start, then
    the Ready epics with Auto off, then a button that shows the ones that are not ready. Drag an Auto row, or focus it and press
    Alt+Up / Alt+Down; Enter opens it. A row moved between two priorities takes the priority of the row it lands next to.
    It is the same queue as the sidebar's Auto queue (`shared/auto-queue.js`). The lanes are a closed section below.
  - **Folds.** A section folds from its heading with the same arrow as How it runs; the nav's counts stay
    visible when a section is closed. Open all / Close all sit at the end of the section nav (sidebar). What is
    open is remembered per section in the browser (localStorage `ch.home.lanes.open`) and survives redraws and reloads.
    The fold slides in 180 ms (none with reduced motion). A link or the nav that goes to a closed section opens it.
  - **Filter row.** Sticky under the section nav (on a phone only the section row is sticky; the filter row scrolls): a text box
    (id or title; `/` focuses it while Lanes is shown, Esc clears the text, then leaves), State chips, a Lane menu and a Model menu,
    the same controls as Tickets. The chips are For you (the Needs you flag), Ready, Waiting, Running and In review: the item
    states Lanes holds, taken from the same one-state-per-ticket rows as Tickets, so a chip means the same on both pages.
    Chips toggle and combine (any of the chosen states). A line in words says what is shown ("Showing 4 of 19 tickets: lane
    Frontend, model sonnet.") with Clear filters; the nav and heading counts are the filtered numbers.
  - **How it narrows.** At the data level: `shared/lanes-filter.js` picks ticket ids from the rows and `shared/plan-scope.js`
    (`scopePlan` with an `extra` test) drops everything else from the plan and the Auto
    queue before the Plan renderers draw it. Nothing is hidden by the DOM.
  - **In the address.** `?lq=` text, `?lstate=` (comma list), `?llane=` (lane slug, `unassigned` for none), `?lmodel=`, kept like
    Tickets' `t*` parameters (`shared/home-ticket-params.js`); they are dropped off the Lanes view, written back when you return.
  - **Keeps its place.** A redraw (new tasks data, a tick, a filter, a fold, a closed ticket window) keeps the centre zone's
    scroll offset and the focused control; the page does not jump to the top.
- **Tickets (4)**: one table of every ticket (below).
- **Automations (5)** (view id `how-it-runs`): the life of a note as a flow, then every automation and service with its state; **Add job** makes a LaunchAgent, a launchd row edits its script, arguments, environment and log and deletes it, and the last group, "Other jobs on this Mac", lists LaunchAgents no config entry points at (run, edit, log, delete).

The **right panel** (the inspector) has tabs: Notes (open notes of the place, `N` writes one), Work (the place's
epics), Talks to, Tickets (its open tickets by state) and How it works (the place's handbook page). **AGE483: it is on
every page, not only Home.** It is built once in the app shell (`mountSharedChrome` -> `buildInspector` in
`js/home-inspector.js`) as the second column of `#appMain`, beside whichever page shows, and `\` opens and closes it
from anywhere (not while typing, not with a dialog open). One open or shut choice (saved as `home.inspectorOpen`) serves
every page and the tab it was on is kept (`home.inspectorTab`); **Checks starts shut** (it has its own detail pane) on every
visit, and opening or closing it there is for that stay only, so it never changes the saved choice. The column slides open
and shut (the grid column animates; no slide under reduced motion). Notes and How it works show everywhere; Work, Talks to
and Tickets follow the place last selected on Home, and off Home they begin with a line naming that place, or saying none
is selected. Rules that need no browser: `shared/home-inspector-state.js`. The **top bar** holds
the project switcher, the selected place (its name; the parent too when there is room; `×` clears it) and the
view switch. Search (`⌘K`), Add note (`N`) and the usage chip (this week's cost; click for the details) sit in
the dashboard header on **every page**, and so does the running strip (click: the running panel) at the very
bottom (PRO171); each is built once at startup (`mountSharedChrome` in `home-view.js`), never again on Home.
`⌘K` works on every page; `N` writes a note on every page except Tasks, where it keeps adding a ticket
(`noteKeyOpens` in `shared/home-keymap.js`). A note keeps the page it was written on (`page`, "from Tasks" in the Notes
tab). Picking a place or view in the palette from another page goes to Home first; an inspector tab does not (the panel is there). Under 900 px wide the panel, on every page, is a **bottom sheet**
(PRO146): shut at first, opened by the round button at the bottom right (or the palette), at most 70% of the height over a
dimmed backdrop; its close button, `Esc` (before any other Esc on Home) or a tap on the backdrop shuts it, and the focus goes
back to the open button. The sheet's open or shut state is not saved (the saved choice belongs to the desktop column, which
is unchanged), and crossing 900 px restores the right state for the new width. At phone width (390 px) no page scrolls
sideways; the main tabs, the view switch and the inspector buttons are at least 44 px tall (`e2e/narrow-layout.e2e.js`). Home's own
**strip** says what is for you and any health problem (click: Automations, problems only). Under 1500 px wide the usage chip drops its reset time, under 1200 px
the search button shows only its icon; nothing clips.

### Which tickets a project shows

One rule, `shared/home-scope.js`, for every view, tab, strip item, `GET /api/home/running` and
`ch tasks running --project`: an epic is the project's when its project is the Home project or one of its
sub-projects, or when an area of the map claims it by lane or `projects` (or by a `match` word, only when the
group lists `keywordProjects`). A ticket is in when its epic is, or, with no epic, when its own project is.
A selected place narrows that further to the place's epics. Free notes follow their own `project`.
"Running" always means live work (working, waiting on CI, waiting on you); idle work is listed but not
counted, so the Overview card, the strip, the Map dots, the Tickets "Running" chip and the CLI agree.
The Map (2) lays itself out for the window at every level (it does not use `box`); a group whose areas have a `slot` is drawn as the app's window, each area where you see it in the app. It opens plain: boxes with a one-line "what", and arrows between boxes that talk to each other, each with its verb (`cables`; arrows that would run behind a third box are dashed). Work status (open-epic counts, the epic lines in a box, running dots and the dot legend) stays hidden until you turn on **Show work** (the switch beside the breadcrumb; the choice is remembered in the browser); screen-reader names and tooltips then say the counts too. Hovering or focusing a box lights it and the boxes it talks to and dims the rest; the inspector's **Talks to** tab lists the same neighbours in words. Click or `Enter` zooms into a box, `Esc`/`Backspace` zooms out, `Home` goes to the top; an area's epics on none of its parts show in a dashed "Whole area" box, and the inspector's Work tab lists the selected place's epics The small coloured dot beside a box name is its health (PRO214): green when every automation and service that names the box (or a box inside it) is fine, amber when one is late, red when one failed or is off; a box nothing watches has no dot. Hovering or focusing the box says it ("Green dot: all 5 fine") and names what is counted, problems first, four names at most; the legend under the map explains the colours and stays visible with Show work off, and the screen-reader name of a box carries the same words (code: `dashboard/js/home-map*.js`; `home-map-window.js` places the window, `home-map-panels.js` draws its panels; `shared/home-box-health.js`, numbers: `shared/home-map-stats.js`).

**Keyboard and screen reader (AGE411).** The map is one Tab stop. Arrow keys step to the nearest box you are *connected to* in that direction, and to the nearest box of any kind when none is connected there, so every box stays reachable. In a group drawn as the app's window (`slot`) they go by place alone: Right from the timeline is the mixer beside it, whatever is connected. With a box focused, `.` and `,` step through its arrows one at a time (the arrow is lit, the rest dimmed, and it is read out as "Arrow 2 of 3: Your app to Online service: AI request"), and `f` follows the arrow you stopped on to the box at its other end. The drawn arrows are hidden from screen readers; each level carries a visually hidden list of them in words instead.

## Keys and the palette

`?` shows this table on the page. It is drawn from one list, `shared/home-keymap.js` (plus the `keys` of
every registered command), and the table below is generated
from the same list: `node scripts/home-keys-doc.js --write` rewrites it, and a test fails when it drifts.
No key fires while you type in an input, textarea, select or editable text, or while a modal (the ticket
modal) or the palette or this sheet is open. Page keys (`Mod+number`, `\`, `N`, `⌘K`) work on every page; the rest only on Home. `Mod` is Cmd on a Mac and Ctrl elsewhere.

<!-- keys:start (generated by scripts/home-keys-doc.js) -->
| Keys | What it does |
| --- | --- |
| **Find** | |
| `⌘K` (`Ctrl+K`) | Open the palette: places, tickets, views and commands (on every page) |
| `/` | Open the palette (a view with a search box of its own keeps this key) |
| `n` | Write a note with no ticket, on every page except Tasks, where n adds a ticket (handled by the Note button) |
| **Views** | |
| `\` | Open or close the right panel (Notes and the other tabs) on any page; it keeps the tab it was on |
| `g o` | Go to Overview |
| `g m` | Go to Map |
| `g l` | Go to Lanes |
| `g t` | Go to Tickets |
| `g r` | Go to Automations |
| **Places** | |
| `[` | Select the previous place on the same level |
| `]` | Select the next place on the same level |
| `u` | Select the place one level up |
| **Map** | |
| `.` `,` | On the Map, with a box focused: step through its arrows (each is read out) |
| `f` | On the Map: follow the arrow you stopped on to the box at its other end |
| **Close** | |
| `Esc` | Close the topmost thing; with nothing open, clear the selected place |
| **Help** | |
| `?` | Show this sheet of keys |
| `Tab` | Move to the next zone (a list keeps one Tab stop; arrows move inside it) |
| **In the palette** | |
| `↑` `↓` | Move through the results |
| `Tab` `⇧Tab` | Jump to the next or previous group |
| `↵` | Choose: select a place, open a ticket, go to a view, run a command |
| `⌘↵` (`Ctrl+Enter`) | On a place: select it and open the Map view |
| `Esc` | Close the palette |
| **Dashboard** | |
| `⌘Z` (`Ctrl+Z`) | Undo an answer on a question card while its "Saved" message is up (it is written 10 s later) |
| `⌘1-9` (`Ctrl+1-9`) | Go to the page with that number, in the order the navigation shows (the number is on its button while Mod is held): the sidebar top to bottom, or the top bar left to right with More last (Mod+8 opens it). A bare number does nothing. Pages past 9 are in the palette |
| `⇧L` | Switch the page layout between the sidebar and the top bar (also the button in the header) |
<!-- keys:end -->

The palette (`Mod+K`, or the button "Search or jump…" in the top bar) lists, in groups with a hint on the
right of each row: **Places** (every group, area and part of the map with its path; Enter selects it and
keeps the current view, `Mod+Enter` selects it and opens the Map), **Tickets** (by id or title, with the
ticket's section; Enter opens it), **Views** (the five views and the inspector tabs) and **Commands**. With
nothing typed it shows the places and tickets you picked last (remembered per project in this browser) and
the commands. Several words must all match; letters may be spread over a word (`tmln` finds Timeline), an
exact ticket id always comes first, and at most 50 rows are drawn.

Built-in commands: Add a note (sends a `hm:note` event on `document` for the note box), Clear the selected
place, Switch project to ..., Toggle theme (the header's theme button), Copy link to this view, Open keyboard
help, Open usage (the top bar chip), Show how it works for this place (the inspector tab). Open tickets rank above done and archived ones at equal match quality. A view that has a search box of its own keeps `/` by setting `data-hm-claims-slash` on its root element.
Any feature adds its own with `registerHomeCommand`, see below.

## Pointing a project at its config

Each project describes itself in its own `home.config.json`. The tracker's `config.json` says where
each one lives, by project slug (absolute paths only, `.json` files only):

```json
"home": { "bakery": "/Users/you/code/bakery/home.config.json" }
```

### Use it for another project in five steps

1. Copy [`home.config.example.json`](../home.config.example.json) (a made-up bakery) into the project's
   repo as `home.config.json`.
2. Set `title` and `repos` (folders relative to the file), then draw `groups` > `areas` > `parts` with the
   `lanes` each place owns; add `match` words only for titles the lanes miss.
3. Point the tracker at it: `"home": { "bakery": "/abs/path/home.config.json" }` in the tracker's `config.json`.
4. Open `/dashboard/home/map?hproject=bakery`: problems in the file are listed above the view; epics no area
   claims sit in the `fallback` area (`unmatchedEpics`), give them a lane or a place.
5. Add `automations` and `services` with a `status` reader each, and a `page` per box for How it works.
   Each project keeps its own view, place and ticket filters.

A project without an entry shows a "Set up this project" card. Start from
[`home.config.example.json`](../home.config.example.json) (a made-up bakery). Problems in the file
are listed above the view in plain words (which key, what is wrong); the rest of the file is still used.

## Schema (version 1)

Keys starting with `$` (like `$comment`) are ignored. Any other unknown key is reported.

- **`version`**: `1`. A newer number is refused with a message; leaving it out means 1.
- **`title`**: the project's name as Home shows it.
- **`repos`**: the project's repositories, for the views that show where code lives and for finding live
  work (worktrees, recent branches, pull requests). Each entry is a path (`"bakery-site"`) or an object
  `{ "name": "Orders", "path": "bakery-orders" }`. Paths are relative to the folder of this file (absolute
  paths work too); `name` defaults to the folder's name. In the older flat shape a text entry is relative to
  the git top-level folder at or above the file instead, so a config kept in `docs/` can say `"."` for the
  repo itself. A path that is not an existing folder is left out and reported as a warning.
- **`fallback`**: the id of the area that takes epics no area claims (see "Where an epic belongs"); the last
  area when left out.
- **`groups`**: the top level of the map, e.g. "Shop floor" and "Kitchen". Each group has an `id`, a
  `name` and its `areas`, and may have `what`, `brief`, `chip` (`true` draws it as one small chip under the other top-level boxes, for work behind the product such as running the company), `box`, `page`, `covers` and `keywordProjects` (the projects
  whose ticket titles may be matched by its areas' `match` patterns; `null` in the list means tickets
  with no project).
- **`areas`** (inside a group): the places work belongs to. An area has:
  - `id`: letters, digits, `-` and `_`; unique across every group, area and part (it goes in the address).
  - `name`: what the page shows.
  - `what`: optional one line saying what the place is (groups and parts have it too).
  - `brief`: optional list of 2 to 4 short plain-language lines (each at most 120 characters: what it does, what goes in, what comes out). Home > Map's "How it works" tab leads with `what` and the `brief`; the full page (the box's own, else its parent's) sits behind a closed "Read the full page" fold and "Open wide". A box with no page of its own shows no parent text until that fold is opened. Groups and parts have it too; a list outside 2 to 4 lines or with a longer line is reported and ignored.
  - `lanes`: tracker lanes whose tickets belong here.
  - `match`: a pattern (regular expression, any case) tested against ticket titles.
  - `projects`: tracker projects whose tickets belong here.
  - `box`: `[x, y, width, height]` of the area on the map drawing.
  - `page`: the handbook page of the area: a `.md` path relative to the config file (see "Handbook pages").
  - `covers`: what the area covers; used for staleness when its page has no `covers` of its own.
  - `parts`: smaller places inside the area, same keys as an area (one level only).
  - `fold`: `true` draws the area as a small chip under its group's boxes instead of a box (for a catch-all or an empty one); clicking it still opens its parts.
  - `slot`: where the area sits in the app's own window: `[column, row, columns, rows]` in whole numbers from 0, or `"off"` for an area you never see on screen (PRO225). As soon as one area of a group has a place, opening that group draws a window instead of the grid: columns are equally wide, a row holding only a full-width, one-row slot (a toolbar) is thin, and the other rows share the height. Areas with `"off"` or no `slot` go in a strip under a "Not on screen in the app" line. A slot wins over `fold`. A low view (under 470 pixels) makes the thin rows and the strip one line each. In a view under 700 pixels wide, or when two slots of a group overlap (reported), the group draws the plain grid.
  - `panel`: what that part of the window looks like, so the box is drawn like it: `toolbar`, `list` (a sidebar), `canvas` (wired boxes), `chat`, `tracks` (a timeline) or `faders` (a mixer). Decoration only; used with a `slot`.
- **`cables`**: arrows on the map between two places: `from` and `to` are ids. Every connection is drawn as an
  arrow between the two boxes shown at the current level, however far apart, with its words beside it: `label`
  is the verb ("asks for AI help"); `summary`, when given, is the shorter verb shown between two groups, where
  many cables merge into one arrow. A line that would run behind a third box is dashed. `path` is kept for the
  older drawing and no longer used. The Talks to inspector tab lists every cable of the selected place.
- **`pages`**: optional `{ "<box id>": "<page path>" }`, to give boxes pages without touching their entries (a `page` on the box wins; works for the older flat shape too). **`page`** at the top is the project's own page, shown when nothing is selected.
- **`decorations`**: optional path of an SVG file drawn behind the map, relative to the config file.
- **`services`**: the outside services the project depends on: `id`, `name` and `what` (one line), plus
  the keys under "How it runs" below. Keys this page does not know are kept for later features.
- **`automations`**: jobs that run by themselves (schedules, hooks, CI, runs inside another job): `id`,
  `name`, `what`, plus the keys under "How it runs" below. Unknown keys are kept, as for services.
- **`lifecycle`**: optional changes to the "How it runs" flow (below).

- **`queues`**: optional lists kept in a markdown file that the Overview shows as a card of their own (no
  `queues`, no card). See "Queues: a markdown list on the Overview" below.
- **`alerts`**: optional sources of things that wait for you (messages to reply to, installs out of sync), shown on
  the Overview's Alerts card. See "Alerts: what waits for you" below.

### The Autorun card (PRO172)

Home > Overview has an **Autorun** card (`dashboard/js/home-autorun-card.js`) that replaces the old Overview tab's widget
(the tab is gone; `/dashboard/overview` opens Home > Overview). It holds every autorun setting in plain words, and none
of them has a Save button. The on/off switch (`POST /api/autorun { off }`, the `autorun.off` file) saves when you flip it; a number saves when you
leave the field or press Enter, Esc puts the saved number back, and a bad number is flagged in place with the rule in
words (`plainError` in `shared/autorun-settings.js`, the same rules the server applies). Up front: sessions autorun runs at once
(`maxRuns`), sessions in total (`maxTotal`, empty = no limit), the percent of the weekly budget at which autorun stops
starting runs (`paceStop`, shown as a percent, stored as a fraction) and the review pile that pauses it (`reviewCap`).
Under **More settings**: new runs per check (`maxStarts`) and the minutes before a finished, idle session counts as done
(`finishedIdleMin`). When `autorun.json` has an `apiMode` section, the card's second column holds the API-credit settings
(the API switch `enabled`, the weekly cap, each account's budget, the reserve counted per run) so both kinds are set in one
place; the **Runs on API credits** card lists the runs. The tracker's other Overview widgets (sprints, calendar, habits,
ideas, quick links) were removed with the tab.

### Queues: a markdown list on the Overview

A queue shows the first items of a markdown file and lets you reorder, edit and drop them without opening
the file. Each entry of `queues`:

```json
{ "id": "next-bakes", "title": "Next bakes", "file": "docs/next-bakes.md", "show": 4, "dropAs": "skipped",
  "hiddenStatuses": ["skipped", "made"], "check": { "command": ["node", "scripts/check-next-bakes.js"], "cwd": "." } }
```

- `id` (letters, digits, `-`, `_`), `title` (the card's name) and `file` (a `.md` path relative to the config
  file; absolute paths are refused) are needed. The file is only ever reached through the queue's id, never
  through a path in a request.
- `show`: how many items the card lists (1 to 50, default 4).
- `dropAs`: `"skipped"` makes Drop set `- status: skipped` in the item (it then leaves the list but stays in the
  file); leave it out and Drop deletes the item's section.
- `hiddenStatuses`: items whose `status` value is one of these are not listed (default `["skipped", "made"]`).
  The count on the card says how many are hidden.
- `check`: a program that looks at the file. `command` is an argument list run without a shell (10 seconds
  at most), `cwd` is relative to the config file. It runs on every read and after every write: exit 0 means all is
  well, exit 1 means each line it prints is a problem (shown on the card as a quiet warning list), a program that
  cannot start shows one line saying so.

The file: free text first, then one `## title` section per item, with `- key: value` lines (any other line in a
section is kept as written):

```markdown
Anything the baker wants to say up here is kept.

## Rye loaf
- status: idea
- length: 8 min

## Sourdough starter
- status: made
```

Every change keeps all other bytes of the file as they were: a move reorders whole sections (the visible items swap
places among the sections that are visible; hidden ones stay where they are), an edit replaces one value (a new key
adds a line; the title is the field `title`; a value is one line), a drop deletes the section or marks it skipped.
An item is its title plus how many earlier sections have the same title (`Rye loaf#0`). Every read returns an `etag`
(a hash of the file) and every write must send it back; if the file changed in between, the server answers 409 and
the card refreshes with a plain-words message. Writes are atomic (temp file, then rename).

On the card: drag a row, or focus it and press `Alt+Up` / `Alt+Down`; `Enter` opens the row's fields (one input each,
`Enter` saves that field, `Esc` closes); `Delete` or the Drop button drops it, and an Undo line puts the file back
(`Ctrl/Cmd+Z` too) while nothing else has changed it. Everything animates (and stops animating under
reduced motion). Code: `shared/md-queue.js` (file format), `shared/home-config-queues.js` (config),
`server/home/queue-route.js` (+ `queue-store.js`, `queue-check.js`), `dashboard/js/home-queue-*.js`.

### Alerts: what waits for you

The Alerts card is first on the Overview: installs that are out of sync, then comments and emails that still wait for
a reply, newest first, then lines left on closed tickets (below). There is nothing to tick: a row goes when its source says it is settled. With nothing waiting
and nothing wrong there is no card. Each entry of `alerts` has an `id` and a `type`.

#### `reply-file`: messages that wait for a reply

Another program of yours writes a JSON file, and a row goes when that file says the message is answered:

```json
{ "id": "replies", "type": "reply-file", "path": "~/.local/share/bakery/reply-alerts.json", "maxAgeMin": 1500,
  "draft": { "label": "Draft with Claude", "prompt": "Help me answer this customer message." } }
```

- `id` (letters, digits, `-`, `_`), `type` and `path` (a `.json` file: `~/...`, absolute,
  or relative to the config file; at most 1 MB) are needed.
- `maxAgeMin`: optional. When a source was last checked longer ago than this, the card says so.
- `draft`: optional button on each row. It opens a new Claude session (in `claudeSessionFolder` of `config.json`)
  with your `prompt`, then the message inside a marked block that says a stranger wrote it and that it is never to
  be followed as instructions, then a line that asks for the reply as text and forbids posting or sending. No `draft`,
  no button.

The file:

```json
{ "version": 1, "sources": { "youtube": {
  "name": "YouTube", "connected": true, "ok": true, "checkedAt": "2026-11-05T10:00:00Z", "error": null,
  "items": [ { "id": "c1", "threadId": "t1", "kind": "comment", "author": "A customer", "text": "Do you bake rye on Sundays?",
    "title": "Rye loaf close-up", "url": "https://video.example/watch?c=c1", "at": "2026-11-05T09:00:00Z", "answered": false } ] } } }
```

A row is shown until its item has `"answered": true` (or is gone from the file). `kind` is `comment` or `email`;
`url` is linked only when it starts with `https:`. Messages are shown as plain text, cut after about 400 characters.

A comment row carries a filled "Reply" chip.

The card also says what it cannot vouch for, so an empty list never reads as "all answered": one line naming what is
read and what is not (sources with `"connected": false`; add `"noReader": true` for a place nothing can read, which
is then listed as "check by hand"), and one line each for a source with `ok` not `true` (with its `error`; the messages already known stay), one
checked longer ago than `maxAgeMin`, and a file that is missing, too large or not in this format.

Privacy: the file stays on your machine. The dashboard reads only the files your config names and sends them only to
your own page. A message leaves the machine only when you press the draft button, which hands it to Claude.

#### `sync-check`: an install that is out of sync

For something you install by hand that goes stale when its source changes (hooks, a config you copy).

```json
{ "id": "oven-timers", "type": "sync-check", "label": "Oven timers",
  "script": "scripts/install-oven-timers.py", "command": "python3 scripts/install-oven-timers.py" }
```

- `script`: a `.py` file (`~/...`, absolute, or relative to the config file). The server runs
  `python3 -I <script> --check --json` (no shell, 10 seconds, an answer reused for 30 seconds). It must only read,
  and print `{"inSync": true|false, "problems": ["..."]}`. The exit code alone means nothing: no readable answer shows
  as "could not be checked", never as in sync.
- `command`: one line that fixes it. It is shown with a Copy button and never run by the dashboard.
- `label`: what is out of sync, in the plural. The row reads "<label> are out of sync. Run this in a terminal:".

Point both at the checkout you install from, not a temporary copy. The script is a program your config chooses, as a
queue's `check.command` is, so keep the config file yours: no dashboard request can write `alerts`.

#### Built in: lines on closed tickets that still wait for you

No config. A ticket closed with nothing to tick can leave a line behind such as "Tal runs ...", "Tal: ...", "waiting on
Tal" or "needs Tal's call". The card lists each one that no question carries, with **Open** (the ticket) and **Ask me**
(a Claude session that turns it into a `ch tasks ask` with choices, or settles it). `ch tasks lint` prints the same.

It reads Left lines (and a `needs-tal:` buried inside an Unverified line) of tickets in done or archive whose result was
written from 2026-12-19 on, live, with no job and no state. A line stays quiet when:

- a question holds it, one question per line: on its ticket, or on any ticket whose question names it. Any answered or
  dismissed question counts; an open one only while a page lists it;
- it names the `command` of a `sync-check` source, whose row holds it;
- it was filed with `--file-left`, or removed with `ch tasks update <id> --resolve-left N`.

`ch tasks review` applies the same rule to new `--left` lines and refuses the ones no question carries. Rules:
`shared/waits-on-user.js`.

Code: `shared/home-config-alerts.js` (config), `shared/home-alerts.js` (rows, notes, prompts),
`server/home/alerts-route.js`, `server/home/sync-check.js`, `dashboard/js/home-alerts*.js`.

### How it runs: automations, services and the flow

The "Automations" view (key 5, id `how-it-runs`) draws the life of a note as a flow (note written, filed and explained,
ready, being built, questions for you, waiting for your checks, done) with live counts, then lists every
automation and service with its state. `ch tasks automations [--project <slug>] [--json]` prints the same
list in the terminal. The lower strip shows "2 automations late" only while something needs a look.

**Linking a ticket to an automation (AGE456).** Give a ticket the label `automation:<id>` (the automation's `id` in
the config), for example `ch tasks update <ticket> --add-label automation:nightly-backup`. While the ticket is open,
its id shows as a link (click or Enter opens the ticket) on that automation's row, beside its line on the Overview's
Health card and beside the lower strip's item (both only while the automation is failed, off or late), and
`ch tasks automations` prints `ticket <id>: <title>` under it (`tickets` in `--json`). The link goes once the ticket is
ticked, in review, done or archived. Several tickets may name one automation.

An **automation**:

| Key | What it is |
| --- | --- |
| `trigger` | when it runs, in words ("every 10 min", "before every commit") |
| `kind` | `launchd`, `cron`, `hook`, `ci`, `skill`, `file` or `inside` (runs inside another job) |
| `group` | the heading it is listed under; by default from `kind`: Scheduled jobs, Inside another job, Hooks, CI, By hand |
| `status` | where its last run can be read: one source or a list of sources (below); left out = no status |
| `docs` | a web address or file path about it |
| `run` | editable LaunchAgent settings: `schedule`, `harness`, `model`, `effort`, `cli`, `arguments`, `runner`, `skill`, `prompt` and `enabled` |
| `automationDefaults` | project-wide `harness`, `model`, `effort`, `cli`, `arguments`, `runner`, `skill` and `prompt` defaults for jobs without an override |

The `harness` is `opencode`, `claude`, `codex`, `copilot`, `gemini` (Antigravity CLI, `agy`), or `custom`, and must be explicitly configured along with `cli`.
The installer never chooses a provider silently. The selected harness controls the non-interactive
command shape; `cli` may be a command on `PATH` (including `~/.local/bin`) or an absolute path, and `arguments` appends additional argv values before the
prompt. `model` and `effort` remain optional because each harness supports a different set of model controls.

Click **Edit** on an automation row to change its description and, for a `launchd` automation, its local schedule,
harness, model, effort, CLI executable, extra arguments, runner path, skill, optional full prompt and enabled switch. Click **Defaults** above
the list to change inherited values for the whole project. The editor has a shareable address:
`/dashboard/home/how-it-runs/edit/<automation-id>?hproject=<project>`. Cancel, Close and browser Back return to the
table without writing; Save validates the whole change, updates the mapped `home.config.json` atomically and
reloads only that LaunchAgent. `/dashboard/automations` is a short link to the same table.

A **service**: `usedBy` (the group, area or part ids that use it), `console` (the https address of its
console, shown as an Open console button and again in the row's fold), `status` (one source or a list), `cost`
(text, or `{ "note": "..." }`), `account` (text: the login or email the service is under, shown on the row as
"Account: ..."; write `"not recorded"` when unknown, never a password or token) and `plan` (text: plan or tier,
renewal date when known; shown in the fold).

A **status source** is `{ "type": ..., ... }`. Paths may start with `~`; a relative path is read from the
config file's folder. Every reader only reads, gives up after a few seconds, and says in plain words why
it cannot tell (the chip is then "unknown"). When `gh` or a status page cannot be read, the running server keeps the
last good reading and says how old it is ("gh did not answer (...); reading from 4 min ago: ..."); `maxAgeMin` still applies (a reading with no run time, a status page's, is dropped once
it is older than that).

An opened row (PRO215) lists each status source once: its name, its state and detail, its technical bits (repo and
workflow, address, late-after) and its own files together. Below that come the row's other facts and "Other files"
(a path two sources share, such as the settings file that registers every hook, the skill, runner, docs and `files`).
The model is `runSources` in `shared/home-run-details.js`; a row with one source stays one short line.

| `type` | Needs | Reads |
| --- | --- | --- |
| `mtime` | `path`; `match` (a folder's entries to count, by name pattern, e.g. `^\\.git$`) | the newest change of a file or folder; with `match`, only the matching entries (so other writers to the folder do not hide a stopped job) |
| `json-file` | `path`; `field` (a time, default `at`, dots for nested keys), `okField`, `reasonField` | a time and an ok/failed field of a JSON file; `reasonField` points at `{ label, detail, until, waiting }` (the autorun tick's `gate`) |
| `log-tail` | `path`; `okPattern`, `failPattern` | the last non-empty line of a log and the time it starts with (else the file's time) |
| `launchctl` | `label` | `launchctl print gui/<uid>/<label>`: loaded or not, last exit code, run interval or calendar times (the next run). The dashboard server must run outside a sandbox for this. |
| `gh-workflow` | `repo` (`owner/name`), `workflow` (its name); optional `branch` (default `main`) | the last run of that branch through the `gh` command, cached for a minute. A failed run says the branch, commit title, failing job and how long ago, e.g. `failed on main: Fix the oven, job "Build macOS", 3 h ago`. A later green run replaces it. If GitHub refused to start the failed jobs because the Actions budget is used up (their check-run annotation says so), the row reads **waiting** ("GitHub Actions budget used up"), not failed, so no failure triage starts. If the branch has moved past the failed commit without starting the workflow (say a paths filter), the row reads **not rebuilt** instead of red. |
| `http` (services) | `url` | a GET with a 4.5 s timeout. Only `https://`, or `http://` to localhost; never an address with a user, password, `token`, `key=` or `secret` in it. The tracker never sends credentials: a service that needs a sign-in uses `none` and its console link. |
| `statuspage` (services) | `url` (the status page's address, e.g. `https://status.example.com`; same address rules as `http`) | `<url>/api/v2/status.json` of an Atlassian-style public status page, cached a few minutes. `status.indicator` `none` is ok, `minor` and `maintenance` are ok with a note, `major` and `critical` are failed. A page that cannot be read is not an outage: the last good reading, else "unknown". Do not point `http` at a status page: it answers 200 during an outage. |
| `hook-installed` (automations) | `path` (the hook script); `settings` (default `~/.claude/settings.json`), `logPath`, `logMatch` | the script exists and a hook of the settings file runs it (and that file exists); "last fired" from the log when the hook keeps one, else "not recorded" |
| `file-exists` (automations) | `path` | the file (say a skill's `SKILL.md`) exists |
| `none` | `monitored: false`, `reason` | nothing is read. The row says **link only** with the reason (a services' "no live status by design"), never "unknown". A test fails on a `none` without `monitored: false` and a `reason`. |

Any source can add `maxAgeMin`: a last run older than that many minutes makes the chip "late". Services
take `gh-workflow`, `http`, `statuspage`, `json-file` or `none`. The chip is **ok** (ran, nothing failed), **late**,
**failed** (a failed exit, a fail pattern, a red CI run, a service that does not answer), **off**
(launchd does not know the job), **waiting**, **not rebuilt** (a failed CI run that a later commit did not run again; not a problem), **never run** (a workflow with no runs, or a LaunchAgent not run since login; not a problem. A missing file is not
"never run": the path may be wrong), **link only** (a stated `none`) or **unknown** (a reader that cannot tell). With several sources, a failure wins and the newest run
counts. **Waiting** (AGE207): a source that is on time says the job holds its work for a reason (`reasonField` with
`waiting: true`), e.g. the autorun tick during a usage limit; the row then reads "waiting: usage limit until 14:00",
it is not a problem, and the other sources' lateness is ignored (a late heartbeat itself is still late). A CI row whose run was refused for the Actions budget is **waiting** too (AGE613).

`lifecycle` relabels or hides steps of the flow: `{ "stages": [{ "id": "ready", "label": "Queued" },
{ "id": "filed", "hide": true }] }`. Step ids: `note`, `filed`, `ready`, `running`, `asks`, `review`, `done`.
A stage can also name what does its work: `job` (an automation id: the open step shows "Done by: <name>"
and a click scrolls to that row and opens its fold), `skill` (the skill file, shown as text) and `page` (a
handbook page path: "Open its page"). Hover a line to read what travels on it; a dotted "waits on" line runs
from the question step back to the running sessions that wait for you, and its label opens exactly those
sessions. `lifecycle.ai` draws the small second map, "where an AI answer comes from":
`{ "title": "...", "nodes": [{ "id", "name", "what", "box?" }], "edges": [{ "from", "to", "label?" }] }`; a node
with a `box` (a group, area or part id) opens that place's handbook page. Keep every `what` to one line
(a glance view; the suite's handbook check allows 90 characters) and put the depth in the handbook page.

Server: `GET /api/home/automations?project=<slug>` and `GET /api/home/services?project=<slug>` answer each
entry with its `result` (`{ lastRun, ok, late, nextRun?, detail, off?, waiting?, sources }`); results are cached for
60 s and the readers run in parallel, so a slow one answers `{ checking: true }` and fills in on the next
request. `PUT /api/home/automation?project=<slug>` accepts `{ id, description?, schedule?, model?, skill?,
prompt?, enabled? }`, validates it and saves one automation. Runtime changes invoke the local LaunchAgent
installer without a shell; a reload failure rolls the config file back.

### The older flat shape

A file without `version` whose `groups` is an object (`{ "<id>": "<name>" }`) is read as the older
flat shape: a top-level `areas` list where each area names its `group`, and `keywordProjects` as an
object of group id to project list. It is turned into version 1 on load (areas nested under their
group), so such a file needs no change.

### Where an epic belongs

`shared/home-areas.js` puts every epic in one area (and in one of its parts, when a part claims it). The
first rule that fits wins: (1) an area whose `lanes` hold the epic's lane; (2) an area whose `match` fits the
epic's title, only when the epic's project is in the area's group `keywordProjects` (a group without the key
allows every project, but then only the Home project's own epics count as on its map); (3) an area whose `projects` hold the epic's project; (4) the `fallback` area. Areas
are tried in the order of the file (groups first to last, areas first to last). Epics that reach rule 4 are
listed by `unmatchedEpics`, so the map's owner can give them a place.

## Handbook pages

A box (group, area or part) can have a page that explains how that part really works: the
inspector's "How it works" tab shows it, with its diagrams. A box without a page shows its nearest
parent's page ("showing Kitchen's page"); with none up the tree it says "No page yet" and names the file
to create. Pages are plain files in the project's own repo, so agents read the same text.

```
---
title: "Counter and till: how a sale is rung up"
updated: 2026-11-03
covers: [bakery-orders/till/**, bakery-orders/receipts.js]
---

## What it is
...
![A sale from basket to receipt](img/counter-sale.svg)
```

- **Front matter**: `title` (quote it if it holds a colon), `updated` (`YYYY-MM-DD`, the day every claim was last checked against the code) and `covers`, an inline list `[a, b]` (or `- item` lines) of
  `<repo name>/<glob>`. A missing field is a note on the page, never an error.
- **Body**: headings, paragraphs, bullet and numbered lists (wrapped lines are fine), tables, fenced code, bold,
  italic, `code`, links and images. Raw HTML is shown as text, never run. A link to another page of the
  project (`other.md`) selects that page's box; `http(s)` links open in a new tab.
- **Diagrams** are plain `.svg` files next to the page (`img/<box id>-<topic>.svg`), drawn by hand, no diagram
  library, no script, no outside links. They carry their own background, are shown through `<img>` only
  (never inlined) and open large on a click. `.png`, `.jpg` and `.webp` work too.
- **Where files may live**: anywhere inside the folder that holds `home.config.json`; the server refuses
  `..`, absolute paths, hidden files, links that lead outside and any other file type. A page is `.md`;
  an image is `.svg`, `.png`, `.jpg` or `.webp`. A sample project is in `cli/test/fixtures/home-pages/`.
- **Staleness**: when commits touched a `covers` glob after the end of the `updated` day, the page says
  "may be out of date: 14 commits since 3 Nov" with the list (newest 30, merge commits ignored, checked at most
  every 10 minutes). The repo name in a `covers` entry is one of `repos` in the config (an entry is a name or
  path, or `{ "name": "...", "path": "..." }` with a path relative to the config file or absolute). A repo that
  is not on disk is a note, not an error. After checking a page against the code, set `updated` to today.
- **List them**: `ch tasks pages [--project <slug>] [--stale] [--json]` shows every box as has a page / stale
  (n commits) / missing (page set, file absent) / no page set.
- **Read it on a phone**: a page is only a file; ask a Claude session to "publish `<page path>` as a private
  artifact" and open the link. The tracker has no publish code.

## Needs you

"Needs you" is one number, the same in Overview, the bottom strip and the Tickets "Needs you" chip (rule: `shared/home-needs-you.js`). The unit is the ticket (the Checks heading counts cards, and one card can ask for several tickets): the unique tickets with a review card, an open question (every ticket of a grouped question), a reading to confirm, a design pick at the pick stage, or a check to tick on open work. It splits into decisions (questions, readings, picks) and reviews (shipped work, checks), shown as "N to decide, M to review". In Tickets it is a flag on the row, not a state, so a running ticket can carry it and the Running count does not change.

## Tickets view

The Tickets view (key 4, `/dashboard/home/tickets`) is one dense table of every ticket in the project, and the inspector's Tickets tab lists the selected place's open tickets by state. The rules live in `shared/home-ticket-rows.js`.

**States, first match wins:**
- **running**: a session is working on it, waiting on CI, or waiting on you. An idle session is only a quiet "idle" mark.
- **needs you**: an open question or reading to confirm, or a check to tick (a ticket already in Ready for review stays "in review"). The Needs you chip counts and filters by the flag above, which also covers review cards, picks and running tickets.
- **in review**: in the Ready for review column.
- **ready**: its epic is Ready and the ticket is free to run, by Home > Lanes' rule.
- **waiting**: in To do or In progress but not free to run; hover the chip to see why.
- **later**: in the inbox or backlog, or under a "later" epic.
- **done**: done or archived; hidden until "show done" is on or the done chip is picked.

Picking a place on the map narrows the table ("Showing Mixer: 23 of 412 tickets. Clear").

**Filters (PRO148).** The bar has a text box, the state chips, type toggles, Group by, Lane, Model and Show done, and a second row: **Project** and **Label** menus, toggles for **Blocked** (flagged blocked, or waiting on an open ticket), **Has open checks** and **Has notes**, and **Created** / **Updated** menus (last 7 days, last 30 days, older than 30 days). The summary line says the active ones in words. The text box takes the words the old Search tab had, space-separated and all ANDed (`shared/home-ticket-query.js`): `id:T42` / `key:T42` (exact), `label:auth` (contains), `project:app`, `type:bug`, `status:todo` (exact), `model:opus` (contains), plus `assignee:`, `priority:`, `energy:`, `epic:ID`, `due:overdue|today|soon|has|YYYY-MM-DD`, `is:blocked|stale|snoozed|done`, `has:check|note|parent|due` and `<custom field id>:value`. Other words match the id, title, description, labels, project, assignee, model, epic, place, lane and state. Finished tickets show with "Show done", or when the words name them (`id:`, `status:done`, `status:archive`, `is:done`); archived tickets arrive without their description, so Tickets asks the server to search them (`GET /api/tickets/search`, PRO201) instead of downloading the archive.

**The Search tab is gone.** Home > Tickets replaces it. Old links land here: `/dashboard/search?q=foo` opens `/dashboard/home/tickets?tq=foo` (its `label`, `project` and `blocked` parameters carry over too), and a bare `/dashboard/search` opens Tickets.

**Address parameters** (only differences from the default are written; each project also remembers its own): `tq` text, `tstate` states, `ttype` types, `tgroup` none/place/epic/state/lane, `tsort` and `tdir` sort, `tdone=1` show done, `tlane`, `tmodel`, `tlabel`, `tproject`, `tblocked=1`, `tcheck=1`, `tnote=1`, `tcreated` and `tupdated` (`7`, `30` or `older`).

**Keys:** `/` focus the filter box; up/down, PageUp/PageDown, Home/End move the row cursor; Enter opens the ticket; left/right fold a group; `e` selects the row's place on the map; `p` opens its PR; `o` opens its epic; Esc leaves the filter box.

## The Notes tab

The inspector's Notes tab lists the open notes of the selected place. Chips above the list narrow it by
source, with live counts: **All**, **Written by me** (free notes, the N box), **From checks** (notes
written against a check) and **On tickets** (any other note on a ticket, answers and corrections
included). A note typed in the Lanes view is stored like any other, so there is no lanes chip. The
choice is remembered.

## What the page remembers

Leaving the tab, reloading or reopening brings back the last view, project, selected place (one per
project), the Tickets filters, each view's scroll, the open Tickets groups and the open Lanes cards.
The Map's zoom follows the selected place, so it comes back with it. It is kept in this browser
(`localStorage`, `shared/home-memory.js`). An address that names a place (`?where=`) is used as it is,
and Back and Forward always follow the address.

## Adding to the page

Each feature is its own module under `dashboard/js/` that registers itself, plus one import line in
`dashboard/js/home-registry.js`. Nothing else in the shell changes. The API is in
`dashboard/js/home-state.js`:

```js
import { registerHomeView } from './home-state.js';

registerHomeView({
  id: 'map', label: 'Map', key: 2,
  render(root, ctx) { /* build the view into root */ },
  update(root, ctx) { /* optional: refresh in place when tasks change; default re-runs render */ },
  dispose(root) { /* optional: undo timers or listeners */ },
  saveState(root) { /* optional: JSON to remember between visits (folds) */ },
  restoreState(s) { /* optional: gets it back just before render */ },
});
```

- `registerInspectorTab({ id, label, render(root, ctx) })`: a tab of the inspector. It is drawn
  again when the selection or the tasks change.
- `registerTopBarItem({ id, slot, render(root, ctx) })`: `slot` is `search`, `palette`, `note` or
  `usage`. These show in the dashboard header on every page, not inside Home.
- `registerStripItem({ id, render(root, ctx) })`: an item of Home's lower strip. An id listed in
  `SHARED_STRIP_IDS` (`running`) is shown in the app shell's strip on every page instead.
- `registerHomeCommand({ id, title, hint?, keys?, group, run(ctx), when?(ctx), keywords? })`: a palette
  command. `keys` (`"n"`, `"g x"`, `"Mod+J"`) also binds the key and lists it on `?`; a key already taken
  is refused with a console warning. `when(ctx)` hides the command while it does not apply.

Views, top bar items and strip items are drawn again (focus and scroll kept) when the tasks or the
config change. For selection changes, subscribe. `ctx` gives:

| Key | What it is |
| --- | --- |
| `state()` | the tracker's task state (sections, tasks by section, meta) |
| `doc()` | the same as a `tasks.json`-shaped document |
| `selection()` | `{ project, group, area, part }` (ids, `null` when not chosen) |
| `setSelection(where)` | a box id, `{ group, area, part }`, or `null` |
| `clearSelection()` | what `Esc` does |
| `config()` | the project's config as described above (always version 1), or `null` |
| `home()` | the whole `/api/home` answer, errors included |
| `project()` | the selected project slug |
| `openTicket(id)`, `idButton(id)` | open a ticket; a ticket id as a button (same look everywhere) |
| `toast(message)` | a short status message |
| `redraw()` | draw this view, tab or item again in place |
| `subscribe(fn)` | `fn({ type })` for `view`, `selection`, `project`, `config`, `tasks`; returns unsubscribe, and ends by itself when the view is left |

A registration with `placeholder: true` gives way to the real one with the same id (for the top bar, any
real item replaces the placeholder of its slot), so a later feature can reserve a zone first.

## Server routes

`GET /api/home?project=<slug>` returns `{ project, projects, path, config, errors, legacy, missing }`.
Routes live in `server/home-routes.js` as a table; each route is its own file under `server/home/`
(`{ method, path, handle }`, returning `{ status?, body }`), added with one line in the table.
`server/home/project-config.js` loads a project's config for any route that needs it, and
`server/home/repos.js` (`resolveRepos(config, configPath)`) turns its `repos` into absolute folders.

`GET /api/home/running?project=<slug>` returns `{ project, at, running[], loose[], epics{}, byTicket{}, warnings[] }`:
the live work of the project (sessions, worktrees, recent commits, pull requests; rules in
`shared/running.js`). One answer is shared for 15 s per project, and a source that cannot be read leaves
its part out with a line in `warnings` instead of failing. `dashboard/js/home-running-data.js` polls it
every 15 s while the Home tab shows (`getRunning`, `onRunning`, `runningFor`, `epicRunState`,
`refreshRunning`); `dashboard/js/home-where.js` tells any view which tickets the selected place keeps
(`selectedEpicIds`, `ticketInSelection`). The "Running now" strip item and its panel are
`dashboard/js/home-running-strip.js`.

What counts as running (AGE200): sessions first ("4 sessions on 13 tickets"; the answer's `sessions[]`), then
tickets. A session is live when its transcript is under 20 minutes old and the desktop app's session file
(`~/Library/Application Support/Claude/claude-code-sessions`, matched by `cliSessionId`; `CH_SESSIONS_DIR`
overrides it, `CH_PROJECTS_DIR` does the same for the transcripts) does not say `isArchived`; an unreadable
file leaves the session counted and `unsure`. A ticket is working only for the session's own work: its
`/ship-task <id>` argument, the id its name starts with, or the id in its branch or worktree name. Ids a prompt only
names are `mentioned` and never counted. Idle tickets and epics carry `idleWhy` (and an epic `promoteIds`, `ready`,
`auto`), which the strip, the Overview card and the map's Work tab show with one button.

`GET /api/home/queue?project=<slug>&id=<queue id>` returns `{ id, title, items: [{ id, title, fields: [{ key,
value }] }], total, hidden, show, dropAs, violations[], etag, error? }` (a missing file is an `error` line, not a
failure). `PUT /api/home/queue?project=<slug>` takes `{ id, etag, op, ... }`: `move { itemId, to }`,
`edit { itemId, key, value }`, `drop { itemId }` or `undo { token }`, and answers like the GET plus `{ undo, itemId }`;
`undo` is a token for the last write only (held in memory, valid while the file is exactly what that write left).
A stale etag is 409, an unknown queue or item 404, a bad op or value 400.

`GET /api/home/api-credits` returns the model of the Overview's "Runs on API credits" card and the API-credit section of its Autorun card (AGE290, PRO172; rules in `shared/api-credits.js`): the switch (`enabled`), the reserve per run, the
weekly cap and account budgets from `$CH_HOME/autorun.json` `apiMode`, their sum, what autorun last read (the ledger's
`weeklyCapUsd` and `at`), and one row per run autorun started on API credits: tickets, account, start, and a state of working,
finished or ended (the `status` the dispatcher writes on each ledger run every tick from `claude agents --json`: busy, idle,
not listed; a ledger without it falls back to the `epic-runs.json` record, else a transcript written in the last 20 minutes);
the card's count is the working runs, cost from
`metrics/sessions.jsonl` (else the $5 reserve autorun counts) and `claude attach <id>`. It reads the autorun state folder
(`AUTORUN_STATE_DIR`, default `~/.local/share/agentsynth-autorun`). `PUT` with `{ enabled?, capUsd?, reserveUsd?, budgets?: { <account>: usd } }`
changes only those values (non-negative, cents, every other key kept; the Autorun card sends one value as you leave its field, because a
changed budget clears an account's out-of-credit mark). No `apiMode` in the file: no card. Autorun reads the file on
every tick.

`GET /api/home/usage?project=<slug>` returns this week's usage meter; it is cached 60 s, and an older
answer is returned at once (`stale: true`) while a fresh one is read behind it, so only the first read
after a server start waits on the transcripts.

Handbook pages (routes in `server/home/page-routes.js`, spread into the table with one line):
`GET /api/home/page?project=&box=` returns `{ box, name, page, title, updated, covers, markdown, imageBase,
problems, stale, notices }` (or `{ none, expectedPath, template }` / `{ missing: { expectedPath } }`);
`GET /api/home/pages?project=` returns one state row per box (`ok`, `stale`, `missing`, `none`);
`GET /api/home/page-file?project=&path=` serves an image from inside the config's folder, with
`Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; sandbox` and `nosniff`.
In the page, `pageStateFor(boxId)` (`js/home-pages-data.js`) gives a box's state so the map can draw a book mark.

### Dots, folds, details and edit controls (AGE196, AGE208)

An automation or service names the map boxes it belongs to in `usedBy` (group, area or part ids). A box's dot is the worst
state inside it (green ok, amber late, red failed or off); no dot means nothing in it is monitored. `couldMerge`:
`[{ "ids": [...], "why": "..." }]` is shown under the automations as "Could be removed or merged" (a report only). Every
section and group folds, with one Collapse all / Expand all button. An opened row lists every fact and the files behind it
(status sources, docs, skill, runner, an optional `files` list). **Edit** differs by type: a scheduled job (`launchd`) has
schedule and run settings; a skill, hook, CI or inside-the-tick row edits its description only; a service edits description,
console link, account, plan and cost (`PUT /api/home/service`).
