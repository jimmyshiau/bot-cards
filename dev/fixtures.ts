// Made-up bots, chats, items and workers for the browser preview. Nothing here is real.
import { buildBoard, ownersOf, type BoardInputs, type RawAgent, type RawChat, type RawItem, type RawWorker } from '../src/model'
import { pickTalk } from '../src/talk'
import { usageOf } from '../src/usage'
import type { AskView, Board, Gpu, Machine, Pressure, Usage } from '../src/protocol'

const uidOf = (n: number) => `0a1b2c3d-0000-4000-8000-${String(n).padStart(12, '0')}`
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

export const LOST = "Bot Cards cannot find Orca's command line tool. It keeps trying; if Orca was just updated, this can take a moment."

/** The same while Orca's tool cannot be started, as a worker says it that knows the bots, or one that just started. */
export function lostBoard(now: number, knows: boolean): Board {
  const inputs = sampleInputs(now)
  return buildBoard({ ...inputs, bots: knows ? inputs.bots : [], errors: [LOST], old: { since: knows ? now - 180_000 : null } })
}

/** `taken`: another chat started the newest worker of item 41, and another one asked the question of item 12.
 * `messages`: chats, by number, that a message came into half a minute ago, and whether they are still on it. */
export function sampleBoard(now: number, messages: Record<number, 'replying' | 'over'> = {}, taken = false): Board {
  const inputs = sampleInputs(now)
  if (taken) {
    inputs.workers.find((w) => w.dispatchId === 'w1')!.creatorSessionId = id(2)
    inputs.itemsByBot.Release[0].askedBy = id(21)
  }
  const at = now - 30_000
  for (const [n, state] of Object.entries(messages)) {
    inputs.since = { ...inputs.since, [id(Number(n))]: { at, replying: state === 'replying' } }
    const pane = inputs.agents.find((a) => a.orcaSessionId === id(Number(n)))!
    Object.assign(pane, { state: state === 'replying' ? 'working' : 'done', updatedAt: at })
  }
  return buildBoard(inputs)
}

/** What the made-up boards are written with; times are minutes before `now`. */
function makers(now: number) {
  const ago = (min: number) => now - min * 60_000
  const chat = (n: number, title: string, min: number, lastSaid: string | null, extra: Partial<RawChat> = {}): RawChat => ({
    id: id(n), title, lastActivityAt: ago(min), lastSaid, ...extra
  })
  const pane = (n: number, bot: string, state: string, min: number): RawAgent => ({
    orcaSessionId: id(n), state, worktreeId: `folder:${bot}`, workspace: bot, updatedAt: ago(min)
  })
  const agent = (n: number, ws: string, state: string, min: number): RawAgent => ({
    orcaSessionId: id(n), state, worktreeId: `r::/w/${ws}`, updatedAt: ago(min)
  })
  const item = (n: number, chatN: number, status: string, title: string, min: number, extra: Partial<RawItem> = {}): RawItem => ({
    uid: uidOf(n), number: n, title, status, question: null, questionEvent: null, waitFor: null, chatId: id(chatN), lastActivityAt: ago(min), links: [], ...extra
  })
  const link = (...refs: string[]) => refs.map((ref) => ({ ref, state: ref.startsWith('old') ? 'completed' : null, name: null }))
  const live = (ref: string, from: number, as: number | null, ws: string, title: string, min: number): RawWorker => ({
    dispatchId: ref, state: 'ready', liveness: 'live', worktreeId: `r::/w/${ws}`, title,
    creatorSessionId: id(from), assigneeSessionId: as === null ? null : id(as), startedAt: ago(min)
  })
  const ended = (ref: string, from: number, ws: string, title: string, min: number, state = 'succeeded'): RawWorker => ({
    dispatchId: ref, state, liveness: 'exited', worktreeId: `r::/w/${ws}`, title, creatorSessionId: id(from), completedAt: ago(min)
  })
  return { ago, chat, pane, agent, item, link, live, ended }
}

