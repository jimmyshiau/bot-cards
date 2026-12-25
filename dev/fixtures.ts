// Made-up bots, chats, items and workers for the browser preview. Nothing here is real.
import { buildBoard, type RawAgent, type RawChat, type RawItem, type RawWorker } from '../src/model'
import type { Board } from '../src/protocol'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

export function sampleBoard(now: number): Board {
  const ago = (min: number) => now - min * 60_000
  const chat = (n: number, title: string, min: number, lastSaid: string | null, extra: Partial<RawChat> = {}): RawChat => ({
    id: id(n), title, lastActivityAt: ago(min), lastSaid, ...extra
  })
  const pane = (n: number, bot: string, state: string, min: number): RawAgent => ({
    orcaSessionId: id(n), state, worktreeId: `folder:${bot}`, workspace: bot, updatedAt: ago(min)
  })
  const agent = (n: number, ws: string, state: string, min: number, title = '', said: string | null = null): RawAgent => ({
    orcaSessionId: id(n), state, worktreeId: `r::/w/${ws}`, title, updatedAt: ago(min), lastAssistantMessage: said
  })
  const item = (n: number, chatN: number, status: string, title: string, min: number, extra: Partial<RawItem> = {}): RawItem => ({
    uid: `u${n}`, number: n, title, status, question: null, waitFor: null, chatId: id(chatN), lastActivityAt: ago(min), links: [], ...extra
  })
  const link = (...refs: string[]) => refs.map((ref) => ({ ref, state: ref.startsWith('old') ? 'completed' : null, name: null }))
  const live = (ref: string, from: number, as: number | null, ws: string, title: string, min: number): RawWorker => ({
    dispatchId: ref, state: 'ready', liveness: 'live', worktreeId: `r::/w/${ws}`, title, known: true,
    creatorSessionId: id(from), assigneeSessionId: as === null ? null : id(as), startedAt: ago(min)
  })
  const ended = (ref: string, from: number, ws: string, title: string, min: number, state = 'succeeded'): RawWorker => ({
    dispatchId: ref, state, liveness: 'exited', worktreeId: `r::/w/${ws}`, title, known: true, creatorSessionId: id(from), completedAt: ago(min)
  })
  const quiet = ['Backup keeper', 'Calendar', 'Changelog', 'Design review', 'Inbox', 'Invoices', 'Library', 'Metrics', 'Newsletter', 'Research', 'Translations', '會議記錄']

  return buildBoard({
    now,
    bots: ['Harbor', '客服小幫手', 'Release', 'Tidy', ...quiet].map((name) => ({ id: name, name, paused: name === 'Invoices' })),
    chatsByBot: {
      Harbor: [
        chat(1, 'Home', 0.2, 'I split the cart work in two. The rounding fix is with a worker now, and the checkout page follows once it passes.', { home: true }),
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
      Harbor: [
        item(41, 1, 'in_progress', 'Cart total is one cent off for some currencies', 3, { links: link('w1', 'w2', 'old1', 'old2', 'old3') }),
        item(42, 1, 'waiting', 'New checkout page', 35, { waitFor: 'Sam tries it on a phone; next look at 10:00' }),
        item(43, 1, 'planned', 'Remove the old cart code', 120)
      ],
      客服小幫手: [
        item(7, 10, 'needs_you', '首頁改版上線：新版橫幅、常見問題與聯絡表單的整合，以及舊網址的轉址設定與搜尋引擎收錄確認', 6, {
          question: '新版首頁要今天直接上線，還是等下週的產品照片到齊之後再一起更新？'
        }),
        item(8, 11, 'in_progress', '修正手機結帳頁面在日圓、台幣與美元之間切換時金額顯示不一致的問題', 2, { links: link('w5', 'w6') })
      ]
    },
    agents: [
      pane(1, 'Harbor', 'working', 0.2), pane(2, 'Harbor', 'done', 48), pane(3, 'Harbor', 'done', 190),
      pane(10, '客服小幫手', 'done', 6), pane(11, '客服小幫手', 'done', 40), pane(20, 'Release', 'done', 14), pane(21, 'Release', 'done', 25), pane(30, 'Tidy', 'done', 300),
      ...quiet.slice(0, 11).map((name, i) => pane(100 + i, name, 'done', 400 + i * 700)),
      agent(50, 'cart-rounding', 'working', 0.5), agent(51, '結帳金額修正與多幣別測試', 'working', 1), agent(52, 'checkout-e2e', 'blocked', 2),
      agent(60, 'search', 'working', 1, 'Try a faster search index', 'The new index answers in 40 ms. Measuring memory next.'),
      agent(61, 'search', 'done', 260, 'Read the search docs', 'Here is a summary of the three options.'),
      agent(62, 'notes', 'done', 11, '整理上個月的使用者訪談筆記並歸納出最常被提到的五個需求與改善建議', '已整理完成，共 14 份訪談。')
    ],
    workspaces: [
      ...['cart-rounding', '結帳金額修正與多幣別測試', 'checkout-e2e', 'cart-review', 'photo-shrink', 'signing', 'branches', 'search'].map((name) => ({ id: name, kind: 'worktree', name, project: 'web-shop', path: `/w/${name}` })),
      { id: 'notes', kind: 'worktree', name: 'main', project: 'notes', path: '/w/notes' }
    ],
    workers: [
      live('w1', 1, 50, 'cart-rounding', 'Fix the rounding and add a test per currency', 9),
      ended('w2', 1, 'cart-review', 'Review the rounding change', 12),
      ended('w3', 2, 'photo-shrink', 'Shrink pictures before upload', 70),
      ended('w4', 2, 'photo-shrink', 'Measure upload time on a slow phone', 65),
      live('w5', 11, 51, '結帳金額修正與多幣別測試', '逐一檢查日圓、台幣、美元與歐元的四捨五入規則，並為每一種幣別補上自動化測試', 20),
      live('w6', 11, 52, 'checkout-e2e', '在實體手機上跑一次完整的結帳流程並附上截圖', 16),
      ended('w7', 21, 'signing', 'Find out why signing stops', 21, 'failed'),
      live('w8', 31, null, 'branches', 'List merged branches', 8)
    ],
    outcomes: {},
    errors: []
  })
}
