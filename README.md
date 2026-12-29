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
their levels, colors and look, how a Mac's memory is counted, how the GPU is read, and the temperature script are from
[Fleet Monitor](https://github.com/mswdev/orca-fleet-monitor) by mswdev (MIT), whose temperature sensor keys come from
[Stats](https://github.com/exelban/stats) by Serhiy Mytrovtsiy (MIT). See [LICENSE](LICENSE).

## What it shows

- **This computer's CPU, memory and GPU** at the top, with the last 15 minutes as a line; a gap means nothing was read.
  Colors give the level, and the tooltip names it: OK, Busy (CPU and GPU from 70%, memory from 75%), Strained
  (85%, 88%) and Critical (95%). On a Mac, memory is counted as Activity Monitor does, and its level follows the kernel's memory
  pressure: Strained on warning, Critical on critical, and Busy from 90% used.
  The CPU card also has the CPU's temperature, and the GPU card the GPU's model, memory and temperature. A temperature is Busy
  from 80 °C, Strained from 90 and Critical from 100. What a computer does not give is left out, down to the whole GPU
  card. On a Mac, GPU memory is part of the computer's memory and is already in the Memory card.
  With several GPUs each has a card of its own, `GPU 1`, `GPU 2` and so on, always in the driver's order; one that stops
  answering takes only its own card with it. The tooltip has the full model name.

  | | CPU temperature | GPU model, use, memory and temperature |
  |---|---|---|
  | Mac | chips M1 to M6, A18 Pro and Intel | yes; temperature for the same chips, and only with one GPU, because the sensors do not say whose it is |
  | Windows | no: its sensor needs administrator rights | NVIDIA, on a computer without a battery |
  | Linux | no | no |

  The button beside the gear hides and shows them, and the choice is remembered; it stops nothing. The lines are kept in
  memory only. Unlike the figures on the bot cards, these are the whole computer's.
  ![Each level, made-up data](docs/levels-380-dark.png)
  ![The same in light](docs/levels-380-light.png)
  ![Two GPUs, made-up data](docs/gpus-380-dark.png)

- **CPU and memory in the status bar**, if you turn it on: as in `CPU 19% · RAM 69%`, yellow when either is Busy or
  Strained, red when Critical, with the details in the tooltip. Pressing it, or the command "Bot Cards: Open", opens the
  panel.
- **Settings:** the gear at the end of the title line opens two switches, which Orca's own Settings page shows as well.
  - *Background monitoring*, on at first: records the charts while the panel is closed. Off, the figures are read only
    while the panel shows them.
  - *Status bar item*, off at first. It needs background monitoring.

  ![The settings](docs/settings-380-dark.png)

- **Filters:** Working, Needs you, Done, Waiting, Idle, Failed. Counts are bot chats, by their strongest
  status; Waiting counts the waiting and planned items themselves. With Waiting on, a chat with such an item
  shows whatever its status; if nothing else lets it through, only those items show, under a gray title. With
  Waiting off and another filter on, waiting and planned items are not drawn, except one with a worker whose status is on;
  their chat stays. With no filter on, everything shows. The first open has all but Idle and Failed on. The choice and folded cards are remembered.
- **Bots** by status: Needs you, Working, Failed, Done, Waiting, Idle, and of the same status the newest activity first.
  The chats of a bot, what is inside a chat, and the workers of an item go the same way. A chat takes the strongest status
  among itself, its items and its workers, and a bot that of its chats. With a filter on, both go by what is left of them,
  and show that status. Nothing moves while you type an answer, one counts down or the pointer is pressed, and what you
  are looking at stays where it is.
- **CPU and memory** of a bot are at the right of its second line: its chats, the terminals in its home folder and
  the workers it started, with everything those run. CPU is the share of the whole machine. The tooltip lists each
  chat and worker. A worker that runs in a terminal outside the bot's home is not included: Orca does not say whose
  terminal it is.
- **Items** keep their own status word. An item is under the chat that works on it: the one that asked its open question,
  else the one that started its newest worker, else the one that made it. The first two only while that chat is open. If
  it is not the one that made it, the tooltip of the item's title names that one too. Every open item shows, also when
  its chat is closed; one without a chat sits under Home. A waiting one shows what it waits for, one that needs you shows the
  question.
- **Workers** sit in the item they are linked to (or were started for), else under the chat that started
  them. A worker started by a worker goes under the same chat. 30 minutes after it ends, a worker's card
  becomes part of "N finished". An item that needs you keeps the newest finished worker of each workspace, at most 4
  older ones, so that you can get to what you have to review. A worker given follow-up tasks has one card, about its newest task.

Agents no bot started are not shown, nor is a worker whose bot cannot be found. Orca's own background runs in a bot's
home, "Look around" and "Tidy-up", are not chats and are not shown either; their CPU and memory count for the bot.
A worker that runs in a bot's home has only its worker card.

Click a chat to open it, an item's title or its speech bubble to open its chat, a worker to open its
workspace. A chat line has the same bubble while you point at it or focus it. For what Orca does not list as a chat, the
click opens the bot's workspace instead, and the tooltip says so: a chat started a moment ago, an agent in a terminal in
the bot's home, or an item whose chat is gone. If something cannot be opened, a line at the
top says why. It goes when you close it, when you open something else, or after 15 seconds.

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
- With several questions, Send works as soon as one is answered, and `1 of 3 answered` is next to it. Only what you
  answered is sent; a recommended option is never sent for you. The message ends with a line that names the questions
  you have not answered yet. The card then shows what was sent, and what is left open can still be answered. No question
  is sent twice.
- Every answer waits 3 seconds, with Undo. Hiding or closing the panel in that time sends nothing.
- It goes to the chat that asked and to no other, also when another chat of the bot made the item.
- Right before sending, the item is read again. If the question changed, was answered, or its chat closed,
  nothing is sent and the card shows the new state.
- An answer is sent once. If Orca does not confirm it, the card says it may have been sent and offers
  "Open chat", and "Try again" when Orca can repeat that same send without sending it twice.
- Only "Open chat" is offered when the chat is closed, the item was handed over after the question, or it cannot
  be read exactly. An item that needs you without a question shows its note and "Open chat". Permission prompts, and chats that wait without an item, are answered in the chat.

![One of three questions answered, made-up data](docs/parts-400-dark.png)

Nothing is ever sent on load, on refresh or by itself.

### When you write in the chat instead

A question that was asked before a new message in its chat folds to one line. While the chat replies, the item reads
Working, with `New message in the chat`, and counts as Working. After the reply it is Needs you again, still folded,
marked `Asked before the last message`. Press the line to see the question and its buttons; they still work. As soon as
the bot asks something new or changes the item, the card is open again. A question you are answering never folds, nor one
you have answered in part. Only the drawing changes: the plugin does not close, answer or edit anything.

![Folded while the chat replies, made-up data](docs/since-400-dark.png)

Orca does not say who wrote a message, so the plugin goes by what it can tell. Mail from bots, workers and items, Orca's
own notes, answers sent from a card and messages from Slack do not count. When it is not sure, the card stays open.

- The first run of an automation in a chat, or a message another agent sends with `orca agent send`, looks like any
  other message and folds the question too.
- Words that were already said in the chat do not count, because a repeating automation sends the same ones each time.
  A short text you repeat, such as "ok", therefore leaves the card open.
- A message sent while the panel was closed counts too: when you open the panel, the plugin looks for new messages below
  the last one it knew. Orca does not say which turn a message belongs to, so if several turns ran meanwhile, a question
  asked in one of them stays open, even when you wrote after it.
- A message sent while the chat was busy folds only questions from before that turn.
- The card also stays open when the plugin started in between or had not yet read the chat at rest, when the last known
  message was the same as another one or is no longer among the newest 60 entries of the chat, and after a message with
  only a picture or a slash command.

## When Orca's command line tool cannot be started

The plugin asks Orca through the command line tool that comes with it. While Orca updates itself, that tool can be
missing for a moment. The panel then says so in one line, keeps the last known bots on screen, dimmed and marked
`not current`, and tries again by itself: after 1, 2, 4 and 8 seconds, then every 10 while the panel is open. An answer
you press meanwhile is not sent, now or later, and the card says so.

The tool is `bin\orca.exe` (`bin/orca` on a Mac) in the resources folder Orca names in `ORCA_APP_RESOURCES_PATH`. Without
that the plugin looks in the folders around the program it runs in, then in the usual ones: `/Applications/Orca.app` on a
Mac, `%LOCALAPPDATA%\Programs\orca` and `%ProgramFiles%\orca` on Windows. Last come the folders on `PATH`, on Windows only
full paths with a drive letter. It never takes `Orca.exe` in the app's own folder, which is the app, and never looks in
the current folder. If the line stays, `orca plugin logs jimmyshiau.bot-cards` shows where it looked, without your user name.

## Access

Capabilities: `agent:read`, `workspace:read`, `workspace:write` (only to open a workspace you click), `settings:own` (its
two switches).
The worker is a process with your user account's access. It makes no network requests of its own, and runs
only these `orca` commands (all with `--json`):

| Command | When |
|---|---|
| `agent list` | every refresh (3 s while the panel is open) |
| `orchestration worker-list --limit 100` | every refresh |
| `orchestration worker-list --terminal-state active --limit 100` | every refresh |
| `orchestration worker-list --terminal-state retained` and `reclaimable`, `--limit 100` | once a minute |
| `orchestration dispatch-show --task <id>` | once per worker and state, at most 16 a refresh |
| `orchestration task-list --run <id>` | when a worker on screen has no title yet |
| `agent read <session> --limit 60` | reads an agent's messages: for a card whose arrow you opened, as described above; and when a chat with an older open question has had a new turn, to see whether a new message came (up to 6 tries while working and 6 after; never while the panel is closed) |
| `diagnostics memory` | every 10 s while the panel is visible, for the bot cards |
| `bot list` | once a minute |
| `bot chats --bot <name> --all` | per bot, every 30 s or when one of its chats changes state |
| `bot item list --bot <name> --limit 100 [--cursor <c>]` | per bot, every 20 s or when one of its chats changes state |
| `bot item show <uid> [--after <event>]` | for a question on screen, when it appears or its item changes, and right before an answer is sent |
| `plugin open <this plugin> --panel bot-cards` | only when you press the status bar item or run "Bot Cards: Open" |
| `bot chats open --chat <id> --bot <name> --focus` | only when you click a chat, an item's title, a speech bubble or "Open chat" |
| `agent send --id <chat> --text=<answer> [--retry-request <id>]` | **sends a message**: only when you answer a question; the retry only when you press "Try again" |

### In the background

With *Background monitoring* on, the plugin records this computer's CPU and memory every 10 s for as long as it is
enabled, with the panel open or not, so that the charts are complete when you open the panel. That is Node's `os` and, on a
Mac, two system programs: `/usr/bin/vm_stat`, and
`/usr/sbin/sysctl -n hw.memsize vm.swapusage kern.memorystatus_vm_pressure_level`. The last 15 minutes are kept in
memory only. Everything else above runs only while the panel is visible or when you press something.

About every 30 s it also reads the GPU and the temperatures, with these programs, always by their full path and with
these arguments. CPU and memory never wait for them.

| Program | For |
|---|---|
| `/usr/sbin/ioreg -r -d 1 -w 0 -c IOAccelerator` | a Mac's GPUs: model, use and memory |
| `/usr/bin/osascript -l JavaScript -e <script> <keys>` | a Mac's temperatures: the fixed script in [src/mac-temperature.ts](src/mac-temperature.ts), which only reads sensors |
| `C:\Windows\System32\nvidia-smi.exe --query-gpu=index,utilization.gpu,memory.used,memory.total,temperature.gpu,name --format=csv,noheader,nounits` (older drivers: `C:\Program Files\NVIDIA Corporation\NVSMI\`) | NVIDIA GPUs on Windows |
| `C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe`, printing `SystemInformation.PowerStatus.BatteryChargeStatus` | once, and only where `nvidia-smi.exe` is: with a battery the GPU is not asked, because that would wake a laptop's sleeping GPU |

To stop all of this, turn off *Background monitoring*. Then these figures are read only while a panel is open with its
computer cards shown, and no timer or program runs otherwise.

At most 6 old bot copies are refreshed in one round. For bot pictures it reads `~/.orca/bots/*/bot.json`,
`avatar.png` and Orca's own mascot images; on a Mac, `/usr/bin/sips` shrinks uploaded pictures.

## Development

```sh
orca plugin types .        # typings, needed once
orca plugin test .
orca plugin validate .
npx -p typescript tsc -p .
node dev/shots.mjs         # draws docs/*.png and the pictures in media/ from dev/fixtures.ts in headless Chrome, and checks clicks and keys
```