function sampleInputs(now: number): BoardInputs {
  const { chat, pane, agent, item, link, live, ended } = makers(now)
  const quiet = ['Backup keeper', 'Calendar', 'Changelog', 'Design review', 'Inbox', 'Invoices', 'Library', 'Metrics', 'Newsletter', 'Research', 'Translations', '會議記錄']

  return {
    now,
    bots: ['Harbor', '客服小幫手', 'Release', 'Tidy', ...quiet].map((name) => ({ id: name, name, paused: name === 'Invoices' })),
    chatsByBot: {
      Harbor: [
        chat(1, 'Home', 0.2, '**I split the cart work in two.** The rounding fix is with a worker now, and the checkout page follows once it passes.', { home: true }),
        chat(2, 'Photo upload is slow on older phones', 48, 'The upload now shrinks pictures first. Both workers are finished.'),
        chat(3, 'Rename the export button', 190, 'Renamed and merged.')
      ],
      客服小幫手: [
        chat(10, 'Home', 6, '新的首頁已經可以在預覽連結看到，舊的首頁會再保留一個星期。', { home: true }),
        chat(11, '客戶反映在手機上結帳時金額四捨五入不一致，需要確認所有幣別的顯示方式', 12, '我已經整理出三種幣別的差異，正在請工作者逐一檢查並補上測試，完成後會附上前後對照的截圖。')
      ],
      Release: [chat(20, 'Home', 14, 'Version 2.4 is out. The notes are on the release page.', { home: true }), chat(21, 'Nightly build', 25, 'The nightly build stopped at the signing step.')],
      Tidy: [chat(30, 'Home', 300, 'Nothing to clean up today.', { home: true }), chat(31, 'Old branches', 9, 'Checking which branches are merged.', { closed: true })],
      ...Object.fromEntries(quiet.map((name, i) => [name, [chat(100 + i, 'Home', 400 + i * 700, i % 3 ? 'All quiet since yesterday.' : null, { home: true })]]))
    },
    itemsByBot: {
      Newsletter: [item(3, 108, 'waiting', 'January issue', 900, { waitFor: 'The three customer stories. Kim sends the last one after the holidays, and the photos for all of them come with it, so the layout starts then.' }), item(4, 108, 'planned', 'Shorter sign-up form', 1500)],
      Harbor: [
        item(41, 1, 'in_progress', 'Cart total is one cent off for some currencies', 3, { links: link('w0', 'w1', 'w2', 'old1', 'old2', 'old3') }),
        item(42, 1, 'waiting', 'New checkout page', 35, { waitFor: 'Sam tries it on a phone; next look at 10:00' }),
        item(43, 1, 'planned', 'Remove the old cart code', 120)
      ],
      客服小幫手: [
        item(7, 10, 'needs_you', '首頁改版上線：新版橫幅、常見問題與聯絡表單的整合，以及舊網址的轉址設定與搜尋引擎收錄確認', 6, {
          question: '新版首頁要今天直接上線，還是等下週的產品照片到齊之後再一起更新？',
          questionEvent: 'e7'
        }),
        item(8, 11, 'in_progress', '修正手機結帳頁面在日圓、台幣與美元之間切換時金額顯示不一致的問題', 2, { links: link('w5', 'w6') })
      ],
      Release: [
        item(12, 20, 'needs_you', 'Release notes for 2.5', 14, { question: 'Who gets the notes? (+2 more)', questionEvent: 'e12', links: link('w9') })
      ]
    },
    agents: [
      pane(1, 'Harbor', 'working', 0.2), pane(2, 'Harbor', 'done', 48), pane(3, 'Harbor', 'done', 190),
      pane(10, '客服小幫手', 'done', 6), pane(11, '客服小幫手', 'done', 40), pane(20, 'Release', 'done', 14), pane(21, 'Release', 'done', 25), pane(30, 'Tidy', 'done', 300),
      ...quiet.slice(0, 11).map((name, i) => pane(100 + i, name, 'done', 400 + i * 700)),
      agent(50, 'cart-rounding', 'working', 0.5), agent(51, '結帳金額修正與多幣別測試', 'working', 1), agent(52, 'checkout-e2e', 'blocked', 2)
    ],
    workspaces: [
      ...['cart-rounding', '結帳金額修正與多幣別測試', 'checkout-e2e', 'cart-review', 'photo-shrink', 'signing', 'branches', 'release-notes'].map((name) => ({ id: name, kind: 'worktree', name, project: 'web-shop', path: `/w/${name}` }))
    ],
    workers: [
      { ...live('w1', 1, 50, 'cart-rounding', 'Fix the rounding and add a test per currency', 9), followUpOf: 'w0' },
      { ...ended('w0', 1, 'cart-rounding', 'Find where the cent goes missing', 11), assigneeSessionId: id(50) },
      ended('w2', 1, 'cart-review', 'Review the rounding change', 12),
      ended('w3', 2, 'photo-shrink', 'Shrink pictures before upload', 70),
      ended('w4', 2, 'photo-shrink', 'Measure upload time on a slow phone', 65),
      live('w5', 11, 51, '結帳金額修正與多幣別測試', '逐一檢查日圓、台幣、美元與歐元的四捨五入規則，並為每一種幣別補上自動化測試', 20),
      live('w6', 11, 52, 'checkout-e2e', '在實體手機上跑一次完整的結帳流程並附上截圖', 16),
      ended('w7', 21, 'signing', 'Find out why signing stops', 21, 'failed'),
      ended('w9', 20, 'release-notes', 'Write the release notes', 95),
      live('w8', 31, null, 'branches', 'List merged branches', 8)
    ],
    outcomes: {},
    errors: []
  }
}

