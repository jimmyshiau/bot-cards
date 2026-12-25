<img src="media/logo.png" alt="" width="64" height="64">

# Bot Cards

An Orca sidebar panel with one card per bot. Inside each card are the bot's chats, the open work items
of each chat, and the workers on each item.

![Bot Cards at 380 px, made-up data](docs/panel-380-dark.png)

Based on Mission Control 0.2.0 by Junior Sartori (MIT): its look, its
status rules and its way of reading Orca. How items and their worker links are read, how questions are
answered on the card, and how an agent's messages are shown, follow [Fleet Flow](https://github.com/ClayGao/orca-fleet-flow) by ClayGao (MIT).
The computer's CPU figure and the small charts are from
[Agent Monitor Mimamori](https://github.com/0xskars/agent-monitor-mimamori) by 0xskars (MIT);
their levels, colors and look, and how a Mac's memory is counted, are from
[Fleet Monitor](https://github.com/mswdev/orca-fleet-monitor) by mswdev (MIT). See [LICENSE](LICENSE).

## What it shows

- **This computer's CPU and memory** at the top, with the last 15 minutes as a line; a gap means nothing was read.
  Colors give the level, and the tooltip names it: OK, Busy (CPU from 70%, memory from 75%), Strained (85%, 88%)
  and Critical (95%). On a Mac, memory is counted as Activity Monitor does, and its level follows the kernel's memory
  pressure: Strained on warning, Critical on critical, and Busy from 90% used.
  The button at the end of the title line hides and shows them, and the choice is remembered. The lines are kept in
  memory only. Unlike the figures on the bot cards, these are the whole computer's.
- **The same two figures in the status bar**, as in `CPU 19% · RAM 69%`: yellow when either is Busy or Strained, red
  when Critical, with the details in the tooltip. Pressing it, or the command "Bot Cards: Open", opens the panel.
  Hiding the two cards hides it too.

  ![Each level, made-up data](docs/levels-380-dark.png)
  ![The same in light](docs/levels-380-light.png)

- **Filters:** Working, Needs you, Done, Waiting, Idle, Failed. Counts are bot chats, by their strongest
  status; Waiting counts the waiting and planned items themselves. With Waiting on, a chat with such an item
  shows whatever its status; if nothing else lets it through, only those items show, under a gray title. With
  no filter on, everything shows. The first open has all but Idle and Failed on. The choice and folded cards are remembered.
- **Bots**, newest chat activity first. A chat takes the strongest status among itself, its items and its
  workers: Needs you, Working, Failed, Done, Waiting, Idle.
- **CPU and memory** of a bot are at the right of its second line: its chats, the terminals in its home folder and
  the workers it started, with everything those run. CPU is the share of the whole machine. The tooltip lists each
  chat and worker. A worker that runs in a terminal outside the bot's home is not included: Orca does not say whose
  terminal it is.
- **Items** keep their own status word. Every open item shows, also when its chat is closed; one without a chat
  sits under Home. A waiting one shows what it waits for, one that needs you shows the
  question.
- **Workers** sit in the item they are linked to (or were started for), else under the chat that started
  them. A worker started by a worker goes under the same chat. 30 minutes after it ends, a worker's card
  becomes part of "N finished". A worker given follow-up tasks has one card, about its newest task.

Agents no bot started are not shown, nor is a worker whose bot cannot be found.

Click a chat to open it, an item's title or its speech bubble to open its chat, a worker to open its
workspace. A chat line has the same bubble while you point at it or focus it.

## Messages

The small arrow on a worker or a chat line opens that agent's newest messages inside the card, and closes them
again. Every card starts closed. Runs of tool calls show as one line such as "Bash ×3", without what went in or
came out. Messages are shown as text: HTML, images and links are not turned into anything.

![A worker's messages, made-up data](docs/messages-380-dark.png)

Only an open card is read, and only while the panel is visible: when it opens, when the agent's status changes, and
every few seconds while the agent works. Nothing is stored.

## Answering a question

**When you press an answer, the plugin sends a message to a chat.** It goes to the chat that asked, in your
name, as the words you chose or typed plus one line that names the item and the question.

![An answer counting down, made-up data](docs/answer-380-dark.png)

- One question with one answer: pressing an option, or Enter in "Other…", is the answer. Several questions,
  or several picks: choose first, then press Send.
- Every answer waits 3 seconds, with Undo. Hiding or closing the panel in that time sends nothing.
- Right before sending, the item is read again. If the question changed, was answered, or its chat closed,
  nothing is sent and the card shows the new state.
- An answer is sent once. If Orca does not confirm it, the card says it may have been sent and offers
  "Open chat", and "Try again" when Orca can repeat that same send without sending it twice.
- Only "Open chat" is offered when the chat is closed, the question was asked in another chat, or it cannot
  be read exactly. Permission prompts, and chats that wait without an item, are answered in the chat.

Nothing is ever sent on load, on refresh or by itself.

## Access

Capabilities: `agent:read`, `workspace:read`, `workspace:write` (only to open a workspace you click).
The worker is a Node process with your user account's access. It makes no network requests of its own, and runs
only these `orca` commands (all with `--json`):

| Command | When |
|---|---|
| `agent list` | every refresh (3 s while the panel is open) |
| `orchestration worker-list --limit 100` | every refresh |
| `orchestration worker-list --terminal-state active --limit 100` | every refresh |
| `orchestration worker-list --terminal-state retained` and `reclaimable`, `--limit 100` | once a minute |
| `orchestration dispatch-show --task <id>` | once per worker and state, at most 16 a refresh |
| `orchestration task-list --run <id>` | when a worker on screen has no title yet |
| `agent read <session> --limit 60` | reads an agent's messages: only for a card whose arrow you opened, as described above |
| `diagnostics memory` | every 10 s while the panel is visible, for the bot cards |
| `bot list` | once a minute |
| `bot chats --bot <name> --all` | per bot, every 30 s or when one of its chats changes state |
| `bot item list --bot <name> --limit 100 [--cursor <c>]` | per bot, every 20 s or when one of its chats changes state |
| `bot item show <uid> [--after <event>]` | for a question on screen, when it appears or its item changes, and right before an answer is sent |
| `plugin open <this plugin> --panel bot-cards` | only when you press the status bar item or run "Bot Cards: Open" |
| `bot chats open --chat <id> --bot <name> --focus` | only when you click a chat, an item's title, a speech bubble or "Open chat" |
| `agent send --id <chat> --text=<answer> [--retry-request <id>]` | **sends a message**: only when you answer a question; the retry only when you press "Try again" |

### In the background

The plugin records this computer's CPU and memory every 10 s for as long as it is enabled, with the panel open or not,
for the status bar item and so that the two charts are there when you open the panel. That is Node's `os` and, on a
Mac, two system programs: `/usr/bin/vm_stat`, and
`/usr/sbin/sysctl -n hw.memsize vm.swapusage kern.memorystatus_vm_pressure_level`. The last 15 minutes are kept in
memory only. Everything else above runs only while the panel is visible or when you press something.

To stop it, hide the two cards with the button at the end of the title line. That hides the status bar item as well;
showing the cards brings all of it back. After Orca restarts, the item shows and the recording runs until a panel is
opened and tells the worker that the cards are hidden.

At most 6 old bot copies are refreshed in one round. For bot pictures it reads `~/.orca/bots/*/bot.json`,
`avatar.png` and Orca's own mascot images; on a Mac, `/usr/bin/sips` shrinks uploaded pictures.

## Development

```sh
orca plugin types .        # typings, needed once
orca plugin test .
orca plugin validate .
npx -p typescript tsc -p .
node dev/shots.mjs         # draws docs/*.png from dev/fixtures.ts in headless Chrome, and checks clicks and keys
```
