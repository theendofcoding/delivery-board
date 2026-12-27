# Delivery Board

A small planning and progress tool for software teams. It sits on top of the tracker you already have: your issues stay in Jira, Linear, or GitHub, and this tool adds the plan.

> **Status: early.** It runs on sample data, or on your computer with the issues of your GitHub repositories. Jira comes next.

## Why

Trackers are good at keeping issues. They are less good at the questions a team asks every week: does this fit, who does it, and what is stuck?

This tool answers them with as little process as possible. Put the projects in priority order, say about how many weeks each one takes, and count finished issues. No story points, no estimates in hours, no logged time. It says "project" and "issue", like Linear. [A small table](SPEC.md#what-other-tools-call-them) says what they are in your tracker.

It puts into practice the process from the book [_The End of Coding_](https://theendofcoding.com), and it is meant to be copied and adapted.

## What it answers

- **Does it all fit?** Every project on one timeline, by priority or by person, with a visible buffer, against the end of the period.
- **Who does what, and when?** Drag the projects to dates and people, or ask for a suggested schedule. It gives a reason for every change, and changes nothing until you accept it.
- **Does everyone have the right amount of work?** Who has no project, and who has too many at once.
- **Who is on support?** A rotation that shares the turns, and plans the projects around them.
- **What needs a conversation this week?** Projects that are late, stalled, blocked, growing, or without anyone.
- **What is everyone doing today?** A board with the issues of one project, one person, or the whole team.

## What it does not do

It is not enough for a project with a firm date and high risk. Those need a detailed breakdown, estimates, and logged time before anyone promises a date. The book explains how to run one. If you have such projects, [extend your own copy](#make-it-yours): that has become cheap to do, and it will fit your team better than any setting could.

## Try it

You need Node.js 22.22.2 or later.

```bash
npm install
npm run dev
```

Then open <http://localhost:3100/?sample>. Changes reset when you reload.

To see an end date slip, open “Team invitations without support”, which is on track, and add two issues. Each one says how much later the project is expected. The warning shows on its page and in the plan, and the chart shows both the added work and the later finish.

`npm run build` runs every check and writes one file, `dist/index.html`. You can open it, host it on any site that uses HTTPS, or publish it as a Claude artifact. Its fonts come from Google Fonts, and it falls back to your system's fonts without them.

## Try it with GitHub

You need the [`gh`](https://cli.github.com) program, version 2.99 or later, signed in with `gh auth login`. Then run `npm run dev`, open <http://localhost:3100>, and choose a repository. You can add more on the Sources page, at the top right.

Give the label `project` to an issue, and it is a project here. Its sub-issues are its issues, and they can be in other repositories. [SPEC.md](SPEC.md#github) says how the rest fits, and what GitHub does not know. Only people with access to one of the repositories can be added to your team.

What you change here changes your issues. The plan stays on your computer, in the folder `.data`, which git ignores. So this is for one person, not yet for a team: two people do not see each other's plan. The history of statuses is there too, so keep that folder.

`gh` signs every question, so this tool never sees your password or token. It works with your whole GitHub access, so only use it with code you trust.

## How it is built

```
src/
  core/       The rules, in plain TypeScript. No React, no tracker, no Claude.
  ports.ts    The three interfaces to the outside world.
  adapters/   What implements them: sample data, and GitHub.
  ui/         The screens, in React. They know the core and the interfaces.
  main.tsx    Picks the adapter and starts the app.
```

The screens use the browser's own controls (dialogs, selects, date fields) and one stylesheet, without a component library. At run time, it needs React, and [Tiptap](https://tiptap.dev) for the editor of descriptions and comments, with two packages that turn Markdown into its format and back.

[SPEC.md](SPEC.md) explains every concept, rule, and number. It is the source of truth.

## Connect another tracker

Three interfaces in [src/ports.ts](src/ports.ts) separate the tool from the outside world:

- **`Tracker`** reads and changes projects and issues.
- **`SourceStore`** finds the places they are in, such as repositories, and keeps which ones someone chose.
- **`PlanStore`** keeps what trackers have no place for: teams, periods, support turns, and the plan of each project.

To add one:

1. Create a folder in `src/adapters/`. The app needs all three interfaces, and they can come from different adapters. [The sample adapter](src/adapters/sample/services.ts) is the shortest example: it keeps everything in memory. [The one for GitHub](src/adapters/github/tracker.ts) shows what a slow tracker needs. [planStore.ts](src/adapters/planStore.ts) is a `PlanStore` for anything that can load and save a few lists.
2. Give every project and issue an `id` that never changes, because plans and links use it. Its `key` is only shown.
3. Give it texts as Markdown, and take them as Markdown. Upload the images that come with a text, and put their new address in it.
4. Map your tracker's statuses to the five in `src/core/model.ts`, and its timestamps to days with `dayOf` in `src/core/day.ts`.
5. Give your `Services` to the app in `src/main.tsx`: the tracker, the sources, the plan store, and what day it is. The `notice` there is a short text at the top, on a wide screen.

The tool never copies issues into the `PlanStore`, so any small database will do.

## Make it yours

The rules are plain functions in [src/core](src/core), with tests next to them, and [AGENTS.md](AGENTS.md) says which file holds what. Good first changes:

- **Another buffer or limit:** change them on the Team page. No code needed. The length of a period changes with its dates, on the Plan page.
- **Another rule for the schedule,** such as who gets a project first: `src/core/schedule.ts`.
- **Another warning:** `src/core/signals.ts`, and its text in `src/ui/parts.tsx`.
- **Estimates and logged time, for high-risk projects:** add the fields to `Issue` in `src/core/model.ts`, read them in your tracker's adapter, and count hours instead of issues in `src/core/progress.ts`. The chart and the expected finish work the same way with hours. Only their labels change, and how much finished work the expected finish waits for.

Change [SPEC.md](SPEC.md) first, then ask your coding agent to make the code match it.

## Contributing

Read [SPEC.md](SPEC.md) first: the tool stays small on purpose, and its last sections list what is left out. Run `npm run check` before you open a pull request. [AGENTS.md](AGENTS.md) has the conventions, for people and coding agents.

## License

[MIT](LICENSE)