/** A made-up `orca diagnostics memory`: a machine with 10 cores. */
export function sampleUsage(now: number): Usage {
  const chat = (n: number, cpu: number, mb: number) => ({ agentSessionId: id(n), cpu, memory: mb * 1024 * 1024 })
  const reading = {
    host: { cpuCoreCount: 10 },
    worktrees: [
      { worktreeId: 'folder:Harbor', chats: [chat(1, 21, 236), chat(2, 0, 164)], sessions: [{ sessionId: 'pty-1', cpu: 1, memory: 38 * 1024 * 1024 }] },
      { worktreeId: 'r::/w/cart-rounding', chats: [chat(50, 96, 1130)], sessions: [] },
      { worktreeId: 'folder:客服小幫手', chats: [chat(10, 1, 171), chat(11, 2, 182)], sessions: [] },
      { worktreeId: 'r::/w/checkout', chats: [chat(51, 74, 402), chat(52, 4, 219)], sessions: [] },
      { worktreeId: 'folder:Release', chats: [chat(20, 0.4, 158)], sessions: [] }
    ]
  }
  return usageOf(reading, ownersOf(sampleInputs(now)))
}

/** 14 minutes of a made-up computer with 24 GB, and a pause of two minutes when the panel was closed. `gpu`: one, or a list. */
export function sampleMachine(now: number, cpu = 12, usedGb = 14.4, pressure: Pressure = 'normal', gpu: Partial<Gpu> | Array<Partial<Gpu>> | null = {}, cpuTemp: number | null = 51): Machine {
  const gpus = (gpu === null ? [] : [gpu].flat()).map((of, index) => ({ index, name: 'Apple M4 Pro', percent: 8, used: 0.7 * 1024 ** 3, total: null, temp: 45, shared: true, ...of }))
  const graphics = { cpuTemp, gpus, several: gpus.length > 1 }
  const percents = (of: (use: number, index: number) => number) => {
    const list: Array<number | null> = []
    for (const { index, percent } of gpus) list[index] = percent === null ? null : of(percent, index)
    return list.length ? { gpus: Array.from(list, (n) => n ?? null) } : {}
  }
  const GB = 1024 ** 3
  const samples = Array.from({ length: 85 }, (_, i) => {
    const wave = Math.sin(i / 4) * 9 + Math.sin(i / 1.7) * 6
    return { at: now - (84 - i) * 10_000, cpu: Math.min(99, 24 + wave + (i > 52 && i < 62 ? 45 : 0) + Math.max(0, cpu - 24) * (i / 84) ** 2), used: (13.2 + i / 90 + wave / 30 + (usedGb - 14.4) * (i / 84)) * GB, pressure: i > 66 ? pressure : ('normal' as const), swap: 2.1 * GB, ...percents((use, n) => Math.max(0, Math.min(99, 14 + Math.sin(Math.floor(i / 3) + n * 2) * 10 + (use - 14) * (i / 84) ** 2))) }
  }).filter((_, i) => i < 26 || i > 38)
  return { at: now, cores: 10, total: 24 * GB, samples: [...samples.slice(0, -1), { at: now, cpu, used: usedGb * GB, pressure, swap: 2.1 * GB, ...percents((use) => use) }], graphics }
}

