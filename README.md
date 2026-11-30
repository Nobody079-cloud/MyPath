# My Path · Student Planner

[Simplified Chinese](README.zh-CN.md)

My Path is a single-user planner for tracking the work behind a goal. Use the yearly timeline to plan ahead, then open the current month to check off actions or record progress in units such as pages read. One action can contribute to several goals.

The interface starts in Simplified Chinese. Use the gear button below the local-save indicator to open **Settings → Language**, select **English**, then click **Save**. Open **Settings → Appearance** to customize colors and themes. Both tabs preview your changes and share one Save button. Cancel discards the preview. Preferences are stored in this browser. The app runs locally and saves your plan to SQLite. Its command-line interface (CLI) and HTTP server share a C17 core, and the frontend uses React and TypeScript.

## Run locally

The project has been tested on macOS with Node.js 26. You need Clang, Make, the SQLite development headers and library, Python 3, Node.js, and npm. Run these commands from the project root:

```sh
npm --prefix frontend ci
make run
```

Open [My Path on your computer](http://127.0.0.1:8765). For subsequent launches, run `make run` or double-click `scripts/start.command` in Finder. Press Ctrl-C in the terminal to stop the server. The server listens on `127.0.0.1` and requires no account.

## Choose where to store your plan

My Path saves changes automatically. With no folder selected, it uses `~/Library/Application Support/My Path/planner.sqlite`. If that file does not exist and the project already has a `data/planner.sqlite`, My Path opens the project copy.

1. In My Path, open **Settings → Data → Choose folder**.
2. In the macOS folder picker, select a folder you manage outside the code repository. My Path switches to that folder and refreshes the page. Cancel to keep your current database.

If the folder already contains `planner.sqlite`, My Path opens that database. Otherwise, it copies your current database to the folder and keeps the original as a backup. My Path remembers your selection and saves future changes there. After switching, refresh any other open My Path tabs before saving changes.

If My Path cannot start because the selected database is unavailable, reconnect its folder or select a folder with an existing `planner.sqlite` while the server is stopped. Use `scripts/choose-data-folder.command` in Finder or run `make data-folder` from the project root. Then start My Path again.

To back up your plan, check the database path in **Settings → Data**, stop the server, and copy that file. The tests use temporary databases. Git ignores databases under the project's `data/` directory.

## Track an action

Select **New** to create a goal, task group, action, or waiting condition. For a goal, enter its name, purpose, scheduled month, and estimated time in minutes. On the home page, **This month’s actions** shows actions scheduled for the current month, including those that inherit a month from their group. Check the box to complete an ordinary action.

For a reading goal, create an action called **Independent reading**, schedule it for this month, choose cumulative tracking, and enter a target of `40` with the unit `pages`. Suppose you recorded 12 pages on an earlier day. Record another 2 pages this morning and 6 this evening. The page will show **Today +8 pages** and **Total 20/40 pages**. Once you reach 40 pages, each linked goal gains one completed action. Editing a reading entry recalculates the total.

## Organize goals and groups

- **Object Management.** The four tabs at the top open separate pages for goals, task groups, actions and waiting conditions. Each page lists and creates objects of its own type. On the waiting conditions page, each row names the goal that depends on that condition. Click or double-click the row to view that goal. Choose **Condition details** to read or edit the condition itself.
- **Task groups.** Choose **Members** beside a group to manage its actions and subgroups. Set the initial action count to zero for an empty group. A parent group includes actions from all its descendants. You can edit an action’s month, group, and linked goals. Leave its month blank to inherit the group’s schedule.
- **Goal weights.** When linking a group to a goal, set the share of progress it represents. The default is 100%. A group with a 40% share contributes 20 percentage points when half complete. If the shares exceed 100%, they are scaled proportionally. For example, shares of 60% and 80% become approximately 42.86% and 57.14%. If the shares total less than 100%, directly linked actions outside the weighted groups divide the remainder equally. If there are none, that share stays unallocated.
- **Counting actions.** An action counts once per goal. When an ancestor group and a subgroup both link to the same goal, the nearest linked group determines the action’s contribution. Older plans keep equal weighting per action until you explicitly link groups to goals.
- **Waiting conditions.** Expand a goal’s **Linked actions and waiting conditions** section to add a condition, such as the release of an exam result, and link it to a preparation goal. Update the condition’s status and outcome manually.
- **Completion.** In **Goals**, filter by year and completion status. A goal with actions is complete when progress reaches 100%, all linked actions are complete, and all waiting conditions are met. A goal with only waiting conditions follows their status. An empty goal displays **No actions set**. The percentage measures preparation through recorded work.

## Navigate the timeline and dependency graph

Select a month on the yearly timeline to open the monthly view. The arrows move by year or month according to the view, and the year selector jumps directly to a year. Select **Refresh** to pick up changes made outside the browser.

Click a goal card to read its purpose and progress. Use the lower-left-pointing arrow (↙) to expand its related items. Click or double-click an item name to see its details. On the yearly timeline, click a month to open that month or click a listed object to open its details. In either diagram, double-click a node or use its details menu item.

Groups start collapsed on the yearly timeline and in the graph. Click a group name or card to expand it in place, double-click for details, or right-click to choose either action.

To draw a dependency, open the card menu (**⋯ → Link**). Choose **To a successor** and select the successor, or choose **From a prerequisite** and select the prerequisite. The arrow points from the prerequisite to the action that follows it. When you expand a group, incoming arrows connect to its starting nodes and outgoing arrows leave its ending nodes. An independent member connects on both sides. You can also set the order in the group’s own member graph.

Drag a card to reposition it. **Arrange automatically** arranges cards by month and dependency. **Restore** returns to the last saved positions, and **Save position** saves the current arrangement. The same controls in a card’s menu apply to that card alone. The browser stores separate layouts for the overview and each group. Drag the lower-right handle to resize the canvas or select **Default size** for its default size.

Zoom with the canvas controls or a trackpad pinch. As you zoom out, cards hide details in stages until each is a small square. The timeline stays above the canvas and follows horizontal movement. Month labels thin out until only years remain. Drag the background to pan, or choose **Fit diagram** to see the whole chain.

To remove a dependency, open a card’s menu and select **Remove connection**. Click a highlighted arrow and confirm. If several connections share that arrow, choose the connection to remove. Click the background to leave selection mode.

## Run the tests

The full suite also requires Git, `clang-format`, and `zsh`. After installing the frontend dependencies, install the project-local Chromium browser once, then run the suite:

```sh
cd frontend
PLAYWRIGHT_BROWSERS_PATH=0 npx playwright install chromium --no-shell
cd ..
make test
```

The suite runs C core tests with AddressSanitizer and UndefinedBehaviorSanitizer, HTTP and CLI integration tests, C formatting and documentation checks, TypeScript and Prettier checks, a production build, and Playwright browser tests. Browser tests start local servers on ports 18765 and 18766. A sandbox must allow loopback connections and browser processes. Desktop and mobile-width screenshots are written to `build/mvp-desktop.png` and `build/mvp-mobile.png`.

## Local code review

Developers who maintain a local copy of `scripts/review.py` can use DeepSeek Harness to review a staged change. Fresh clones can build and test the application without that script. Review-specific tests that need it are skipped.

Stage the files you intend to commit, inspect `git diff --cached`, then run:

```sh
REVIEW_GOAL='Completing one of four equally weighted actions shows 25% progress' make review
```

`REVIEW_GOAL` is optional. The command sends the staged diff and acceptance criteria to DeepSeek. Binary changes appear as summaries. The CLI runs read-only in a separate temporary directory. The script blocks known database and credential filenames and the root `data/` directory. Check the diff yourself for secrets embedded in source files.

The script uses the absolute executable path supplied in `DSH_BIN`, then looks for `dsh` on `PATH`, with a fallback to the CLI bundled in the macOS desktop app. Without `DEEPSEEK_API_KEY` in the environment, it uses a temporary configuration to access the signed-in DeepSeek account and the `deepseek-flash` model. See the [DeepSeek headless CLI guide](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/bundle/headless/README.md).

Read the report, verify any findings, and stage and review the final changes before running `make test`. Exit code zero means a report was produced or the staging area was empty. A CLI error, a five-minute timeout, or an empty report produces a nonzero exit code. The review integration tests use an offline CLI stand-in.

## Development

| Files | Responsibility |
| --- | --- |
| `src/planner.c`, `src/planner.h` | Commands, validation, transactions, SQLite access, and progress calculations |
| `src/cli.c`, `src/server.c` | CLI and CivetWeb HTTP adapters for the shared core |
| `frontend/src/main.tsx`, `frontend/src/api.ts` | Browser views, forms, and API requests |
| `tests/`, `frontend/tests/` | Core, integration, persistence, documentation, and browser tests |

For frontend development, run `make run` in one terminal and `npm --prefix frontend run dev` in another. Vite proxies `/api` requests to the C server, where progress is calculated.

## CLI example

The commands use a separate database at `data/example.sqlite`.

```sh
make all
./build/planner data/example.sqlite goal.save '{"title":"Course preparation","month":"2026-10"}'
./build/planner data/example.sqlite group.save '{"title":"Practice problems","month":"2026-10","count":30,"goalIds":[1]}'
./build/planner data/example.sqlite state
./build/planner data/example.sqlite action.complete '{"id":1,"done":true}'
./build/planner data/example.sqlite action.complete '{"id":1,"done":false}'
```

These IDs assume a new example database. If you reuse one, use the goal ID returned by `goal.save` and check `state` for the action ID you want to update.

## Dependencies

The backend links against the system SQLite C API. The repository includes the pinned CivetWeb v1.16 and cJSON v1.7.19 source files and their MIT licenses. Frontend versions are recorded in `frontend/package-lock.json`. See the [vendor notes and upstream sources](vendor/README.md).
