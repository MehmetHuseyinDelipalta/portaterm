# Changelog

All notable changes to **Portaterm** are documented in this file. Entries up to and including 0.19.1 are
inherited from [AnyWhere Terminal](https://github.com/huybuidac/anywhere-terminal), which Portaterm is forked from.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.56.0] — 2026-12-31

### Added

- **Links printed by command-line tools open.** Tools such as `ls --hyperlink`, `fd`, ripgrep and AI CLIs can print text that carries a hidden link (OSC 8). Clicking one did nothing, because the confirmation it asked for cannot be shown in a VS Code view. Web links now open in your browser, and file links open in the editor, at the line they name. File links also show the hover preview, and ripgrep's `--hyperlink-format=vscode` links work too. Only web links and files on this machine open; any other kind of link is ignored.
- **More file names are clickable.** A path in backticks, such as `` `src/a.ts` ``, opens the file, and so do names without a letter before the extension, such as `01.mp3` or `2026-12-31.log`, and paths next to Chinese or Japanese punctuation.

### Changed

- **The Worktree view does less work in the background.** To find which session a terminal belongs to, it read the stores of every agent, Cursor's IDE database included. It now reads only the store of the agent running there.
- **The Sessions list is built only when you can see it.** With Worktrees showing, each list update and each letter typed in the search rebuilt every hidden session row. The list is now built once, when you switch back to it.

### Fixed

- **Audio, video, image and PDF files open from links and the file tree.** Clicking one did nothing, because Portaterm asked for a text editor. Files now open in whichever editor VS Code uses for that type.
- **Links line up on lines with emoji, Chinese, Japanese or Korean text.** The underline and the clickable area were shifted to the left of the path, so its last characters did not respond.
- **Expired terminals no longer come back after a restart.** Saved terminals dropped for being older than 7 days, too large or over the limit of 20 reappeared as nameless terminals in the side bar. They are now removed for good.

## [0.55.0] — 2026-12-31

### Changed

- **Tabs have a maximum width.** A tab grew with its name, so one long agent session title could take a third of the bar. Tabs now stop at 180px, and a longer name is shortened from its end, so its start stays readable. Hover the tab to see the whole name, also when it is cut by the edge of the bar or by the **+N** mark. Renaming a tab still shows its full name in the box, as far as the bar has room.
- **A tab's marks explain themselves in the same popup.** The status dot and the pin, broadcast and zoom marks used the system tooltip. They now use Portaterm's own, so pointing at one swaps the tab's name for what the mark means instead of opening a second popup.

## [0.54.0] — 2026-12-23

### Added

- **OpenCode 2 sessions in the AI Vault.** OpenCode 2 keeps its sessions in new tables, so the Vault listed none of them. It now lists them and previews their messages, tools, edits, token use and cost, and a single message's record opens as before. A session carried over from 1.x during the upgrade is listed once. Renaming a 2.x session from the Vault keeps the new name in Portaterm without writing to OpenCode's store.
- **Antigravity sessions in the AI Vault.** The Vault lists conversations from Antigravity's CLI (`agy`) and from the Antigravity IDE, each with a CLI or IDE badge, and previews their messages, thinking, tool calls, questions (`ask_question`), sub-agents and token use from the conversation's transcript. A conversation the CLI saved itself resumes with `agy --resume`. The IDE's conversations, including the ones the CLI's index also lists, cannot be resumed but can be continued in a new session. Continue in New Session points the new agent at the transcript line it continues from, and Reveal in Finder and Copy File Path use the transcript. With `agy` installed, Antigravity also gets a start button beside the tab bar's **+**.

### Fixed

- **Resume and Continue work with OpenCode 2.** Portaterm checks which OpenCode is installed, and on 2.x it leaves out the `-m` and `--agent` flags that 2.x rejects; a resumed 2.x session keeps the model and agent it stored itself. On 1.x, or when the version can't be read, launches are unchanged.
- **OpenCode 2 keeps your own configuration in Portaterm terminals.** With `portaterm.opencode.hooks.enabled` on, terminals got `OPENCODE_CONFIG_DIR` pointing at Portaterm's plugin folder. OpenCode 2 reads that folder instead of `~/.config/opencode`, not beside it, so your own configuration was ignored. The variable is no longer set when 2.x is installed, which leaves OpenCode session reporting unavailable on 2.x for now.
- **Archived OpenCode sessions no longer appear in the Vault**, on 1.x and 2.x.
- **Continuing a Claude session keeps its Auto or Don't ask mode.** Claude Code 2.1.283 and later start sessions in `auto`, which Continue in New Session did not offer, so the new session started in Ask for permission. The dialog now offers **Auto** and **Don't ask**, and selects the mode the session was running in. A session Claude records as `manual` resumes and continues under `default`, the same mode under the name older CLIs accept.
- **Codex sessions from codex-cli 0.153 and later show their messages.** Newer Codex records messages in a different form, so the Vault preview, the agent row's last line, Raw copy and the message a Continue quotes were empty. Codex's own copies of the same messages are not shown twice.
- **Codex sessions idle for a week show their messages.** Codex compresses those to `.jsonl.zst`, which the Vault could not read. It now reads them, and Reveal in Finder, Copy File Path and Continue in New Session use the compressed file instead of the name Codex no longer has. A session continued from one is told the transcript is zstd-compressed.
- **Resume and Continue work with current Codex permission values.** Newer Codex removed `-a untrusted`, so **Read only** now starts with `-a on-request`. Resume no longer passes an approval value Codex rejects, such as a retired one or a per-rule policy, and a session with sandboxing turned off resumes with full access.
- **The Codex list matches Codex's own.** A thread you named in Codex shows that name instead of its first prompt, side chats attached to a thread are hidden, and a thread you reverted is listed once, from its newest transcript.
- **Cursor's CLI/IDE badge stays visible on long titles.** The badge sat inside the title, so a long title's ellipsis cut it off first and hid whether a Cursor row can be resumed. It now sits beside the title and keeps its width.
- **A Cursor pane restored after Cursor switched to Grok Build no longer starts Grok.** Cursor's `update --channel grok` points `agent` and `cursor-agent` at Grok Build, so a restored Cursor pane re-ran its resume through Grok under the Cursor label. On reload Portaterm now checks that the executable answers as Cursor, with a dated `--version` as well as its help. A pane it cannot verify comes back as your normal shell, and the Vault no longer marks its session as open. Other agents' panes are not checked.
- **Resuming a Cursor session explains a switch to Grok Build.** When `~/.cursor/grok-switch.json` records an active switch, the not-found error says so and names the previous `cursor-agent` to run with `update --channel cursor`, since the `agent` on your PATH is now Grok's.

## [0.53.0] — 2026-12-14

### Added

- **Start an agent from the tab bar.** Next to **+**, each AI agent installed on this machine (Claude Code, Codex, OpenCode, Cursor Agent) has a button that starts a new session of it in one click. The agent starts where **+** would open a terminal: in the workspace root, or in the worktree of the tab you are in. It uses the agent's default permission mode, and runs in the active tab if that is a fresh shell nobody has typed into, otherwise in a new tab. When the view is narrower than 360px and two or more agents are installed, the buttons fold into one **▾** menu. Terminals in editor tabs show no buttons.

## [0.52.0] — 2026-12-04

### Added

- **`portaterm.gpuAcceleration` setting.** Set it to `off` to always use the DOM renderer when terminal text renders at the wrong size or spacing under WebGL. The default, `auto`, keeps WebGL. A change applies to open terminals without a reload.

### Fixed

- **Terminals repaint after a lost WebGL context.** The fallback renderer now redraws every visible row at once, instead of leaving the terminal blank until new output arrives.
- **Terminal shortcuts recover from a missed IME composition end.** A composition left open — focus moved mid-composition, the view was hidden — no longer turns Shift+Enter, Cmd+←/→ and the other terminal shortcuts off until reload. It is dropped when the terminal loses focus, when the view is hidden, or after 30 seconds without input.
- **An open dialog keeps keys and pastes out of the terminal.** While a dialog such as the worktree prompt or Continue in New Session is open, keys and pastes aimed at the terminal behind it no longer reach the shell, Ctrl+Tab no longer switches tabs, and Cmd+W closes nothing.
- **Image pastes no longer cross terminals.** Image pastes from the side bar, panel and editor terminals now take turns on the OS clipboard, so two pastes close together cannot hand one terminal's AI CLI the other's image. A host-read image preview only ever lands on the pane that asked for it, and an image is not pasted if a dialog opened while it was being prepared.

## [0.51.0] — 2026-12-03

### Added

- **Copying a mouse selection in zellij and tmux reaches the clipboard.** zellij, and tmux with `set-clipboard on`, take over the mouse and copy what you select by asking the terminal through OSC 52; Portaterm ignored that request, so nothing was copied. It now writes the text to the clipboard, as editors over SSH that copy the same way also expect. Programs can only write the clipboard this way, never read it. The new `portaterm.clipboard.osc52Write` setting (on by default) turns it off.

## [0.50.0] — 2026-11-25

### Added

- **Choose where the Portaterm status bar entry opens Portaterm.** The new `portaterm.statusBar.openLocation` setting pins the side bar (`sidebar`) or the bottom panel (`panel`); the default, `last`, opens the view you last opened.

### Fixed

- **The status bar entry goes back to the view you last used, after a reload too.** With no agent running, a click opened the side bar whenever the window had been reloaded, or the panel had not yet been used in that window, even if you work in the bottom panel. The view you last showed or focused is now remembered across reloads.

## [0.49.9] — 2026-11-17

### Fixed

- **Terminal text is drawn at its normal size again in Cursor 3.30.** Cursor 3.30.14 ships an Electron build (43.8.9) whose canvas rejects a font name that starts with a space and falls back to 10px; the WebGL renderer passes its font that way, so letters came out tiny and spread across the line, whatever the font settings. Portaterm now removes that space before the canvas sees it, only on a build that needs it.

## [0.49.8] — 2026-11-03

### Fixed

- **A Claude tab opened from the Vault comes back with its conversation after a restart.** A restored tab re-ran the command that had opened it: a fresh start opened a new, empty session, a continuation sent its handoff prompt again, and a resume reopened the session it began with even after `/resume` or `/clear`. The old conversation was visible only by scrolling up through the restored scrollback, and the tab's pin marked no row in the Vault. The tab now resumes the session it was last running, keeping its model and permission mode, and the Vault pins that row. `portaterm.sessionRestore.resumeClaude` applies as for any other tab.
- **The start button on the Vault's agent headers no longer disappears for the rest of the session.** It shows for agents whose executable answers a quick check, made once when the panel opened; a check that timed out — the first run of a freshly updated binary, a window opening under load — hid the button until the panel was folded and reopened. An empty answer is now asked again as the list refreshes, at most every 30 seconds, and the check may take up to 5 seconds.

## [0.49.7] — 2026-11-02

### Fixed

- **Terminal output with long unbroken lines no longer slows link detection.** A long run of characters without spaces — base64, a minified file — took about 6 ms per line to scan for file links; it now takes a fraction of a millisecond.
- **Resizing a split tab measures its panes once.** Each pane was measured and resized in turn, making the browser recompute the layout for every pane; all panes are now measured first and resized after.
- **Git status in the file tree costs less in large repositories.** A status refresh compared every changed file against every open repository, even files whose status had not moved; now only the files that changed are looked at.
- **The Worktree view no longer runs git for every folder on each rebuild.** Which repository a workspace folder belongs to is remembered until its `.git` changes.
- **Codex sessions without a usable database list faster.** Each rollout file is read once until it changes, instead of on every refresh, and several are read at a time.
- **The Vault opens without reading its saved list from disk at that moment.** The list is loaded in the background while the terminal view starts. Claude sessions cancelled before any reply are no longer read to their end to find a model they never had.

## [0.49.6] — 2026-11-02

### Fixed

- **Hovering a long file no longer freezes the terminal.** The preview of a large file was colored all at once — about a fifth of a second for a 1000-line file, during which the terminal stopped responding. A long file now shows as plain text at once and is colored in small steps, with exactly the same colors; hovering the same file again shows it instantly. Markdown previews are faster to render too.
- **Opening a Codex session reads its store once.** Its preview read Codex's database several times, copying it each time while Codex was writing to it, and loaded every thread to find the session's subagents. It now reads one copy and asks only for that session's own subagents.
- **The Vault re-reads only the Claude sessions that changed.** Every write to any Claude transcript made the Vault go through every Claude session again, re-reading in full the ones it hides from the list (team members, empty sessions). It now reads just the changed files, remembers what it hides, and goes through the rest in parallel when it does need to look at everything.
- **The Vault no longer rewrites and re-sends an unchanged list.** A store change that altered nothing in the list still rewrote the Vault's cache on disk and redrew the list.
- **Busy terminals cost less to keep.** An agent's constant small screen updates made each terminal's restore buffer copy itself on every update, and set up a separate wait for each one. Both now take constant time.
- **The Worktree view checks for agents in other windows less often while VS Code is in the background** — every 30 seconds instead of every 5 — and catches up as soon as you switch back.

## [0.49.5] — 2026-11-01

### Fixed

- **The file tree no longer runs git for every folder each time the window regains focus.** Which files are gitignored is now remembered, shared by every file tree in the window, and asked of git again only when an ignore rule, the index or a git config file changes — not after an unrelated `git status` or `git diff` from a terminal or an agent. Folders outside a repository never run git at all.
- **Agent activity no longer re-reads the process table on every tool call to refresh the Vault.** The Vault's pinned and open sessions are now updated at most every 300 ms during a burst, in one pass.
- **One process-table read now serves both the worktree status and the Vault**, instead of each taking its own a moment apart.

## [0.49.4] — 2026-11-01

### Fixed

- **Terminals appear sooner when a window opens.** The views no longer wait for agent-hook setup, which could take seconds when several windows opened at once; terminals still get agent status reporting, as they wait for it briefly themselves.
- **Every terminal view opens with half the code to load.** Syntax highlighting for file previews is loaded the first time a preview needs it, instead of in every sidebar, panel and editor tab as it opens. The first preview may show plain text for a moment before it is highlighted.
- **Restoring terminals no longer reads every saved scrollback at startup.** Each view reads its own when it opens.

## [0.49.3] — 2026-11-01

### Fixed

- **The Vault no longer reads agent histories while its view is hidden.** A hidden sidebar or panel kept re-reading session stores and refreshing a list and preview nobody could see. It now waits, and catches up once when you show it again.
- **Following a long session no longer re-reads the whole transcript on every new message.** Only what the agent has added since the last read is read, so a transcript of tens of MB stays cheap to follow. Loading older messages reuses what was already read too.
- **The live preview no longer redraws the whole transcript for each new message.** New messages are added below what is already shown, and older messages you loaded stay in view instead of snapping back to the latest ones. **Scroll to first message** now draws the transcript once, when it has finished loading, rather than once per batch.

## [0.49.2] — 2026-11-01

### Fixed

- **The Vault no longer copies Cursor's multi-GB IDE database while you work in Cursor.** Cursor writes that database constantly, and each write made the Vault take a fresh copy of it to read the IDE chat list — seconds of disk activity every time, even with the panel hidden. The Vault now checks whether the chat list actually changed and copies the database only when it did, and reads it at most every 30 seconds.
- **Busy terminals no longer save their restore snapshot every second.** A tab with constant output — an agent's spinner, a long build, a hidden tab — was saved once a second for as long as it ran. Snapshots are now saved once output pauses, and at least every 10 seconds while it keeps running; closing the window still saves everything.
- **Saving a snapshot no longer rewrites every tab's command history.** The output of tracked commands (used by **Export Command…**) was stored with the tab list and rewritten on every save; each tab's commands now have their own file, written only when a command finishes or the terminal is cleared.

## [0.49.1] — 2026-11-01

### Fixed

- **Codex and OpenCode no longer make the Vault re-read every agent's history.** While either one was running, each write to its session store re-read the stores of all four agents — Cursor's IDE database, which can be gigabytes, included — about once a second. Now only that agent's own store is read again.
- **Terminals in a background editor tab no longer keep rendering output nobody can see.** Output is held while the tab is hidden and shows at once, in order, when you switch back — as it already did for the sidebar and panel.
- **Typing in the Vault search no longer rebuilds the list on every key.** The list and the worktree view now update once you pause typing.

## [0.49.0] — 2026-10-31

### Fixed

- **Shell integration works in bash.** Portaterm starts bash as a login shell, and a login bash skipped the integration script entirely, so in bash no command was tracked, **Export Last Command Output** / **Export Command** had nothing to export and the working directory was never reported. The script now loads and reads your login profile itself, as VS Code's terminal does — also with `-il` in your shell arguments.
- **Inserted and dropped paths arrive intact.** **Insert Path in Portaterm** and dropping files onto a terminal removed characters such as `#`, `$` and `!` and doubled backslashes, so `C#/notes.md` arrived as `C/notes.md`. Paths now reach the shell exactly as they are, quoted the way that terminal's shell reads them: bash and zsh, fish, PowerShell and cmd each get their own quoting, so a path with spaces stays one word on Windows too.
- **Clearing a leftover folder before creating a worktree can no longer delete a repository.** The offer to clear a half-made worktree folder now refuses any folder that holds a repository anywhere inside it — this one's worktrees or git directory, another clone, a bare repository — and any folder too large to check.
- **Closing a tab while an agent runs leaves nothing behind.** The agent's exit arrived after the tab was gone and opened a fresh shell no tab owned. The same happened at window close.
- **A terminal no longer freezes after its view moves.** After moving a view to another sidebar or panel, heavy output could pause the shell for good. Its `[Process exited]` line and an agent's follow-up shell now also show in the moved view instead of a blank pane.
- **Closing the first pane of a split tab keeps the tab.** The tab keeps its name, pin, color and icon, its **×** still closes it (and still refuses while pinned), and it comes back after a reload. Before, a two-pane tab vanished from the tab bar, and closing the tab left the other pane's shell running.
- **Keys typed into text fields stay there.** In the tab rename box, the Vault search or the worktree prompt, `Shift+Enter`, `Cmd`/`Ctrl+Backspace`, word and line jumps went to the shell, `Cmd+W` closed the tab you were renaming, and an image pasted into a field went to the terminal.
- **`Ctrl+Tab` switches tabs from a focused terminal**, in the tab bar's order and only through the tabs it shows. It used to send a Tab to the shell, and from a split tab it could stop moving.
- **Cursor's `hooks.json` is left alone when nothing changed.** It was rewritten in every window, reformatting it and reordering your own hooks after Portaterm's.
- **Reopening a closed editor terminal from the warning works again**, and its agent no longer keeps running unseen after the grace period, when another editor terminal was restored in the meantime.
- **Long escape sequences no longer leak into exported command output.** A clipboard copy (OSC 52) or an inline image could leave base64 text in **Export Command**, and an unterminated sequence could swallow the output after it. Command lines longer than 4 KB are tracked too.
- **The Vault no longer freezes the window while it reads a large session store**, such as OpenCode's.
- **A restored tab keeps a newer snapshot** when two saves of it overlap; the tab could go missing on the next restore.
- **Two windows no longer delete each other's Vault cache writes.**
- **A missing or locked worktree folder is reported as such**, instead of as "No usable git executable was found".
- **Split layouts are restored against the panes that are still running**: a pane that died while the window was away no longer leaves an empty gap, and a running pane the layout lost is put back in its tab.

### Changed

- **Reveal Working Directory** (Vault right-click menu, formerly *Open Working Directory*) shows the session's folder in Finder / Explorer instead of opening it, so a path read from a transcript can never launch an app.
- The `portaterm.agentHooks.claudeConfigDir` setting's description now says that changing it leaves the hook in the previous `settings.json`.

## [0.48.2] — 2026-10-29

### Fixed

- **The `Portaterm` status bar entry shows in every workspace.** In a project where Portaterm had never been opened, the extension did not start until you opened its view or ran one of its commands, so the status bar entry was missing. Portaterm now starts once the window has loaded, and the entry is there from the start.

## [0.48.1] — 2026-10-29

### Fixed

- **Clicking a terminal clears its `done` mark.** In a tab with a single pane, clicking inside the terminal did not count as seeing a finished turn, so the mark stayed until you switched tabs or typed something. A click anywhere in the terminal now clears it. Switching back to the window still does not.

## [0.48.0] — 2026-10-29

### Added

- **Tab colors and icons.** Right-click a tab and choose **Change Tab Color…** or **Change Tab Icon…**, or run **Portaterm: Change Tab Color…** / **Portaterm: Change Tab Icon…** for the focused tab, to tell many open tabs apart at a glance. Six colors — red, green, yellow, blue, magenta, cyan — follow your theme's terminal colors and show as a stripe along the tab's top edge; ten icons (terminal, code, server, database, globe, bug, beaker, rocket, gear, branch) sit at the front of the tab, in the tab's color. **No Color** and **No Icon** take them off.
  - Both survive reloads and restarts with the rest of the tab. A split tab has one color and icon, whichever pane is focused.
  - **In the Vault too.** A session running in a colored tab shows the color as a stripe down its row's left edge and the icon ahead of its title, so a row and its tab match at a glance. The session keeps them after the tab closes, and **Resume** opens its new tab wearing them again.

## [0.47.0] — 2026-10-29

### Added

- **Zoom a split pane.** Press `Cmd+Shift+Enter` (`Ctrl+Shift+Enter` on Windows and Linux), right-click a pane and choose **Zoom Pane**, or run **Portaterm: Toggle Pane Zoom**: that pane takes the whole tab, so a long log or an agent's output gets every column and row the tab has. The other panes keep running, hidden, and a zoom mark on the tab says they are there. Press the keys again or choose **Unzoom Pane** and the layout comes back exactly as it was — same panes, same sizes.
  - The zoom ends by itself when you move focus to a hidden pane (which then shows), split, or close a pane. It is never restored after a reload.
  - Text size does not change; the pane gets more room, not bigger letters.
  - While broadcasting input, the red frame stays on the zoomed pane: the hidden panes still receive what you type.

## [0.46.0] — 2026-10-29

### Added

- **Broadcast input to split panes.** Right-click a pane in a split tab and choose **Broadcast Input to All Panes**, or run **Portaterm: Toggle Broadcast Input to All Panes**: what you type, paste or send with the line-editing shortcuts now reaches every pane of that tab at once — the same command on several servers, the same answer to several agents. A red frame on every pane and a broadcast mark on the tab say it is on, even while another tab is showing. **Stop Broadcasting Input** on the same menu turns it off.
  - Only your input is mirrored. What a terminal answers on its own (cursor reports, mouse and focus events) and a path dropped onto one pane stay with that pane, so the other shells never receive stray keystrokes.
  - Panes that have exited are skipped. When the tab closes down to one pane, broadcasting ends, and splitting again starts unmirrored. It is never restored after a reload.

## [0.45.0] — 2026-10-29

### Added

- **Star the sessions that matter.** Hover a Vault row and click its star, or use **Star** on the right-click menu or the star in the preview header. A tab pin lasts only while its tab runs the session; a star is your own mark on the session, so it stays when the tab closes, across windows and restarts. Starred sessions lead their group — after pinned ones, ahead of open ones — and are never hidden behind **Show more**.
- **Starred only.** A star toggle beside **This folder only** narrows the list to your starred sessions, and is remembered.
- **Tags.** **Edit Tags…** on a row's right-click menu opens a picker with every tag you already use, the session's own ones checked; type to add a new tag, a comma separating several. A row shows its first two tags as `#tag` chips (`+N` for the rest); click one to filter the list to that tag.
- **`#tag` search.** A query starting with `#` matches tags only; a plain query now matches tags as well.

Stars and tags are stored by Portaterm in VS Code's own storage, like custom names — never in an agent's session files.

### Fixed

- **Search finds a renamed session by its new name.** It used to match only the title the agent recorded.

## [0.44.0] — 2026-10-29

### Added

- **Export a session as Markdown.** The preview header's new export button, or **Export as Markdown…** on a row's context menu, saves the session's timeline as a `.md` file — for sharing with your team or pasting into a PR description. It opens with a table of the session's details (agent, folder, branch, activity, tokens, cost, models), then each message with its time and model. Tool calls become lists; reasoning, compaction summaries and sub-agent prompts and results fold into `<details>` blocks; questions, teammate messages and workflow runs keep their shape. The save dialog starts in the session's own folder, and when it is done you can open the file or copy the Markdown straight to the clipboard.

## [0.43.0] — 2026-10-29

### Added

- **Token use and cost in the session preview.** The Activity row now shows everything a session sent and received, and its cost where the agent records one — `1.3M tok · ~$1.01`. Hover the token count for a per-model breakdown: input, cache read, cache write, output, and cost. Claude Code's figure is its own and includes subagents and workflows; OpenCode's is the cost it priced each message at; Codex records tokens only.
- **Which tools a session used.** Hover the tool count — `8 tools` — to list each tool with how often it ran.

### Changed

- **The token count means the whole session.** For Claude Code it used to be the output plus the last turn's context; it is now every token the session used, so the number is much larger than before.

### Fixed

- **Codex message token counts no longer count cached input twice.** The per-message `in` figure added cached tokens to an input total that already included them.

## [0.42.0] — 2026-10-29

### Changed

- **The status bar entry is a way back to Portaterm.** With no agent running it stays as `Portaterm`, and clicking it opens the Portaterm view you last worked in. While agents run it reads `Portaterm — 2 working · 1 waiting`. Clicking it, or running **Portaterm: Go to Agent**, now always opens a pick, even for one agent: the agents, most urgent first, then **Open Portaterm**.

## [0.41.0] — 2026-10-28

### Added

- **Agent summary in the status bar.** One entry counts the window's agents — `2 working · 1 waiting · 1 done` — and turns to the warning colour while one waits on you. Its tooltip names each terminal. Click it, or run **Portaterm: Go to Agent**, to go to the agent that needs you most, or to pick one when several do. It hides itself when no agent is running; right-click the status bar to hide it for good.

## [0.40.0] — 2026-10-28

### Added

- **Portaterm: Show Agent Attention State.** Opens, as JSON, every pane Portaterm tracks with its agent's last turn report and the mark it computes, along with what each view's badge was counted from. Use it when a tab mark or badge disagrees with what you see.

### Changed

- **A `done` mark stays until you touch its terminal.** Coming back from another window put focus back in the terminal, which counted as seeing the finished turn, so the mark vanished before you could read it. It now stays until you type into the terminal, click it, or click its tab.

### Fixed

- **`running` stays lit through long tool runs.** A tool run or a stretch of thinking that went over a minute without an agent hook let the mark go dark while Claude was still working. It now holds while the terminal is still drawing, and drops once it goes quiet.
- **The waiting badge clears in Cursor.** An answered wait could leave `1` on the Portaterm view icon until the window was reloaded.

## [0.39.1] — 2026-10-27

### Fixed

- **The waiting-agent badge names the tab you see.** Its tooltip, and the agent notifications, named a tab by the `Terminal N` it was created with, which no tab shows once its agent sets a title. They now use the tab's displayed name.

## [0.39.0] — 2026-10-27

### Added

- **Insert Path in Portaterm works from the editor.** Right-click an editor tab or inside an open file to type that file's quoted path into the active terminal, the same as the Explorer command. Run from the Command Palette or a keybinding, it uses the active editor's file.

## [0.38.2] — 2026-10-27

### Fixed

- **The Vault search icon sits inside the search box.** The magnifier was drawn over the box's left border; it now sits inside the box, before the placeholder text.

## [0.38.1] — 2026-10-27

### Fixed

- **A turn that finishes while you work in the editor stays marked `done`.** If an agent finished while its terminal was on screen but your focus was in the editor or another view, the tab and Vault marks counted it as seen, and `running` simply disappeared. The mark now turns to `done` and stays until you focus that terminal.

## [0.38.0] — 2026-10-26

### Added

- **Double-click a Vault row to resume it.** A single click still opens the preview, and the Resume button still appears on hover. A double-click resumes the session and closes the preview its clicks opened; if a tab is already running the session, it brings that tab forward instead. Rows that cannot be resumed ignore the double-click.

### Changed

- **Resuming from a row's Resume button closes that session's open preview**, the same as the Resume button in the preview header.

## [0.37.0] — 2026-10-26

### Added

- **Turn hover previews off.** The new `portaterm.hoverPreview.enabled` setting (on by default) stops the popup from opening when you hover a file path or a pasted-image placeholder. Clicking a link still opens the file, and the change applies to open terminals at once.

## [0.36.2] — 2026-10-26

### Fixed

- **Moving through an agent's choices no longer counts as answering.** Arrow keys, Home/End, Page Up/Down and Tab used to clear a tab's waiting mark, so browsing Claude Code's options — or scrolling over its prompt, which the terminal sends as arrow keys — turned the tab to `running`, and the mark was gone for good a little later. Only a real answer, such as Enter, Escape, a digit or a letter, clears it now.
- **The view badge counts only tabs you can reach.** A waiting pane that had lost its tab kept the badge at 1 with nothing on screen to answer. Such a pane is no longer counted.

### Changed

- **The view badge names the waiting tabs.** Hover it to see which tabs are waiting, for example `1 agent is waiting: Sağ üst albüm etiketi`.

## [0.36.1] — 2026-10-26

### Fixed

- **Opening a tab no longer clears its agent's waiting mark.** Looking at a tab whose Claude Code waits for your approval or answer used to remove the yellow or purple dot and the view badge at once, so switching away lost track of it. The mark now stays until you actually type into the tab.

## [0.36.0] — 2026-10-25

### Added

- **The vault shows what each open session's agent is doing.** A session running in a tab now carries its state on the Tab mark, in its own colour: green `running` while the agent works, yellow `approve` when it waits for your permission, purple `answer` when it asked you a question, and blue `done` when it finished while you were looking elsewhere. Hover the mark for the full sentence. When a session runs in several panes, the most urgent state wins.

### Changed

- **A tab waiting on your answer has its own colour.** Its status dot is now purple, while a tab waiting for an approval stays yellow, matching the vault.
- **Vault titles line up.** The pin and Tab marks moved from in front of the title into their own column before the folder, so every title starts on the same line and a long title can no longer push the marks out of view.

## [0.35.0] — 2026-10-25

### Added

- **See which agent needs you.** A tab whose Claude Code or Cursor Agent is waiting for your approval or an answer now shows a yellow status dot until you respond, and the Portaterm view icon in the sidebar or panel carries a badge counting those tabs, so you notice even with the view closed. A turn that finished while you were looking elsewhere leaves a blue dot on its tab until you open it. Turn on `portaterm.agentNotifications.enabled` to also get a notification, with a **Go to Tab** button, when the agent is in a background tab, a hidden view or an unfocused window; `portaterm.agentNotifications.onTurnEnd` controls whether finished turns notify too. Claude Code detection needs `portaterm.agentHooks.claude.enabled`.

## [0.34.0] — 2026-10-25

### Added

- **Find in the terminal.** Press `Cmd+F` (`Ctrl+F` on Windows and Linux) to search the active terminal, scrollback included, which helps most with long agent output. Every match is highlighted and a counter shows where you are, as in "3 of 17". `Enter` and `Shift+Enter` step to the next and previous match, as do `Cmd+G` and `Shift+Cmd+G` on macOS or `F3` and `Shift+F3` elsewhere, and `Escape` closes the search. Toggles for match case, whole word and regular expressions sit next to the box (`Alt+C`, `Alt+W`, `Alt+R`). A single-line selection becomes the search text, and the search follows you when you switch tabs or panes.

## [0.33.0] — 2026-10-25

### Added

- **A settings button in the vault.** A gear now sits next to search in the vault header. Clicking it opens VS Code's Settings filtered to Portaterm, so worktree, session-restore and agent-hook options are one click away instead of a search through the Settings editor.

## [0.32.1] — 2026-10-25

### Fixed

- **Closing the last tab no longer opens a new one.** Closing the last terminal used to start a fresh one right away, so pressing `Cmd+W` again and again never got past Portaterm. Now the view shows its empty state with an **Open a terminal** button. Once the terminals are gone, the next `Cmd+W` reaches your editor and closes its tabs.

## [0.32.0] — 2026-10-25

### Added

- **Every tab running Claude picks up its conversation after a restart.** Until now only a pinned tab resumed the Claude session it was running; any other tab came back as a plain shell under its restored scrollback. Now every tab that was running Claude when the window went away types `claude --resume <id>` into its new shell and continues where it left off. The new `portaterm.sessionRestore.resumeClaude` setting picks which tabs do this: `all` (the default), `pinned` for the old behaviour, or `off`. Tabs started from the vault relaunch their agent as before.

## [0.31.0] — 2026-10-25

### Added

- **Drop files from Finder to insert their path.** Hold `Shift` and drop files or folders from Finder onto a terminal, and their full paths are typed at the prompt, quoted and followed by a space, the same way **Insert Path in Portaterm** does. Until now only drops from the Explorer worked, because a terminal panel cannot see where a dropped Finder file lives. Portaterm now reads the paths from macOS's drag data, and types them only when they match the files you dropped. This works on macOS only, since Windows and Linux keep no drag data that can be read after the drop.

## [0.30.4] — 2026-10-25

### Fixed

- **Restarting Claude in the same tab no longer adds an agent.** If you left Claude with `/exit` and ran `claude` again in the same tab, the tab row kept pointing at the session that had ended. The new session then appeared a second time in Worktrees as one running elsewhere, and the agent count went up with every restart. The tab row now switches to the new session. This only happened with Portaterm's agent hooks turned off; with them on, Claude already reported the new session itself.

## [0.30.3] — 2026-10-25

### Fixed

- **Each agent is listed once in Worktrees.** A Claude session started in a Portaterm tab could show up twice under its worktree: once as the tab's own row, and once more as a session running elsewhere (for example with a **CURSOR** label). Two open tabs then read as *4 agents*. Claude names its terminal before it records its session, so the first look found the agent but not the session, and that half answer was never looked at again. The tab row now picks up its session once Claude records it, and the duplicate disappears.

## [0.30.2] — 2026-10-25

### Fixed

- **No close warning for an agent that has finished.** Closing a tab or pane asked *"claude is still running here"* even when Claude had finished its reply and was waiting at its own prompt. Nothing is lost there, since the conversation is already saved and can be resumed. Portaterm now asks only while the agent is working or waiting for your approval. When you close the editor tab that holds the terminal, the longer undo window works the same way.

## [0.30.1] — 2026-10-25

### Fixed

- **A pinned tab stays in view.** Pinning a tab at the far right of a crowded tab bar moved it to the front, but the bar stayed scrolled to the end, so the tab you had just pinned was off-screen. The tab bar now follows a tab you pin or unpin to its new place.

## [0.30.0] — 2026-10-25

### Changed

- **Sessions open in a tab move to the top.** An AI Vault session that a terminal pane is running kept its place in the list, so the one in your active tab could sit below newer sessions. Rows with the **Tab** mark now come right after pinned sessions, and in **Agent** or **Folder** grouping their group moves up too.

### Fixed

- **This folder only works in folders with accented names.** In a folder whose name holds a character such as **ç** or **ş** (for example `PHP-8 Geçişi`), **This folder only** showed no sessions at all. macOS reports the terminal's folder in a different Unicode form than the agents record, so the two never matched. They are now compared in the same form.

## [0.29.0] — 2026-10-25

### Added

- **Close a tab with Cmd+W.** While a Portaterm terminal has focus, **Cmd+W** (**Ctrl+Shift+W** on Windows and Linux) closes the active tab, or only the focused pane when the tab is split. It used to close whatever file was open in the editor instead. It asks first when an agent is running and leaves pinned tabs open, just like the tab's close button. Plain **Ctrl+W** still reaches the shell, where it deletes the previous word.

### Changed

- **Closing a tab returns to the tab you used before it.** Closing the active tab, by keyboard or with its close button, used to jump to the first tab in the bar. It now goes back to the tab you were using before, the way VS Code's editor tabs work.

## [0.28.0] — 2026-10-23

### Added

- **The active tab stays in view.** With more tabs than fit in the tab bar, switching to a tab at the far end, or resuming a session into it, left it off-screen behind the right edge. The tab bar now scrolls the active tab into view whenever it changes, and also when Resume brings forward a session that is already open.
- **A +N mark counts the tabs past the right edge.** When tabs run off the right side of the tab bar, a muted **+N** mark at the right edge shows how many. It takes the waiting colour when one of those tabs needs your approval, and clicking it brings the next hidden tab into view.

## [0.27.3] — 2026-10-23

### Fixed

- **AI Vault rows no longer vanish and flash back.** Reading Cursor IDE history can time out while Cursor is busy writing its large state database. When that happened, every Cursor IDE row disappeared from the Vault and came back on the next read, flashing as if new. Codex and OpenCode had the same problem. A failed read now keeps the rows already shown and counts it under the unreadable note.
- **Empty Cursor chats are no longer listed.** Cursor records a chat for every new chat pane, even one you never typed into. These showed up in the Vault as **(untitled session)** rows. Only chats with at least one message are listed now.

## [0.27.2] — 2026-10-23

### Fixed

- **This folder only stays reachable in a narrow sidebar.** When the sidebar was too narrow for the AI Vault's Recent / Agent / Folder buttons and the **This folder only** checkbox, the checkbox was cut off and could only be reached by widening the sidebar. The strip now scrolls sideways instead.

## [0.27.1] — 2026-10-22

### Fixed

- **Starting an agent no longer leaves an empty terminal behind.** With an empty Terminal 1 open, starting an agent from the AI Vault's **+** opened Terminal 2 beside it. When the active tab is a fresh shell nobody has typed into, the agent now starts in that tab. Any other tab still gets a new one. Resume, Continue and **Start an Agent Here…** behave the same way.
- **New terminals no longer come up with an old session's name.** A tab opened with **+** in the tab bar could take the name of an agent session that had run under the same tab number earlier. A new tab now starts as **Terminal N**. Tab names still come back with their tabs after a reload. With session restore turned off, a name you gave a tab still comes back on the next tab with that number, as before, but agent session names no longer do.

## [0.27.0] — 2026-10-22

### Added

- **Tab and AI Vault names stay in sync.** Renaming a tab that runs an agent session also renames that session in the AI Vault, and renaming a session in the Vault renames the open tab running it. Clearing the name on either side clears it on both. For OpenCode and Codex the name is written to the agent's own store, as a Vault rename already was.

### Fixed

- **Rename Tab… starts from the name the tab shows.** The box opened with "Terminal 1" even when the tab showed the agent's title, such as the session's topic. It now opens with the title on the tab. Double-click rename also drops the leading `✳` or spinner mark, so it no longer ends up in the new name.
- **Renaming a session in the AI Vault works in editor-area terminals.** The Vault inside a terminal opened in the editor area ignored a rename; it now applies it like the sidebar and panel do.

## [0.26.2] — 2026-10-21

### Changed

- **The README's AI Vault section is up to date.** It now describes the **+** button that starts an agent from its group, the **Tab** mark and Resume going to the open tab, and **This folder only** being on by default, and calls the right-click item **Resume** instead of **Resume in New Tab**. No change to the extension itself.

## [0.26.1] — 2026-10-21

### Fixed

- **AI Vault rows line up.** The time at the end of a row took a different width depending on its text — "2m ago" was narrower than "13h ago" — so the folder name beside it shifted from row to row. Times now share one width, and the folder names and times form straight columns down the list.

## [0.26.0] — 2026-10-21

### Added

- **Start an agent from its group in the AI Vault.** With the Vault grouped by **Agent**, each agent's header shows a **+** button when you hover or focus it. It starts a new session of that agent in the workspace root, in a new tab, with the agent's default permission mode. The button appears only for agents installed on this machine, and not when no folder is open.

### Fixed

- **The Tab mark appears for agents started by Portaterm.** A Claude Code session started from the Vault's **+** button or from the Worktree view never got the **Tab** mark, because the running Claude process was not matched to its pane. It is now, so the mark appears and **Resume** brings that tab forward. macOS and Linux.

## [0.25.1] — 2026-10-21

### Fixed

- **The Tab mark appears for Claude Code started by hand.** A `claude` typed into a terminal with the Claude hooks off got a pin mark in a pinned tab but never the **Tab** mark, and **Resume** on it started a second agent instead of going to that tab. The Vault now matches the running Claude process to its pane for the Tab mark too, so the mark appears and Resume brings the tab forward. macOS and Linux.

## [0.25.0] — 2026-10-21

### Changed

- **The AI Vault starts scoped to the active terminal's folder.** **This folder only** is now on by default, so the Vault lists the sessions started in the focused terminal's folder (and its subfolders) instead of every project's. If you never changed the checkbox, it is turned on after this update; if you turned it off, it stays off. When the folder has no sessions, the Vault says how many are in other folders and offers **Show all sessions**, which turns the filter off.

## [0.24.0] — 2026-10-21

### Added

- **The AI Vault shows which sessions are open in a tab.** A session that a terminal pane is running — in the sidebar, the panel or an editor tab — carries a **Tab** mark before its title. The mark appears when the session is resumed or reported by its agent's hook, and goes away when the agent exits or the tab is closed.

### Changed

- **Resume goes to the tab that is already running the session.** Resuming a session from the Vault used to open a new tab every time, starting a second agent on the same conversation. If a pane is already running that session, Resume now brings it forward — revealing the sidebar, panel or editor tab it lives in — and only opens a new tab when none is. The Vault's right-click item is now called **Resume** instead of **Resume in New Tab**.

## [0.23.0] — 2026-10-20

### Added

- **Drag tabs to reorder them.** Drag a terminal tab onto another one to move it there; a line marks where it will land. Pinned tabs stay ahead of unpinned ones, so a tab can only be moved within its own group. The new order is kept across reloads and restarts.

## [0.22.0] — 2026-10-20

### Added

- **Pinned tabs pin their session in the AI Vault.** When a pinned tab is running an agent session, that session is listed first in the Vault — at the top of Recent, and at the top of its group in Agent and Folder — with a pin mark. Unpinning the tab returns it to its usual place. This works for sessions resumed from the Vault (all agents), for Claude Code started by hand in the tab (matched to its running process, no hooks needed; macOS and Linux), and for OpenCode started by hand once its hook reports the session.
- **A pinned tab resumes its Claude conversation after a reload.** If a pinned tab was running a Claude Code session you started by hand when the window reloaded or restarted, the restored shell runs `claude --resume <session>` at its first prompt, so the conversation continues where it was. Sessions resumed from the Vault already did this. macOS and Linux.
- **Restored tabs keep their title.** A tab comes back from a reload under the last title its process gave it (for example the one Claude sets), instead of "Terminal N", until the new process sets its own. Names you give with Rename Tab… were already kept.

### Changed

- **New website.** The extension's Homepage link now points to [portaterm.mhd.dev](https://portaterm.mhd.dev/) instead of the GitHub README, and the README links to it.

### Fixed

- **New Claude Code sessions reach the AI Vault within a second.** A Claude transcript write used to re-read every agent's store, and had to wait behind any Cursor read already running — both take seconds with a large Cursor history — so a session started in a terminal could take around 15 seconds to appear. Claude writes now re-read only Claude's store, and each agent's refresh runs beside the others instead of queueing behind them.

## [0.21.0] — 2026-10-20

### Added

- **Pin tabs.** Right-click a terminal tab and choose **Pin Tab**. Pinned tabs move to the start of the tab bar and show a pin in place of the close button, and closing them (including closing the tab's last pane) is refused until you **Unpin Tab**. Pins survive window reloads and restarts with session restore. Kill Terminal still closes a pinned tab on purpose.

### Changed

- **The tab bar is always shown.** A single terminal now opens as a "Terminal 1" tab with the `+` button and the tab's rename/close actions, instead of a bare terminal whose tab strip only appeared once a second tab existed.

### Fixed

- **No crash when the file tree checks ignored files outside a git repository.** `git check-ignore` exits before reading its input there, and the resulting broken-pipe error was uncaught in the extension host.

## [0.20.1] — 2026-10-19

### Fixed

- **The listing's README points at the stores.** The Marketplace and Open VSX pages still told users Portaterm was unpublished and to build it from source; Install now links to both listings, and the local `install:local` build is documented under Contributing.

## [0.20.0] — 2026-10-19

First Portaterm release, forked from AnyWhere Terminal 0.19.1.

### Changed

- **Renamed to Portaterm.** The extension ID is now `mhd.portaterm`, and commands, views, and settings moved from `anywhereTerminal.*` to `portaterm.*`. Settings are not migrated: copy any customized `anywhereTerminal.*` values to their `portaterm.*` equivalents.
- **Runs side by side with AnyWhere Terminal.** Agent-hook environment variables (`PORTATERM_*`), lock files, the OpenCode identity plugin, and `TERM_PROGRAM=Portaterm` no longer collide with the upstream extension when both are installed.
- **New icon** for the Activity Bar and the extension listing.

### Fixed

- **`TERM_PROGRAM_VERSION` reports the real extension version.** It looked the extension up by a non-existent ID and always fell back to `0.0.0`.

## [0.19.1] — 2026-09-08

### Changed

- **Worktree creation is more compact.** File choices stay on one line, routine files collapse separately from items needing review, and setup summaries show which commands are available and selected without changing consent defaults.
- **Creation adapts to the terminal panel.** Short panels use the full surface; wide panels place preparation beside launch settings with independent scrolling. The explicit Panel height action toggles VS Code's panel size without resetting the draft.

### Fixed

- **Narrow Worktrees and Vault views stay usable.** Header actions wrap without overlap, branch labels and status badges remain readable, and main/open chips keep their trailing alignment.
- **Creating another worktree is easier to find.** Populated repository lists keep a Create worktree action below their rows with proper tree keyboard navigation; main-only repositories retain their existing explanation and action.
- **Long create forms keep their actions accessible.** The title and footer stay outside the scrolling fields, and dense file/setup offers no longer expand unrelated routine choices.

## [0.19.0] — 2026-09-08

### Added

- **Git worktree workspace.** Browse worktrees across the workspace, see attached agents and recent activity, and open session previews directly from the tree.
- **Complete worktree tools.** Create worktrees from branches, refs, or pull requests; bring over selected files or changes; run setup steps; and safely lock, prune, remove, or repair worktrees.
- **Better agent integration.** Optional Claude Code and OpenCode observation provides clearer session identity and activity states. Tab rename is now available from the Command Palette and tab context menu.

### Changed

- **Terminals are organized by worktree.** Selecting a worktree shows its terminal tabs, and created or resumed sessions return to the correct worktree after reloads and split-pane changes.
- **Vault launch actions are simpler.** Claude Code, Codex, and OpenCode now use Resume or Continue; Fork actions have been removed.

### Removed

- **Cursor hook observation on Windows is temporarily unavailable** until native support is validated.

### Fixed

- **Session previews are more reliable and responsive** when reading live databases, missing sessions, symlinked worktrees, malformed timestamps, and rapidly changing data.
- **Terminal and worktree operations are safer.** Active agents receive better close warnings, while removal, branch deletion, split closing, and navigation avoid stale or conflicting state.

## [0.18.1] — 2026-08-24

### Changed

- **The AI Vault opens with the panel, and the file tree starts out of the way.** A fresh install now comes up with the Vault expanded and the file tree collapsed to its header strip — the sessions you came for are visible without a click. Both sections still remember whatever you last chose, so an existing layout is left alone.

### Fixed

- **Code blocks in a session preview no longer look shredded.** Every line inside a fenced block was painted with its own ragged highlight box that stopped at the end of the text, because VS Code's own webview stylesheet gives `code` a background and the browser paints one box per line of an inline element. Fenced code now shows a single clean panel.

## [0.18.0] — 2026-08-24

### Added

- **Cursor CLI and IDE history join the AI Vault.** Cursor rows now follow the same preview-first click / Enter / Space contract as Claude Code, Codex, and OpenCode, with `CLI` / `IDE` source badges. Explicit detail requests decode compatible CLI `store.db` root graphs, project JSONL mirrors, and Cursor IDE Composer records locally through bounded read-only snapshots; schema drift falls back to metadata-only detail. Only validated CLI rows expose explicit Resume through the detected `agent` / `cursor-agent` executable; IDE history, project mirrors, forged or stale entries, fork, cross-store Resume, and ACP embedding cannot receive CLI Resume capability.
- **Cursor sub-agents open their own transcript.** A Cursor `Task` / `Agent` step renders as an expandable `agent` card, and repeated calls to the same agent — a background launch plus its later resumes — collapse into a single card labeled with the agent's declared type and carrying its latest result, instead of one card per call. When the agent's saved transcript exists under the same project, expanding the card loads that child's own step-by-step history across all its turns; when no exact child exists, the card keeps the invocation's bounded prompt and result rather than inventing one. Child transcripts are view-only, are matched only inside the parent's own project, and never become Resume targets or standalone Vault rows — orphan project transcripts stay hidden.
- **Cursor Resume proves the session before it acts.** Resume and Copy Resume Command now read the chat's bounded store profile and require the stored agent identity to match the chat directory before anything else happens. A missing, locked, unsupported, or mismatched store refuses the action ahead of any executable probe — the clipboard is left untouched, no terminal is created, and the row stays in the list.
- **Optional Cursor Agent activity and approval status.** The machine-scoped `anywhereTerminal.cursorAgent.hooks.enabled` setting adds fail-open, exactly owned user hooks that report authenticated pane-local working/idle activity; current-screen command approvals show an action-required tab state, including narrow wrapped menus. Disabling removes the managed entries, clears semantic identity immediately, and returns tabs to bounded PTY-output activity. The hook observer never persists or exposes raw payloads, prompts, shell output, account identity, or transcript content.
- **Transcripts now read like the conversation you actually had.** Records the human never typed — background-task notifications, injected reminders, multi-kilobyte compaction blobs — no longer render as shouted USER messages: plumbing is dropped, and notifications and compaction summaries fold into their own quiet, collapsed items. The same classification feeds session titles, so a session is named after your first real prompt.
- **Act on any single message in a preview.** Every message carries a copy affordance offering Markdown, JSON, or the original untruncated record, and **Continue in New Session** starts a fresh session of the same agent seeded from that exact point — the stored session is left untouched.

### Fixed

- **Nested lists in preview markdown keep their structure.** A sub-list inside a transcript message used to flatten into its parent; indentation levels now render as actual nested lists.

## [0.17.9] — 2026-08-23

### Added

- **Copy anything out of a session preview with one click.** The preview header now carries three tidy rows — **Folder** (with the git branch beside it), **Session** (its id and transcript file), and **Activity** (age, messages, tokens) — and every value on them is click-to-copy, with a tick to confirm the copy landed. Hover any value to see its full, untruncated text; the folder row discloses the whole path, and the branch chip copies just the branch name.
- **Rename a session straight from its preview.** Double-click the preview title and type — the same inline editor the session list uses, so the name sticks the same way. Enter saves, Escape cancels, and clicking away saves. It's a double-click because a single click still drags the preview window around.

### Changed

- **The preview title row is quieter.** The branch chip moved down into the Folder row where the rest of the session's context lives, and the two "jump to previous / next user message" buttons are gone from the header. Jumping now happens on **Alt+↑ / Alt+↓** while a preview is open, leaving the title room to show an actual title.

### Fixed

- **Resuming a Claude session now restores the permission mode you were last in.** The vault read only the *first* permission mode a transcript ever recorded, so a session you'd switched into (say) plan mode resumed under whatever mode it started in hours earlier. It now reads the latest mode the transcript records. Your existing session list is rebuilt once on the next refresh so already-indexed sessions get the corrected mode.
- **Copying from the session preview is instant and always copies what you clicked.** Each copy used to travel to the extension host and trigger a full, uncached scan of every agent's session store — so clicking two values in quick succession left whichever scan finished last on the clipboard, which wasn't necessarily the one you clicked. The copy now happens in the preview itself, in the order you clicked, and nothing is scanned at all.
- **Session list titles now match what Claude Code itself shows.** A session you'd named yourself, or one Claude hadn't generated a title for yet, fell all the way through to its first message. The reader now follows Claude's own precedence — your custom title, then Claude's generated title, then the last prompt, then the first — matching Claude for 146 of the 150 most recent real sessions (the other 4 record no title at all).
- **Tab titles no longer redraw the whole tab bar ten times a second.** An agent animating a spinner in its terminal title drove a full tab-bar re-render on every frame, in every pane. Renders now happen only when a tab's title actually changes.
- **Opening a subagent preview no longer lands on the wrong session.** A headless `claude -p` run — the kind a hook spawns in the background — registered itself as a live session and, having just written its transcript, won the tie-break against the interactive session you were actually looking at. Headless runs are now filtered out of that match.

## [0.17.8] — 2026-07-13

### Added

- **Terminal tabs now show activity at a glance.** Each tab carries a small status dot: it pulses green while the terminal is producing output, sits grey when idle, and turns red once the process has exited. In a split tab the dot lights up if *any* pane is still working, so a long-running command in a background pane is visible without switching to it. The pulse honors your system "reduce motion" setting.

### Fixed

- **Pasting a screenshot into Claude Code on Windows now works from Ctrl+V.** On Windows a copied screenshot lives on the clipboard as a device-independent bitmap (DIB) that the webview's paste event can't see, so Ctrl+V appeared to do nothing. When a Windows paste carries no visible image or text, the extension now reads the image from the OS clipboard host-side and fires the paste signal Claude Code uses there (Alt+V) — so a screenshot pastes with a plain Ctrl+V. Plain text paste stays on the native path and is unaffected.
- **Pasting an image into an agent on Linux (X11) no longer stalls for ~2 seconds.** The extension writes the image to the X selection with `xclip`, which forks a background process that owns the selection; waiting on that process's inherited output pipe added a ~2s delay to every image paste. It now hands `xclip` the image over stdin and waits only until the selection is claimed, so the paste registers immediately.

## [0.17.7] — 2026-07-08

### Added

- **Rename any session in the AI Vault.** Right-click a session — Claude Code, Codex, or OpenCode — and give it a name that sticks. For Codex and OpenCode, whose CLIs keep a real, user-editable title, the new name is written straight into the CLI's own store (its SQLite index) with a WAL-safe, parameterized write, so the rename is authoritative everywhere — the CLI shows it too, not just the vault. Claude Code has no writable title field (its title is derived from the summary/first prompt), so its rename is kept as a private overlay inside the extension. If a native write can't land — the store is locked or the row is gone — the vault falls back to the overlay so your name still shows.
- **The vault is now live.** The session list auto-refreshes whenever any agent writes to its store on disk, so it stays current without a manual refresh (the refresh button remains as a fallback). Open a session's preview and it follows along: new messages append and auto-scroll while you're at the bottom, and a "N new messages" pill appears if you've scrolled up.
- **More detail in the session preview.** Each assistant message now shows the model it used and its token usage (plus the context-window size where the agent records it), and the preview header shows the session's git branch as a chip for the agents that record it (Claude Code, Codex).
- **A gentle highlight when something changes.** When a session in the list updates, or a new message lands in the open preview, it briefly glows in that agent's accent color and fades away — a quiet cue that something moved, easy to notice without pulling your focus. It honors the system "reduce motion" setting.

### Fixed

- **Pasting an image into Claude Code on Windows now works.** Claude Code binds image paste to **Alt+V** on Windows — plain Ctrl+V there is an ordinary text paste that never reads the clipboard image (Claude just prints "No image found in clipboard. Use alt+v…"). The extension had been sending Ctrl+V on every non-macOS platform, so image paste silently did nothing for Claude on Windows. The paste signal is now chosen per platform — empty bracketed paste on macOS, Alt+V on Windows, Ctrl+V on Linux — while Codex and OpenCode keep their fixed Ctrl+V everywhere. macOS and Linux behavior is unchanged.

## [0.17.6] — 2026-07-07

### Added

- **Paste images directly into Claude Code, Codex, and OpenCode.** Copy an image — a screenshot, an image from the browser, or an image file in Finder/Explorer — and paste it into an AI CLI running in the terminal; the CLI receives it as `[Image #N]`. The image bytes never cross the PTY: the extension mirrors the pasted image onto your OS clipboard (macOS, Linux via `wl-copy`/`xclip`, Windows via PowerShell) and emits the paste signal each CLI expects — Codex and OpenCode read a fixed Ctrl+V on every platform, while Claude uses its OS-native signal. Hovering the `[Image #N]` placeholder shows a preview of what you pasted. On macOS this also works with **Ctrl+V** (which isn't the system paste shortcut): the extension reads the clipboard image host-side for the preview, correctly resolving a copied image *file* to its contents rather than its generic file icon.

## [0.17.5] — 2026-06-28

### Fixed

- **Resuming a recent Codex session no longer fails with `invalid value 'managed' for '--sandbox'`.** Codex CLI 0.136 started recording a new, granular `managed` sandbox policy for sessions, but `codex resume -s` only accepts `read-only`, `workspace-write`, or `danger-full-access` — so resuming any `managed` session aborted before it started. The vault now maps a `managed` policy to the closest accepted mode (`workspace-write` when it grants write access, otherwise `read-only`) and drops the `-s` flag entirely for any unrecognized future policy type, letting Codex fall back to its configured default instead of crashing. The cached session list is rebuilt once on upgrade so previously-indexed sessions pick up the fix.

## [0.17.4] — 2026-06-21

### Added

- **Nested subagents now nest correctly in the session preview and the terminal popup.** Claude Code (v2.1.172+) lets a subagent spawn its own subagents — up to five levels deep. Previously the AI Vault preview and the in-terminal subagent popup flattened every subagent into the root session, so the tree was lost and the subagent count was off. They now reconstruct the real parent→child tree from each subagent's spawn id: the root shows only the subagents it launched directly, and expanding any subagent reveals the sub-subagents it spawned, recursively — including a new expand-in-place drill-down inside the terminal popup. Older sessions and the OpenCode/Codex readers are unchanged.
- **A resumed agent you quit now drops you into a shell instead of a frozen tab.** A vault-resumed agent (Claude Code / Codex / OpenCode) runs as the terminal's root process, so quitting it (e.g. Ctrl+C) used to exit the whole PTY and freeze the tab at "[Process exited]". The tab now automatically spawns your default shell in place, so input returns. The tab's identity flips to that shell, so reloading the window restores the shell rather than re-resuming the agent you already quit — but reloading while the agent is still running still auto-resumes it.

### Fixed

- **Long assistant messages are no longer truncated in the session preview.** Assistant transcript bodies were capped at 2000 characters and cut with an ellipsis, dropping the tail of long answers. Assistant bodies now render in full across the Claude Code, Codex, and OpenCode readers — your prompts and the agent's reasoning stay capped, and the timeline is still bounded by item count and the head/tail record windows.

## [0.17.3] — 2026-06-04

### Changed

- **README rebuilt around the AI Coding Vault.** The README now leads with the AI Vault and the coding-agent feature set — resume Claude Code · Codex · OpenCode sessions, the floating session preview, clickable paths, and file/image hover previews — with new screenshots of the Vault panel and the session preview. The vault privacy note was corrected: a non-authoritative, owner-only metadata cache (bounded session titles + working directories) is persisted under VS Code storage for an instant open, while full session content is read on demand and nothing leaves your machine. The OpenCode fork minimum version is corrected to ≥ 1.1.54.
- **Marketplace discovery keywords.** Added `ai`, `ai agent`, `coding agent`, `claude code`, `codex`, `opencode`, `windsurf`, and `antigravity` so the extension surfaces for AI-CLI searches on the VS Code Marketplace and Open VSX.

## [0.17.2] — 2026-06-04

### Added

- **Right-click a file-tree row for path actions.** A real file or folder row now opens an in-webview context menu: **Reveal in Finder / File Explorer**, **Copy Path**, **Copy Relative Path**, and **Delete** (moves to trash after a confirm dialog). Synthetic rows (search overflow/error, empty/loading states) and the root header don't open it. All actions are validated host-side against the active tree root and generation; relative paths use forward slashes on every platform.
- **Codex subagent sessions now nest inside their parent.** Codex stores each subagent run as a separate thread, so the vault listed them as standalone top-level sessions. Child threads are now hidden from the index and surfaced as expandable nested sub-sessions inside the parent's preview — matching how Claude Code and OpenCode sub-agents already appear. Parentage is read from Codex's SQLite graph metadata, falling back to JSONL session metadata, and degrades to the old flat behavior when neither is available.
- **See the questions an agent asked you — and your answers — in the session preview.** When a session uses the ask-the-user tool (Claude Code's `AskUserQuestion`, OpenCode's `question`, Codex's `request_user_input`), the preview now renders it as a distinct block instead of a bare "Question" chip: the question, the option(s) you picked, and a **click-to-expand** list of every option with its description (your choice highlighted). The block always stays visible — it's never collapsed inside a tool run. A question the session ended on shows **Awaiting answer**, and Codex secret answers are masked.

### Changed

- **Resuming from the session preview now closes it.** Clicking Resume in the AI Vault session preview resumes the session in a terminal and dismisses the floating preview in one step, instead of leaving it open over the terminal you just switched to.
- **Session preview no longer covers the terminal tab bar.** Whether floating or **maximized**, the preview now stops below the terminal tab strip (shown when 2+ terminals are open) so its tabs stay clickable. The floating card's top is clamped below the strip when anchored, restored, dragged, or resized upward; the maximized card starts at the strip's bottom instead of the viewport top. Both track the tab bar showing/hiding live.

### Fixed

- **Missing file links no longer interrupt the terminal.** Hovering a path that does not resolve now stays silent instead of opening an empty preview or showing "File not found", and clicking a nonexistent path now no-ops without an error toast.
- **Maximized session preview keeps a visible border.** When maximized, the preview filled the whole editor with a matching background and its 1px separator was clipped past the viewport edge, so it blended into the editor. The border now renders inside the viewport (`box-sizing: border-box`) as a clear separator.
- **The final assistant message no longer disappears from a long session preview.** When a turn ended with a tool call — e.g. an `AskUserQuestion` prompt or a closing `git status` — the run's concluding message was buried behind "Show N more", so the last visible item was a tool rather than the answer. A capped run now pins its concluding assistant message so it stays in view, and ask-the-user prompts break out of the run entirely.

## [0.17.1] — 2026-06-02

### Fixed

- **Pasted-image hover now previews the image you actually pasted.** The hover preview correlated the `[Image #N]` placeholder to its image by absolute paste order, but AI CLIs restart their `[Image #N]` counter every prompt while the terminal caches images for the whole session — so after your first prompt, hovering a new image showed an earlier one (e.g. paste image 1, send, paste image 2 → hover showed image 1). Placeholders now map to the most-recently pasted images by their position within the current prompt, so the newest tag always previews the newest image.

## [0.17.0] — 2026-06-02

### Added

- **Preview pasted images on hover.** When you paste an image into a terminal running an AI CLI (Claude Code, Codex, OpenCode), the tool renders a compact `[Image #N]` placeholder in the prompt. Hovering that placeholder now shows a preview of the image you actually pasted, so you can see what you attached at a glance. The image is captured in the terminal at paste time and rendered locally — nothing is sent anywhere, and the CLI's own paste handling is untouched. The preview fills the popup width with auto-scaled height and flips above the tag when there isn't room below it, reusing the existing floating hover-preview popup.

## [0.16.1] — 2026-05-31

### Changed

- **Fast, reliable hover tooltips in the AI Vault preview.** Its header buttons now use the same shared, body-mounted tooltip as the file tree instead of the native `title` attribute — which renders with long, OS-dependent delays inside VS Code webviews and is clipped by a panel's `overflow`. Tooltips appear immediately and can extend past the panel edge.
- **Collapsible vault groups and thinking blocks.** In Agent / Folder grouping each group header collapses (click or keyboard) to hide its rows; assistant "thinking" in the session preview now shows a one-line gist with a chevron to expand the full text.
- **Accessibility.** Sub-agent, team-member, and workflow/team group nodes in the session preview now expose proper screen-reader labels.

## [0.16.0] — 2026-05-29

### Added

- **AI Coding Vault** — a collapsible panel stacked above the file tree that lists your recent local AI-CLI sessions (Claude Code, Codex, OpenCode) and lets you **resume** them in a new terminal. Sessions are read live from each tool's own store on every open — metadata only (a bounded, never-persisted title preview; nothing is cached or sent off the machine). Includes client-side search and a **"This folder only"** filter scoped to the focused terminal's folder. Open it from the file-tree header button or the `AI Vault: Open` command.
- **Cross-platform session reading (Windows, Linux, macOS).** Store locations resolve per-OS from the home directory plus each tool's env overrides (`CLAUDE_CONFIG_DIR`, `CODEX_HOME` / `CODEX_SQLITE_HOME`, `XDG_DATA_HOME`). When the `sqlite3` CLI is missing (typically Windows), reads fall back to the built-in `node:sqlite` engine — no native dependency. A missing store or missing tooling degrades to an empty list, never an error.

### Changed

- **Smoother sidebar collapse.** The AI Vault and file tree now collapse/expand with a VS-Code-style pixel animation (matching the Outline/Timeline panes), so toggling one section no longer makes the other bounce. In left/right docks each section folds into a thin vertical strip with aligned, correctly-pointing chevrons.
- **AI Vault — redesigned for scanning.** Real agent brand icons (Claude / Codex / OpenCode) tinted by a per-agent accent, **grouping modes** (Recent, Agent, Folder — persisted), compact single-line rows with an icon-only Resume on hover, and a **right-click context menu** (Resume in New Tab, Open, Reveal in Finder, Copy File Path / Resume Command, Open Working Directory). Activating a row opens a **content-rich floating session preview** — first prompt, recent-activity timeline (tool / sub-agent steps), latest assistant message, and activity stats — read on demand per session.
- **Vault session preview — movable, persistent, and easier to navigate.** The floating preview now remembers its **size, position, and maximized state** across reloads and full VS Code restarts; **drag its header** to move it; and a **transient ↑ / ↓ control** appears while you scroll, auto-hiding when idle. "Scroll to first message" loads the entire session (paging through older windows, bounded by the read cap) before jumping to its true first message.
- **Vault preview — clearer nested sub-agent steps.** A spawned sub-agent now reads as a **highlighted, accent-bordered block** with an **`agent` badge** and its `@<name>` shown distinctly from the task description, instead of one run-on bold line. OpenCode sessions no longer **duplicate** the agent (e.g. `@asm-review-logic · Review logic architecture (@asm-review-logic subagent)`) — the redundant `(@… subagent)` suffix is stripped, and the agent name is **recovered even when OpenCode records it only in the title** (a frequently empty `agent` field). Custom agent names with spaces or slashes are handled too.
- **Terminal file hover preview — roomier overlay.** The hover popup opens **wider** (560 → 640 px), can be **dragged (header) and resized (corner grip)** for the current hover, and renders as a **panel-level overlay** so it can extend over the AI Vault / file tree instead of being clipped to the terminal. The footer stays pinned while the body scrolls. Geometry is no longer persisted — each hover starts fresh at the default size.

## [0.15.0] — 2026-05-28

### Added

- **Open Folder button** in the file tree header — browse another folder into the tree via a native picker, without reloading the workspace or touching terminals.
- **In-panel position menu** (top/bottom/left/right) replacing the QuickPick modal, with keyboard nav and ARIA `menuitemradio` semantics.
- Hover tooltips on header buttons, a bottom-position divider, a re-root pulse, and a collapse/expand animation. Collapsing the tree at left/right folds it into a thin vertical strip.

### Changed

- The file tree panel is **always present** — minimize it by collapsing the root row instead. Removed the Close button and the title-bar Toggle commands.

## [0.14.1] — 2026-05-27

### Fixed

- **Shell integration scripts now ship with the VSIX.** `0.14.0` excluded `resources/shell-integration/*` from the published package via a missing `.vscodeignore` allowlist entry, breaking every shell-integration injection at startup with `ENOENT` when the injector tried to copy `shellIntegration-env.zsh` etc. into the per-session temp ZDOTDIR. Added `!resources/**` to `.vscodeignore` and a `build:check-vsix` gate that runs `vsce ls` and asserts every runtime-required file is in the include set — wired into `pnpm package` so the same class of regression cannot ship again.

## [0.14.0] — 2026-05-27

### Added

- **Export terminal sessions to file.** Three new command-palette entries — `Export Current Tab Scrollback`, `Export Last Command`, `Export Command…` — write the focused tab's output to a user-chosen path via the workspace FS API (remote/virtual workspaces supported). Output is ANSI-stripped by default; pick `.ansi` for raw escapes. Per-command export uses OSC 633 shell integration to capture command-line + exit code + cwd alongside the output.
- **Shell integration auto-injected for bash, zsh, fish, pwsh.** Per-session nonce protects the OSC 633 `E` (command-line) marker against forged input. Vendored MIT-licensed VS Code scripts; user `--noprofile --norc` / `-NoProfile` flags are respected.

### Fixed

- **Bash and zsh terminals now source user `.bashrc` / `.zshrc` / `.zprofile` / `.zlogin` / `.zshenv` again.** The shell-integration injector was missing the `VSCODE_INJECTION=1` env var the vendored scripts gate user-rc sourcing on; terminals were starting with no user PATH, aliases, prompt, or functions. `USER_ZDOTDIR` now falls back to `$HOME` (zsh default) instead of empty string.
- **`Cmd+K` (clear scrollback) now also wipes the tracked-commands list** — closing the privacy boundary so `Export Last Command` / `Export Command` cannot surface output captured before the clear, and the boundary survives a window restart.
- **Empty prompt lines no longer accumulate above the restore divider on each reload.** The headless mirror's seed buffer was retaining each previous shell's final prompt; the new PTY's prompt now overwrites that row before the next snapshot.

## [0.13.0] — 2026-05-26

### Added

- **Terminal sessions survive window reload and VS Code restart.** Scrollback, names, cwd, and split layouts restore for sidebar, panel, and editor terminals. Cmd+R keeps the shell running; full restart shows the prior session read-only with a fresh shell beneath. Toggle via `anywhereTerminal.sessionRestore.enabled`.

### Changed

- **Editor terminal Cmd+R no longer kills the PTY.** Closing an editor tab schedules a 5 s grace-period destroy that the panel-serializer cancels on revive.
- **Collapsing the file tree shrinks the panel to its header strip** (top/bottom), so the terminal area reclaims the saved size instead of leaving a blank strip below the title.

### Fixed

- **File tree collapse state survives reload.** A minimized tree no longer pops back open on Cmd+R — the mount path now honors the persisted `expandedPaths` set for the root.
- **External reveal signals don't pop the tree open while collapsed.** Auto-reveal on editor-tab switch is a no-op; OSC 7 inside the workspace stays silent; OSC 7 outside re-roots the header while keeping the body collapsed. Same for workspace-folder changes.

## [0.12.1] — 2026-05-24

### Fixed

- **Closing one of two split panes now lets the survivor fill the full width again.** After closing one side of a 2-pane split (e.g. close right pane of a side-by-side layout), the surviving pane stayed clamped at ~50% width — window-resize couldn't grow it back. Root cause: the `.split-leaf { flex: 1 }` rule lived in `src/webview/split.css`, but that file was never imported into the webview HTML. So a lone leaf at the root of `tabContainer` fell back to `flex: 0 1 auto` and sized itself to the xterm canvas's stale half-width intrinsic size. Branch children were unaffected because the renderer writes inline flex ratios per child. The layout invariant (`flex: 1`, `min-width/height: 0`) now lives inline in `SplitContainer.ts` so it can't drift, and the dead `split.css` is removed.

## [0.12.0] — 2026-05-24

### Added

- **Live filesystem sync in the file tree.** Paste, rename, or delete a file from anywhere — VS Code Explorer, terminal, Finder, another editor — and the AnyWhere Terminal file tree refreshes within ~150 ms with no manual re-expand. Works for the workspace root AND for arbitrary directories the user navigates to (`/tmp/foo`, `~/projects/bar`, etc.). Built on a process-level pool of per-directory non-recursive `vscode.workspace.createFileSystemWatcher` instances shared across the sidebar, panel, and editor file-tree hosts, debounced 150 ms per path. ENOSPC/EMFILE on watcher construction is caught and logged; a soft cap warns at 500 watched directories.
- **Window-focus rehydrate.** When you alt-tab back to VS Code (or wake the laptop), every root and currently-expanded directory in the tree re-fetches automatically so any changes made while the window was unfocused show up immediately. Mirrors VS Code's own `ExplorerService` pattern around macOS sleep/wake event drops.
- **Search results refresh on filesystem changes.** The in-panel file-tree search controller drops its 60 s enumeration cache when an fs event lands inside its scope, so a paste-then-search workflow surfaces newly-created files without waiting for the cache to expire.
- **Folder dirty badge picks color from the highest-severity descendant.** A folder whose descendants are all untracked now renders GREEN (matching VS Code Explorer); a folder containing a conflict renders RED; mixed contents fall back through the severity ladder `conflicted > deleted > modified > renamed > added > untracked`. Both the folder name AND the `•` dot are tinted, and the dot is bumped to 18 px so it reads clearly alongside file rows. Previously every dirty folder rendered the modified yellow regardless of what was actually dirty inside.
- **Sub-folders show the correct color before you expand them.** The extension host now aggregates per-directory descendant dirty counts from the git provider and ships them with every directory listing, so a collapsed `docs/` folder full of untracked files lights up GREEN on first open — no manual expand required.

### Fixed

- **File-tree no longer blinks on every fs refresh.** Two independent blink sources eliminated: (1) `Tree.rebuildRows` previously did a wholesale `list.splice(0, oldLen, newRows)` that destroyed every DOM row on every change; replaced with a common-prefix + common-suffix diff so a single create/delete only re-splices the affected row. (2) `Tree.refresh` cleared `node.children` then re-rendered synchronously, flashing an "empty subtree" frame before the new children loaded; the intermediate render is now skipped so old rows stay in DOM until the diff-splice replaces them. Scroll position, selection, and focus are preserved across refreshes.
- **No more focus theft when clicking a file in VS Code Explorer.** `revealPath` previously called `tree.domFocus()` unconditionally — so every time `ActiveFileRevealer` fired on an editor change (e.g. user clicked a different file in Explorer), our tree grabbed keyboard focus from whatever the user was actually interacting with. The autoReveal path now only updates selection and scrolls the matching row into view; user-initiated reveals (OSC 7 from a terminal `cd`, "Reveal in File Tree" command) still focus the tree as before.
- **Auto-reveal no longer scrolls the viewport when the row is already visible.** Clicking through files in VS Code Explorer used to re-center the matching row on every click, even when it was already in view — jarring movement on rapid click-through. `Tree.revealElement` now bails out when the target row sits inside `[firstVisibleIndex, lastVisibleIndex]`; off-screen rows still scroll into the middle as before.
- **Folder badge clears correctly when all dirty descendants are cleaned.** A previously-dirty folder that got staged + committed (or whose dirty files were deleted) could stay tinted dirty forever for unexpanded subtrees, because no leaf walk would ever fire to reset the bucket. The host's authoritative "clean" stamp now explicitly clears the cached bucket on the next directory listing.
- **Watcher subscriptions no longer leak under concurrency or rapid root rotation.** Three concurrency hardening fixes: rapid `setRoot` rotations (A→B→C within ~150 ms) used to orphan host-side subscriptions because the unsubscribe carried a stale `rootGeneration`; concurrent `getChildren(samePath)` calls where one rejected used to tear down the shared subscription the surviving caller still needed; a subscriber callback disposing another mid-fanout used to still fire the disposed subscriber. Each path has dedicated regression tests.

### Internals

- New `src/providers/fsWatcherPool.ts` — singleton, refcounted by absolute path, injected into every `FileTreeHost` so the three concurrent hosts share OS watcher instances (`vscode.git`-style topology).
- New `src/webview/fileTree/folderDirtyState.ts` — `dominantDirtyStatus` helper + `FolderDirtyCounts` type, used by the renderer to pick the badge color.
- 4 new IPC message types (`request-subscribe-fs-changes`, `request-unsubscribe-fs-changes`, `fs-changes-invalidated`, `fs-rehydrate`) and a new optional `FileEntry.dirtyDescendantCountsByStatus` field.
- `Tree.flatRowEquals` helper drives the new diff-splice — compares full FlatRow shape (element + depth + expanded + hasChildren + matchData) so expand/collapse and other shape changes still re-render correctly.
- 4 specs landed: `fs-watcher-pool` (new), `fs-watcher-sync` (new), `folder-dirty-color` (new), `file-tree-rpc` (extended with subscribe/unsubscribe/invalidate/rehydrate requirements).

## [0.11.4] — 2026-05-23

### Added

- **VS Code-style git decorations in the file tree.** Files carry their git status as a single-letter badge (`M`, `A`, `U`, `D`, `C`, `R`) plus a color tint that follows the theme's `gitDecoration.*ResourceForeground` palette — modified yellow, untracked green, deleted red with strike-through, etc. Parent folders show a `•` indicator when any descendant is dirty (excluding `deleted` and `ignored`, matching VS Code Explorer). Works across sidebar, panel, and editor-tab file trees, driven by the built-in `vscode.git` extension — no separate dependency, and the tree degrades gracefully when git is disabled, uninstalled, or fails to activate.
- **Decoration updates land within ~100 ms.** Status changes from the editor, terminal, or external tools propagate through a debounced delta channel; multiple bursts coalesce into a single repaint per window. A monotonic per-path revision counter rejects out-of-order applies so a stale snapshot can't overwrite a fresher delta.

### Changed

- **Scrollbar gutter widened around the git status badge** so the `M`/`A`/`U` letter is never overlapped by the vertical scrollbar when the file list is scrollable.

## [0.11.3] — 2026-05-23

### Added

- **In-panel file-tree search.** New search icon in the file-tree header turns the header into a search input; type to fuzzy-match files inside the currently-focused folder (or the workspace root when nothing is focused). Two modes via toggle: **Filter** (only matches shown, ranked) and **Highlight** (all in-scope files, matches highlighted and sorted to top). Keyboard: `↑/↓` move between results, `Enter` opens the focused file, `Esc` exits search. Ranking uses a vendored subset of VS Code's `fuzzyScore` so results match VS Code Quick Open ordering.
- **Search excludes hidden / build artefacts / gitignored files.** Combined `files.exclude` + `search.exclude` user-setting globs are passed to the enumeration (so `node_modules`, `.git`, `.DS_Store`, dist artefacts never enter results), then `git check-ignore` drops anything matched by `.gitignore` (silently no-ops in non-git scopes). Up to 2000 files per scope; an overflow footer surfaces when the cap is reached.

### Changed

- **File tree now sorts directories before files** — alphabetic, locale-aware, case-insensitive within each group (e.g. `README` and `readme` sort together, `é` lands next to `e`). Matches VS Code Explorer's default. Applied at the `read-directory` RPC boundary; search results keep their own score/alphabetic ordering.

## [0.11.2] — 2026-05-23

### Added

- **Auto-reveal the active editor file in the File Tree.** Focusing an editor tab now expands ancestor folders, selects the file row, and scrolls it to the center of the tree — matching VS Code Explorer's `explorer.autoReveal`. Works across sidebar, panel, and editor file-tree hosts.
- **`anywhereTerminal.fileTree.autoReveal`** (`boolean | "focusNoScroll"`, default `true`) — set to `false` to disable, or to `"focusNoScroll"` to highlight the active file without scrolling the tree.
- **`anywhereTerminal.fileTree.autoRevealExclude`** (glob object, default `{ "**/node_modules": true, "**/bower_components": true }`) — paths matching any pattern (or whose ancestor folder matches) are skipped. Per-platform case sensitivity (case-insensitive on macOS/Windows, case-sensitive on Linux); invalid globs are dropped with a one-time console warning.

### Changed

- **Terminal vertical scrollbar is visible again and matches the file-tree style.** xterm v6's scrollbar was previously zeroed out via a 1px overview-ruler lane plus transparent slider colors. Those overrides are removed; `ThemeManager` now wires the slider to VS Code's `--vscode-scrollbarSlider-*` tokens, and `XtermFitService` stops reserving horizontal space for it — the scrollbar overlays the rightmost cells on hover/scroll instead of pushing columns inward.

### Fixed

- **No more background flicker when dragging a sidebar terminal wider.** `ResizeCoordinator` was re-classifying the webview as `panel` vs `sidebar` from the container's aspect ratio on every `ResizeObserver` tick and pushing that into `ThemeManager`, so once the user crossed the `width > height * 1.2` threshold the body background flipped between `--vscode-sideBar-background` and `--vscode-panel-background` (and xterm's `theme.background` followed). The real location is already baked into `data-terminal-location` at HTML-generation time, so the inference is removed entirely along with the unused `onLocationChange` callback and `WebviewShape` API.

## [0.11.1] — 2026-05-23

### Fixed

- **Cmd+Backspace / Ctrl+Backspace (kill-line) now works regardless of focus.** The shortcut was previously only routed through xterm.js's `attachCustomKeyEventHandler`, which only fires when xterm's hidden textarea has DOM focus. With the file tree open, clicking the tree shifted focus away from xterm, so `Cmd+Delete` in the terminal area became a no-op. Routed at the document-capture level alongside `Cmd+Left/Right` (start/end of line) and `Option+Left/Right` (word jump) so it reaches the active pane regardless of which sibling element holds focus.

### Changed

- **File-tree header root row** — uses the actual workspace folder name (no more `ALL-CAPS` text-transform, `0.05em` letter-spacing, or 11px font-size). The heading now reads as a normal folder name.
- **File-tree row indentation** matches VS Code Explorer's stepping: `paddingLeft = 20 + depth * 20px`. Step is `chevron-width (16) + flex gap (4) = 20px`, so a child row's leading glyph (chevron or file icon) sits roughly under its parent row's name first letter. Top-level rows sit just inside the header root name.

## [0.11.0] — 2026-05-23

### Added

- **Embedded File Tree panel.** Browse the workspace alongside the terminal without context-switching. Available in the sidebar, panel, and editor host — each location remembers its own open/closed state, position, and size independently. Defaults to visible on first install so the feature is discoverable.
- **Four positions per location** — `top`, `bottom`, `left`, `right`. Drag the resize sash on the edge facing the terminal to adjust; size is persisted per location. A move button in the header rotates through positions for the active host.
- **Toggle commands** — `AnyWhere Terminal: Toggle File Tree` (active focus) plus per-host variants `…Toggle File Tree (Sidebar)` / `…(Panel)` so commands routed from outside the webview land in the right place even when the user is focused elsewhere.
- **Reveal in File Tree** — command on terminal context (formerly "Reveal Working Directory in File Explorer"). Resolves the target via the extension-side cwd (OS process table), webview-side OSC 7 cwd, then last-known workspace root.
- **Drag a file row, drop on a terminal pane** — inserts the file's path at the cursor with shell-appropriate quoting. Re-uses the existing terminal drop handler.
- **VSCode-grade virtual scrolling and keyboard handling.** Powered by a vendored `vs/base/browser/ui/list/` (listWidget) under `src/vendor/vscode/` and a thin generic `Tree<T>` wrapper. Supports expand/collapse, arrow-key navigation, type-ahead, and WAI-ARIA Tree pattern (`role="tree"`, `aria-expanded`, `treeitem`).
- **`.gitignore` filtering** — directories and files ignored by git are hidden from the tree. Uses `git check-ignore -z --stdin` for batched NUL-delimited queries; falls back gracefully when git is unavailable.
- **Header with root folder + actions.** The header shows the workspace root name (click to expand/collapse) with a close button on the far right and the move button next to it. Root row is hidden from the virtual list so the header doubles as the root affordance.
- **Codicon-style chevron icons** via 2 inline SVG sprites. Codicon font is NOT vendored — bundle stays lean.

### Internals

- New `src/vendor/vscode/` tree mirroring upstream paths for future vendored widgets (inputbox, contextview, hover). Per-file Microsoft MIT headers preserved; full attribution in `THIRD_PARTY_NOTICES.md`.
- New `Tree<T>` wrapper with pluggable `ITreeDataSource<T>` + `ITreeRenderer<T>` interfaces mirroring AsyncDataTree's shape, so a future swap to the upstream async tree is a drop-in replacement.
- Extension ↔ webview RPC: `RequestReadDirectory` / `ReadDirectoryResponse` typed messages, batched per-request with `crypto.randomUUID()` IDs.
- Identity-stable `FileNode` cache in `FileSystemDataSource` — collapse + re-expand without re-fetch, with stale-async drop semantics on workspace root change.
- `FileTreeHost` companion object shared by the three terminal view providers (sidebar/panel/editor) — owns `rootGeneration`, workspace-folder change subscription, and the message-router fan-out.
- `FileTreeController` encapsulates webview-side bootstrap + the 5 router handlers (`readDirectoryResponse`, `workspaceRootChanged`, `toggle`, `setPosition`, `reveal`). `main.ts` constructs one controller per webview.
- `FileTreeSash` extracted from the panel — owns pointer capture, orientation math, and `--file-tree-size` updates.
- One-shot WebviewState migration from the legacy `fileTree` slot to per-location `fileTreeByLocation.sidebar` — runs synchronously on first `getState()`.

### Security

- OSC 7 cwd capture path is hardened: 16 KB encoded cap, 4 KB decoded cap, control-byte rejection, absolute-path check, and `(deleted)` suffix rejection.
- `git check-ignore` is invoked with `-z --stdin` (NUL-delimited stdin/stdout) — paths containing newlines or shell metacharacters cannot escape the protocol.



### Added

- **Tab rename.** Give any terminal tab a meaningful name by double-clicking the tab label (inline input). The custom name persists across window reloads (workspace-scoped). Clear the name (empty input) to revert to the live process title. OSC title updates continue to track the shell process but are subordinated to the custom name when one is set. Rename applies to root tabs only; split-pane process names are suppressed while a custom root name is active.

### Fixed

- **Hover preview markdown spacing** — the popup now matches VSCode's `.monaco-hover` compact margins. Previously, `white-space: pre` and browser-default heading/paragraph margins produced very airy popups (e.g. for `.reviews/round-1.md`). Switched to `white-space: normal; word-wrap: break-word` and applied VSCode's style budget: uniform `margin: 8px 0` for block elements, scaled-down heading sizes (h1 1.4em → h6 1em), tight `padding-left: 20px` on lists, and first/last-child margin resets. Fenced code blocks keep `white-space: pre` so long lines still scroll horizontally.
- **Hover preview "File not found" for paths wrapped by Claude Code / Codex CLI** — AI CLI tools emit their own `\n` + indent for continuation (not terminal soft-wrap), so `isWrapped` stays false and xterm pads the trailing cells with spaces. The prior heuristic required row 1 to fill the full column width, which never held for these CLIs. The path-join logic now uses last-token analysis (trailing non-whitespace must look like a tool-call prefix or contain an absolute-path root) and handles three continuation shapes: `"none"` (no join), `"marker"` (preserves whitespace seam for `· lines` regex), and `"in-path"` (strips row-1 trailing padding and row-2 leading indent).

## [0.10.0] — 2026-05-22

### Added

- **Hover preview for file paths in the terminal.** Hover over any clickable path and a 300 ms debounced popup shows the file's content with syntax highlighting (Shiki) and markdown rendering (markdown-it). Code is rendered with line numbers; the active line scrolls into view and gets a highlight bar when the path carries a line suffix.
- **Line-target suffixes recognised in the popup and on click**: `path:42`, `path:42:7`, `path(42,7)`, `path#L42`, `path:42-58` (line range), and Claude CLI's `Read(/abs/path · lines 180-299)` pattern. The popup scrolls the first line of the range to the centre.
- **Soft-wrap reassembly** — when a path wraps across terminal rows (e.g. `Read(...)` with a long absolute path), the link provider now joins the continuation rows so the hover and click resolve to the full path instead of just the visible fragment. Capped at 8 rows / 3000 characters and gated to tool-call prefixes or absolute-path tokens so unrelated full-width rows are never glued together.
- **"Open" button in the popup header.** Click to open the file in an editor tab — same flow as clicking the underlined path in the terminal.
- **Selectable popup content.** Text cursor inside the body; you can drag-select and copy out of the preview. Line numbers stay non-selectable so copy is clean.
- **Trust-policy gate with `Press Cmd / Ctrl to preview` override.** Dotfiles (`.env`, `.bashrc`), known-sensitive folders (`.git`, `.ssh`, `.aws`, `.gnupg`, `.kube`, `.docker`, `.config`, `node_modules`, `.terraform`, `.terraform.d`, `.npm`, `.gem`, `.azure`, `.bluemix`, `.helm`), and files outside the workspace are blocked from auto-preview. Pressing Cmd (macOS) or Ctrl (Win/Linux) during the hover overrides the block for that one file.
- New settings:
  - `anywhereTerminal.hoverPreview.delay` (default `300` ms, range 100–2000) — debounce before the popup fetches the file.
  - `anywhereTerminal.hoverPreview.blockSensitive` (default `true`, `scope: "application"`) — turn the trust policy on/off. Application-scoped so a hostile workspace cannot flip it via `.vscode/settings.json`.

### Security

- Trust bases are `initialCwd + workspaceFolders` only. Shell-emitted OSC 7 / OSC 633 cwd is NEVER used as a trust base — a hostile process emitting `cwd=/` cannot silently disable the override gate.
- Memory-bounded reads via `node:fs/promises.open()` + a pre-allocated 1 MB buffer. Even if a file is swapped under us between `stat` and read (TOCTOU), the buffer caps total bytes — large files surface as `too-large` rather than blowing up the extension host.
- Symlinks pointing into the workspace are treated as out-of-workspace (`requires-confirmation`) because the lexical path doesn't tell us where the target lives.
- The webview-side override gesture requires both an active `requires-confirmation` state AND a fresh `Meta` / `Control` key press — incidental modifier-held keystrokes (Cmd+C, Cmd+Tab) no longer trigger a re-fetch with `override: true`.
- Markdown rendering runs with `html: false, linkify: false, validateLink: () => false` (no inline HTML, no auto-linkification, no link clicks from inside the preview).
- IPC payloads are validated: paths > 4096 chars, NUL bytes, non-string fields, and oversized `sessionId` / `requestId` are rejected before the resolver runs.

## [0.9.1] — 2026-05-21

### Fixed

- **Clickable path opens the right file when the shell has `cd`'d into the same directory the path is named for.** Example: terminal cwd is `/some/.../a`, output line contains `a/file.md`. Previously the resolver joined them into `/some/.../a/a/file.md` (which didn't exist) and surfaced "File not found". The resolver now fans each cwd source into multiple candidates via VS Code's reverse-segment match algorithm, so both `/some/.../a/a/file.md` and `/some/.../a/file.md` are tried — the second one opens.
- Clicking an absolute path no longer generates a bogus `<cwd>/<full-absolute-path>` concatenation candidate (Node's `path.join` was silently double-rooting the path). Absolute paths now short-circuit to a single candidate.
- Symlinks to directories are correctly treated as directories and fall through instead of being passed to `showTextDocument` (which would error). Uses the `Directory` bit mask rather than strict equality on `FileType`.

### Added

- **Tilde-prefixed paths** (`~/foo.md`) are detected and expanded to the user's home directory.
- **`file://` URIs** (`file:///abs/path.md`, percent-encoded `file:///abs/foo%20bar.md`) are claimed by the terminal detector and decoded via `vscode.Uri.parse`.
- **Wider path detection** — the bare-path regex now accepts `#`, `&`, `=`, `%`, `:`, backslashes, and non-ASCII Unicode (CJK, accents, etc.). Quoted forms continue to capture paths with spaces or parentheses. Two new noise filters reject `<identifier>=<value>` (e.g. `Version=1.2.3.4`) and bare `<package>@<version>` specs (e.g. `react@18.2.0`); patch-file names like `react@18.2.0.patch` are preserved.
- **Workspace basename fallback** for `findFiles` — when a clicked path like `a/file.md` doesn't match the workspace glob, the resolver retries with just `file.md` and filters results that end with `/a/file.md`. Both searches share one 2-second timeout budget.

### Security

- `file://` URIs with a non-empty authority are rejected. Without this guard, a hostile process writing `file://attacker.example.com/share/x.md` to the terminal would have triggered an SMB connection (and potentially leaked NTLM credentials) on click via the Windows UNC path that `vscode.Uri.parse` produces.
- Decoded `fsPath` is screened for embedded NUL bytes so log diagnostics always match what `fs.stat` actually opens.

## [0.9.0] — 2026-05-21

### Added

- **Clickable file paths in terminal output** — detected paths (`src/foo.ts:42:7`, Python tracebacks, Windows `C:\path`, etc.) are underlined and open in VS Code on click, jumping to the parsed line/column. Modal confirm before opening files outside the workspace.
- Relative paths resolve even when the shell has `cd`'d into a subdirectory. The resolver reads the live cwd from the OS process table (Linux/macOS) and OSC 7 / OSC 633 reports, falling back to a workspace search with QuickPick disambiguation when multiple files match.
- New setting `anywhereTerminal.fileSearch.maxResults` (default `50`) caps the QuickPick list for monorepos with many duplicate filenames.

### Security

- Shell-reported cwd is treated as a resolution hint only, never as a trust base — the out-of-workspace confirm modal cannot be bypassed by hostile terminal output.

## [0.8.0] — 2026-05-11

### Removed

- Plain-click cursor positioning (added in 0.6.1) is removed. The custom hijack handler emitted arrow-key escape sequences whenever the user clicked, which leaked raw `^[[D` / `^[[C` characters into the terminal whenever the shell was not at a readline prompt — most reproducibly during shell startup, after switching panel tabs, in the middle of long-running commands, and on multi-line input. Without shell integration (OSC 133/633) there is no reliable signal for "shell is at a prompt", so the heuristic guards (idle window, first-input gate, wrapped-input range) could not close every case. `Alt+Click` (Option+Click on macOS) continues to move the cursor via xterm.js's built-in `altClickMovesCursor` default.

## [0.6.2] — 2026-05-11

### Changed

- Updated marketplace description and keywords for clearer discovery (mentions split panes, tabs, theming, WebGL, Cursor).

## [0.6.1] — 2026-05-10

### Added

- Click cursor positioning in the terminal pane (`ClickCursorHandler`) — click in the terminal to move the shell cursor. (Removed in 0.8.0 — see entry above.)

## [0.6.0] — 2026-05-09

### Added

- Cursor IDE integration — the extension now installs and runs against Cursor 3.2.21+ (VS Code 1.105.1 baseline). Includes host-compatibility spec and discovery docs.
- Asimov core skill set, MCP server configurations, and updated environment settings (preceding commit, shipped together with 0.6.0).

## [0.5.0] — 2026-05-07

### Added

- Bundled `asm` binary for build/test tooling.

### Changed

- Tab bar layout is now responsive — tabs collapse and overflow gracefully on narrow views.

## [0.4.0] — 2026-05-06

### Added

- Confirmation prompt before opening URLs from terminal output.

### Fixed

- `Cmd+Click` on URLs now opens links in the default browser instead of inside the editor.
- `Shift+Enter` and macOS line/word navigation keys (`Cmd+←/→`, `Option+←/→`, `Cmd+Backspace`) are intercepted correctly and forwarded to the shell.

## [0.3.2] — 2026-03-22

Release-only bump — same code as 0.3.1.

## [0.3.1] — 2026-03-09 → 2026-03-20

### Added

- Insert file path into the terminal via the Explorer right-click menu, plus `Shift+drag` from the Explorer.
- `Cmd+Backspace` (macOS) / `Ctrl+Backspace` shortcut to kill the input line (sends `Ctrl+U`).

### Changed

- Major refactor of the webview terminal:
  - Extracted `TerminalFactory`, split renderer, and flow control into dedicated modules.
  - Extracted `WebviewStateStore`, `ResizeCoordinator`, `MessageRouter` from `main.ts`.
  - Extracted `ThemeManager`, `BannerService`, `XtermFitService` from `main.ts`.
- Introduced skill locking and comprehensive webview terminal refactoring documentation.

### Fixed

- Acknowledgement routing for backpressure messages.
- Resize timer leaks on rapid pane changes.
- Render service guard for disposed panes.

## [0.3.0] — 2026-03-07

### Added

- Extension settings: `shell.macOS`, `shell.args`, `scrollback`, `fontSize`, `fontFamily`, `cursorBlink`, `defaultCwd`.
- Advanced theme integration that follows VS Code dark / light / high-contrast themes.
- Performance optimization pass: adaptive output buffering, WebGL hardening, overflow protection, per-session memory tracking.
- Right-click context menu inside terminal panes (clear, kill, new, split, close) and Escape key handling.
- Enhanced terminal status feedback and error handling — visible status banners on failure.

### Changed

- Improved context menu command targeting and terminal fitting; removed unused native clipboard commands.

## [0.2.5] — 2026-03-04 → 2026-03-07

### Added

- **Bottom Panel terminal view** — drop-in replacement for the built-in panel terminal.
- **Editor Terminal** — open a terminal as an editor tab via `WebviewPanel`.
- **Session Manager** — central registry coordinating sessions across Sidebar / Panel / Editor.
- **Multi-tab UI** — tab bar, switching, and keyboard shortcuts for multiple sessions per view.
- **Secondary Sidebar** support — move the terminal to the right pane via the command palette.
- **Split panes** — binary split tree, split container UI, drag-to-resize handles, recursive splitting.
- Split commands, keybindings (`Cmd+\`, `Cmd+Shift+\`), and pane focus management.
- Last-pane-close handling and visible separator between split panes.
- View-specific commands for Sidebar vs. Panel (tab bar buttons).
- Context menu actions on split panes: close, split vertical, split horizontal.
- Dynamic terminal location inference and theme application based on host view.
- View lifecycle resilience: terminals survive view collapse/show cycles.

### Changed

- Hide xterm.js native scrollbar in favor of VS Code's scrollbar styling.
- Refined deployment scripts.

### Fixed

- Ghost tabs caused by stale UUIDs after pane close.
- Wrong split-button icons in the title bar.
- Invalid tab restoration on view re-mount.

## [0.2.4] — 2026-03-04

### Changed

- General UI polish across the sidebar webview.

## [0.2.1] — 2026-03-04

Release-only bump (git tag `v0.2.1`).

## [0.2.0] — 2026-03-04

Release-only bump (git tag `v0.2.0`).

## [0.1.1] — 2026-03-04

### Added

- WebGL addon for xterm.js — GPU-accelerated rendering, smooth on Retina displays.
- Deployment scripts (`deploy`, `deploy:vsce`, `deploy:ovsx`, `deploy:patch`, `deploy:minor`).

### Fixed

- Double-input issue caused by duplicate keystroke listeners.

### Changed

- Disabled Biome's `useNamingConvention` lint rule for a more flexible naming style.

## [0.0.1] — 2026-03-03 → 2026-03-04

Initial scaffold — never published, but the foundation for everything that followed.

### Added

- Webview-hosted xterm.js terminal in the **Primary Sidebar** via Activity Bar entry.
- PTY integration through `node-pty` with `PtyManager` and `PtySession` for dynamic process management.
- IPC layer between extension host and webview with output buffering and flow control.
- Clipboard support (`Cmd+C` / `Cmd+V`).
- Project scaffolding: TypeScript, esbuild bundling, Biome linting, Vitest unit tests, VS Code integration tests.
- Initial design and planning documentation.

[v0.2.0]: https://github.com/huybuidac/anywhere-terminal/releases/tag/v0.2.0
[v0.2.1]: https://github.com/huybuidac/anywhere-terminal/releases/tag/v0.2.1