const open = { block: null, given: [], canRetry: false }

/** The questions behind the Needs you items above, by item id. */
export const sampleAsks: Record<string, AskView> = {
  [uidOf(7)]: {
    ...open,
    ask: {
      event: 'e7',
      context: '新版首頁已經放在預覽連結上，橫幅、常見問題與聯絡表單都已整合完成，舊網址也會自動轉址。\n目前只差三張產品照片，攝影師預計下週三交件；在那之前會先使用去年的照片。\n舊的首頁會再保留一個星期，需要時可以隨時換回來。',
      questions: [
        {
          prompt: '新版首頁要今天直接上線，還是等下週的產品照片到齊之後再一起更新？',
          options: [
            { label: '今天直接上線，照片到齊之後再替換', detail: '訪客今天就能使用新的聯絡表單，照片會在下週三晚上更新' },
            { label: '等下週照片到齊再一起上線', detail: '' },
            { label: '先只開放給內部同事與長期合作的客戶試用三天，沒有問題再正式對外上線', detail: '需要另外準備一個試用連結' }
          ],
          recommended: 0,
          multi: false
        }
      ]
    }
  },
  [uidOf(12)]: {
    ...open,
    ask: {
      event: 'e12',
      context: 'The notes are written.',
      questions: [
        { prompt: 'Who gets the notes?', options: [{ label: 'Customers', detail: '' }, { label: 'The support team', detail: 'With the known issues' }], recommended: null, multi: true },
        { prompt: 'When do they go out?', options: [{ label: 'Today', detail: '' }, { label: 'Monday morning', detail: '' }], recommended: 1, multi: false },
        { prompt: 'Does the old version stay online?', options: [{ label: 'For one more month', detail: '' }, { label: 'No', detail: '' }], recommended: 0, multi: false }
      ]
    }
  }
}

const tool = (name: string, state = 'completed') => ({ kind: 'tool', name, state })
const said = (role: string, text: string) => ({ kind: 'message', role, text })
const FROM = 'orca_session_id:' + id(11)

/** Made-up answers of `orca agent read`, by session id. `extra` messages were added since. */
export function sampleTalk(session: string, extra = 0): unknown {
  if (session !== id(51)) return { entries: [said('user', 'Fix the rounding.'), tool('Read'), said('assistant', 'Working on it.')], limited: false }
  return {
    limited: true,
    entries: [
      said('user', `──── From: 客服小幫手 (${FROM}) (dispatch) ────\nSubject: 幣別測試\n請逐一檢查日圓、台幣、美元與歐元。\n\n${'─'.repeat(60)}`),
      said('assistant', '我先找出所有計算金額的地方。'),
      tool('Grep'), tool('Read'), tool('Read'),
      said('assistant', '找到兩個地方各自做了四捨五入：購物車小計與結帳總額。\n\n- **日圓**沒有小數，卻被當成兩位小數處理\n- **台幣**在小計時就先進位，總額因此多出一元\n- **美元與歐元**只有在使用折扣碼時才會差一分'),
      said('user', '折扣碼也要一起測，<b>不要</b>改動現有的價格。'),
      tool('Edit'), tool('Bash'), tool('Bash'), tool('Bash'),
      said('assistant', '現在只在最後一步做一次四捨五入，小數位數由幣別決定，折扣碼的計算順序維持不變，所以現有的價格都不會改動。我用上個月的三百筆訂單重新計算過，結果全部一致：\n\n```ts\nconst digits = currency === \'JPY\' ? 0 : 2\nreturn Number(total.toFixed(digits)) // one place, one rounding step for all\n```\n\n接著補上 `rounding.test.ts` 的歐元測試。'),
      ...Array.from({ length: extra }, (_, i) => said('assistant', `新增的訊息 ${i + 1}`)),
      tool('Bash', 'running')
    ]
  }
}

