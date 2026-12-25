# Bot Cards

An Orca sidebar panel with one card per bot. Inside each card are the bot's chats, the open work items
of each chat, and the workers on each item.

![Bot Cards at 380 px, made-up data](docs/panel-380-dark.png)

Based on Mission Control 0.2.0 by Junior Sartori (MIT): its look, its
status rules and its way of reading Orca. How items and their worker links are read follows Fleet Flow
by ClayGao (MIT). See [LICENSE](LICENSE).

## What it shows

- **Filters:** Working, Needs you, Done, Idle, Failed. Counts are chats plus standalone agents; items and
  workers inside a chat are not counted again. With no filter on, everything shows. The first open has
  Working, Needs you and Done on. The choice and folded cards are remembered.
- **Bots**, newest chat activity first. A chat takes the strongest status among itself, its items and its
  workers: Needs you, Working, Failed, Done, Idle.
- **Items** keep their own status word. A waiting one shows what it waits for, one that needs you shows the
  question.
- **Workers** sit in the item they are linked to (or were started for), else under the chat that started
  them. A worker started by a worker goes under the same chat. 30 minutes after it ends, a worker's card
  becomes part of "N finished".
- **Agents:** the ones no bot started, and any worker whose bot cannot be found.

Click a chat to open it, an item to open its chat, a worker or agent to open its workspace.

## Access

Capabilities: `agent:read`, `workspace:read`, `workspace:write` (only to open a workspace you click).
The worker is a Node process with your user account's access. It sends nothing over the network, and runs
only these `orca` commands (all with `--json`):

| Command | When |
|---|---|
| `agent list` | every refresh (3 s while the panel is open) |
| `orchestration worker-list --limit 100` | every refresh |
| `orchestration worker-list --terminal-state active --limit 100` | every refresh |
| `orchestration worker-list --terminal-state retained` and `reclaimable`, `--limit 100` | once a minute |
| `orchestration dispatch-show --task <id>` | once per worker and state, at most 16 a refresh |
| `orchestration task-list --run <id>` | when a worker on screen has no title yet |
| `bot list` | once a minute |
| `bot chats --bot <name> --all` | per bot, every 30 s or when one of its chats changes state |
| `bot item list --bot <name> --limit 100 [--cursor <c>]` | per bot, every 20 s or when one of its chats changes state |
| `bot chats open --chat <id> --bot <name> --focus` | only when you click a chat or item |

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