/** Made-up graphics cards for a computer with `count` of them. */
export const sampleGpus = (count: number): Array<Partial<Gpu>> =>
  Array.from({ length: count }, (_, index) => ({
    name: ['NVIDIA GeForce RTX 4090', 'NVIDIA RTX 6000 Ada Generation', 'Quadro RTX 8000', 'NVIDIA GeForce RTX 3060 Ti'][index % 4],
    percent: [8, 76, 34, 97, 0, 52, 88, 100][index % 8],
    used: [6.2, 40.1, 12.5, 7.9][index % 4] * 1024 ** 3,
    total: [24, 48, 48, 8][index % 4] * 1024 ** 3,
    temp: [45, 81, 58, 92, 33, 60, 71, 100][index % 8],
    shared: false
  }))

/* The pictures for the plugin directory: a set of its own, in English only. */

function listingInputs(now: number): BoardInputs {
  const { chat, pane, agent, item, link, live, ended } = makers(now)
  const home = { home: true }
  return {
    now,
    bots: ['Storefront', 'Support Desk', 'Mobile App', 'Release', 'Newsletter', 'Calendar'].map((name) => ({ id: name, name, paused: false })),
    chatsByBot: {
      Storefront: [
        chat(201, 'Home', 0.2, 'The rounding fix is with a worker now.', home),
        chat(202, 'Photo upload is slow on older phones', 8, 'Pictures are made smaller before the upload.')
      ],
      'Support Desk': [chat(210, 'Home', 6, 'The new help page is ready to look at.', home)],
      'Mobile App': [chat(220, 'Home', 1, 'Two workers are on dark mode.', home)],
      Release: [chat(230, 'Home', 14, 'Version 2.4 is out.', home), chat(231, 'Nightly build', 21, 'The build stopped at the signing step.')],
      Newsletter: [chat(240, 'Home', 900, 'The layout starts when all photos are here.', home)],
      Calendar: [chat(245, 'Home', 1100, 'Nothing new today.', home)]
    },
    itemsByBot: {
      Storefront: [
        item(41, 201, 'in_progress', 'Cart total is one cent off for some currencies', 3, { links: link('v1', 'v2', 'old1', 'old2') }),
        item(42, 201, 'waiting', 'New checkout page', 35, { waitFor: 'Sam tries it on a phone; next look at 10:00' })
      ],
      'Support Desk': [item(7, 210, 'needs_you', 'New help page', 6, { question: 'Put the new help page online today?', questionEvent: 'e7' })],
      'Mobile App': [
        item(15, 220, 'in_progress', 'Dark mode for the settings page', 2, { links: link('v4', 'v5') }),
        item(16, 220, 'planned', 'Larger text sizes', 150)
      ],
      Newsletter: [item(3, 240, 'waiting', 'January issue', 900, { waitFor: 'The last two photos from Kim' })]
    },
    agents: [
      pane(201, 'Storefront', 'working', 0.2), pane(202, 'Storefront', 'done', 8), pane(210, 'Support Desk', 'done', 6), pane(220, 'Mobile App', 'done', 1),
      pane(230, 'Release', 'done', 14), pane(231, 'Release', 'done', 21), pane(240, 'Newsletter', 'done', 900), pane(245, 'Calendar', 'done', 1100),
      agent(250, 'cart-rounding', 'working', 0.5), agent(251, 'settings-dark', 'working', 1), agent(252, 'contrast-check', 'working', 4)
    ],
    workspaces: ['cart-rounding', 'cart-review', 'photo-shrink', 'settings-dark', 'contrast-check', 'signing'].map((name) => ({ id: name, kind: 'worktree', name, project: 'web-shop', path: `/w/${name}` })),
    workers: [
      live('v1', 201, 250, 'cart-rounding', 'Fix the rounding and add a test per currency', 9),
      ended('v2', 201, 'cart-review', 'Review the rounding change', 12),
      ended('v3', 202, 'photo-shrink', 'Make pictures smaller before the upload', 8),
      live('v4', 220, 251, 'settings-dark', 'Add the dark colors to every settings row', 18),
      live('v5', 220, 252, 'contrast-check', 'Measure the contrast of all text', 11),
      ended('v6', 231, 'signing', 'Find out why signing stops', 21, 'failed')
    ],
    outcomes: {},
    errors: []
  }
}

const LISTING_ASK: AskView = {
  ...open,
  ask: {
    event: 'e7',
    context: 'The page is ready on the preview link. Two pictures still show the old menu; the new ones come on Friday.',
    questions: [
      {
        prompt: 'Put the new help page online today?',
        options: [
          { label: 'Yes, today', detail: 'The two pictures are replaced on Friday' },
          { label: 'Wait for the new pictures', detail: 'Everything goes online on Friday' },
          { label: 'Show it to the support team first', detail: '' }
        ],
        recommended: 0,
        multi: false
      }
    ]
  }
}

const LISTING_TALKS: Record<string, unknown[]> = {
  [id(250)]: [
    said('assistant', 'The total was rounded twice: once per line, and once at the end.'),
    said('user', 'Test discount codes too, and keep the prices as they are.'),
    tool('Edit'), tool('Bash'), tool('Bash'), tool('Bash'),
    said('assistant', 'Now only the last step rounds:\n\n```ts\nconst digits = currency === \'JPY\' ? 0 : 2\nreturn total.toFixed(digits)\n```\n\nThe tests for **USD** and **JPY** pass. EUR is next.'),
    tool('Bash', 'running')
  ],
  [id(251)]: [
    said('assistant', 'The settings page has 14 rows. Nine already follow the theme.'),
    tool('Read'), tool('Read'), tool('Edit'),
    said('assistant', 'Twelve rows are done. The two left use a fixed white behind their icons.'),
    said('user', 'Use the card color there.'),
    tool('Edit', 'running')
  ]
}

/** `sampleMachine` with 32 GB and another chip. */
export function listingMachine(...of: Parameters<typeof sampleMachine>): Machine {
  const m = sampleMachine(...of)
  const more = 32 / 24
  return {
    ...m,
    total: m.total! * more,
    samples: m.samples.map((s) => ({ ...s, used: s.used === null ? null : s.used * more })),
    graphics: { ...m.graphics!, gpus: m.graphics!.gpus.map((g) => ({ ...g, name: 'Apple M2 Pro' })) }
  }
}

/** What the worker answers in those pictures; undefined for what the other set answers as well. */
export function listingAnswer(name: string, input: { session?: string }, now: number, busy: [number, number]): unknown {
  if (name === 'board.get') return buildBoard(listingInputs(now))
  if (name === 'ask.get') return { ...structuredClone(LISTING_ASK), given: [null] }
  if (name === 'talk.get') return pickTalk({ entries: LISTING_TALKS[input.session!] ?? [], limited: false }, () => 'Storefront')
  if (name === 'machine.get') return listingMachine(Date.now(), ...busy)
  if (name !== 'usage.get') return undefined
  const row = (n: number, cpu: number, mb: number) => ({ worktreeId: `r::/w/${n}`, chats: [{ agentSessionId: id(n), cpu, memory: mb * 1024 * 1024 }], sessions: [] })
  const worktrees = [row(201, 21, 236), row(202, 0, 164), row(250, 62, 730), row(210, 3, 182), row(220, 4, 171), row(251, 38, 402), row(252, 17, 219), row(230, 2, 158)]
  return usageOf({ host: { cpuCoreCount: 10 }, worktrees }, ownersOf(listingInputs(now)))
}
