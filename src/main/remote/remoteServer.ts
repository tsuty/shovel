import { readFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import path from 'node:path'
import {
  isExpectedHost,
  isExpectedOrigin,
  type RemoteProjectEntry,
  type RemoteTabEntry
} from '@shared/remote'
import type { ElicitationReply, TranscriptEvent } from '@shared/types/transcript'
import type { TranscriptState } from '@shared/transcriptState'

/** スマートフォンの画面（`out/renderer` の `remote.html` と `assets/`）。 */
const RENDERER_ROOT = path.join(__dirname, '../renderer')
const PAGE = 'remote.html'
const MAX_BODY_BYTES = 1024 * 1024
const HEARTBEAT_MS = 20 * 1000

const MIME_BY_EXT: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2'
}

/** サーバーが main の状態に触るための入口。 */
export interface RemoteServerContext {
  address: string
  port: number
  /** リクエストの Cookie がペアリング中の端末のものか。 */
  isAuthorized(req: IncomingMessage): boolean
  /** ペアリングのトークンを確かめ、PC で承認されたら Cookie の値を返す。 */
  pair(token: string, userAgent: string): Promise<{ ok: true; cookie: string } | { ok: false; status: number }>
  /** スマートフォンから操作された。 */
  noteActivity(): void
  /** 停止・端末の取り消しで閉じる、つなぎっぱなしの応答を登録する。 */
  trackStream(res: ServerResponse): void
  listProjects(): RemoteProjectEntry[]
  listTabs(projectId: string): RemoteTabEntry[] | null
  subscribe(
    sessionId: string,
    onEvent: (event: TranscriptEvent) => void,
    onClosed: () => void
  ): { tab: RemoteTabEntry; transcript: TranscriptState; running: boolean; unsubscribe: () => void } | null
  prompt(sessionId: string, text: string): 'ok' | 'busy' | 'notFound'
  cancel(sessionId: string): boolean
  permission(sessionId: string, permissionId: string, optionId: string): boolean
  elicitation(sessionId: string, elicitationId: string, reply: ElicitationReply): boolean
}

class HttpError extends Error {
  constructor(readonly status: number) {
    super(String(status))
  }
}

function securityHeaders(res: ServerResponse): void {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('X-Frame-Options', 'DENY')
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  securityHeaders(res)
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(body))
}

function sendStatus(res: ServerResponse, status: number): void {
  securityHeaders(res)
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(String(status))
}

function pageCsp(dev: boolean): string {
  const script = dev ? "'self' 'unsafe-inline' 'wasm-unsafe-eval'" : "'self' 'wasm-unsafe-eval'"
  return [
    "default-src 'self'",
    `script-src ${script}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'"
  ].join('; ')
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buf = chunk as Buffer
    size += buf.length
    if (size > MAX_BODY_BYTES) throw new HttpError(413)
    chunks.push(buf)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new HttpError(400)
  }
}

function field(body: unknown, key: string): unknown {
  return body && typeof body === 'object' ? (body as Record<string, unknown>)[key] : undefined
}

function stringField(body: unknown, key: string): string {
  const value = field(body, key)
  if (typeof value !== 'string' || !value) throw new HttpError(400)
  return value
}

function parseReply(value: unknown): ElicitationReply {
  const action = field(value, 'action')
  if (action === 'decline' || action === 'cancel') return { action }
  const content = field(value, 'content')
  if (action === 'accept' && content && typeof content === 'object' && !Array.isArray(content)) {
    return { action, content: content as Extract<ElicitationReply, { action: 'accept' }>['content'] }
  }
  throw new HttpError(400)
}

/** ビルド済みの画面のファイル。`remote.html` と `assets/` 配下だけを返す。 */
async function serveBuilt(res: ServerResponse, pathname: string): Promise<void> {
  const rel = pathname === '/' || pathname === '/pair' ? PAGE : decodeURIComponent(pathname.slice(1))
  if (rel !== PAGE && !rel.startsWith('assets/')) throw new HttpError(404)
  const filePath = path.join(RENDERER_ROOT, rel)
  const check = path.relative(RENDERER_ROOT, filePath)
  if (!check || check.startsWith('..') || path.isAbsolute(check)) throw new HttpError(404)
  let body: Buffer
  try {
    body = await readFile(filePath)
  } catch {
    throw new HttpError(404)
  }
  securityHeaders(res)
  const headers: Record<string, string> = {
    'Content-Type': MIME_BY_EXT[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream'
  }
  if (rel === PAGE) {
    headers['Content-Security-Policy'] = pageCsp(false)
    headers['Cache-Control'] = 'no-store'
  }
  res.writeHead(200, headers)
  res.end(body)
}

/** 開発時は Vite の開発サーバーから取り次ぐ。 */
async function serveFromDevServer(res: ServerResponse, devUrl: string, pathname: string, search: string): Promise<void> {
  const target = pathname === '/' || pathname === '/pair' ? `/${PAGE}` : pathname
  let upstream: Response
  try {
    upstream = await fetch(`${devUrl}${target}${search}`)
  } catch {
    throw new HttpError(502)
  }
  securityHeaders(res)
  const headers: Record<string, string> = {
    'Content-Type': upstream.headers.get('content-type') ?? 'application/octet-stream',
    'Cache-Control': 'no-store'
  }
  if (target === `/${PAGE}`) headers['Content-Security-Policy'] = pageCsp(true)
  res.writeHead(upstream.status, headers)
  res.end(Buffer.from(await upstream.arrayBuffer()))
}

function openEventStream(ctx: RemoteServerContext, req: IncomingMessage, res: ServerResponse, sessionId: string): void {
  let open = true
  const write = (name: string, data: unknown): void => {
    if (open) res.write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`)
  }
  const subscription = ctx.subscribe(
    sessionId,
    (event) => {
      if (event.type !== 'theme' && event.type !== 'sessionMeta') write('transcript', event)
    },
    () => {
      write('closed', {})
      res.end()
    }
  )
  if (!subscription) throw new HttpError(404)
  securityHeaders(res)
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store',
    Connection: 'keep-alive'
  })
  write('init', { tab: subscription.tab, transcript: subscription.transcript, running: subscription.running })
  const heartbeat = setInterval(() => {
    if (open) res.write(': ping\n\n')
  }, HEARTBEAT_MS)
  const close = (): void => {
    if (!open) return
    open = false
    clearInterval(heartbeat)
    subscription.unsubscribe()
  }
  req.on('close', close)
  res.on('close', close)
  ctx.trackStream(res)
}

const TAB_ACTION = /^\/api\/tabs\/([^/]+)\/(events|prompt|cancel|permission|elicitation)$/
const PROJECT_TABS = /^\/api\/projects\/([^/]+)\/tabs$/

async function handleApi(
  ctx: RemoteServerContext,
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string
): Promise<void> {
  const method = req.method ?? 'GET'
  if (method === 'POST' && !isExpectedOrigin(req.headers.origin, ctx.address, ctx.port)) throw new HttpError(403)

  if (pathname === '/api/pair' && method === 'POST') {
    const token = stringField(await readJsonBody(req), 'token')
    const result = await ctx.pair(token, req.headers['user-agent'] ?? '')
    if (!result.ok) throw new HttpError(result.status)
    res.setHeader('Set-Cookie', result.cookie)
    sendJson(res, 200, { ok: true })
    return
  }

  if (!ctx.isAuthorized(req)) throw new HttpError(401)

  if (pathname === '/api/session' && method === 'GET') {
    sendJson(res, 200, { ok: true })
    return
  }
  if (pathname === '/api/projects' && method === 'GET') {
    sendJson(res, 200, ctx.listProjects())
    return
  }
  const projectMatch = PROJECT_TABS.exec(pathname)
  if (projectMatch?.[1] && method === 'GET') {
    const tabs = ctx.listTabs(decodeURIComponent(projectMatch[1]))
    if (!tabs) throw new HttpError(404)
    sendJson(res, 200, tabs)
    return
  }
  const tabMatch = TAB_ACTION.exec(pathname)
  if (!tabMatch?.[1] || !tabMatch[2]) throw new HttpError(404)
  const sessionId = decodeURIComponent(tabMatch[1])
  const action = tabMatch[2]

  if (action === 'events') {
    if (method !== 'GET') throw new HttpError(405)
    ctx.noteActivity()
    openEventStream(ctx, req, res, sessionId)
    return
  }
  if (method !== 'POST') throw new HttpError(405)
  const body = await readJsonBody(req)
  ctx.noteActivity()
  switch (action) {
    case 'prompt': {
      const text = stringField(body, 'text')
      const result = ctx.prompt(sessionId, text)
      if (result === 'notFound') throw new HttpError(404)
      if (result === 'busy') throw new HttpError(409)
      break
    }
    case 'cancel':
      if (!ctx.cancel(sessionId)) throw new HttpError(404)
      break
    case 'permission':
      if (!ctx.permission(sessionId, stringField(body, 'id'), stringField(body, 'optionId'))) throw new HttpError(404)
      break
    case 'elicitation':
      if (!ctx.elicitation(sessionId, stringField(body, 'id'), parseReply(field(body, 'reply')))) {
        throw new HttpError(404)
      }
      break
  }
  sendJson(res, 200, { ok: true })
}

/** HTTP サーバーのリクエストの処理。 */
export function createRemoteHandler(
  ctx: RemoteServerContext
): (req: IncomingMessage, res: ServerResponse) => void {
  const devUrl = process.env.ELECTRON_RENDERER_URL
  return (req, res) => {
    void (async () => {
      if (!isExpectedHost(req.headers.host, ctx.address, ctx.port)) throw new HttpError(421)
      const url = new URL(req.url ?? '/', `http://${ctx.address}:${ctx.port}`)
      if (url.pathname.startsWith('/api/')) {
        await handleApi(ctx, req, res, url.pathname)
        return
      }
      if (req.method !== 'GET') throw new HttpError(405)
      if (url.pathname === '/' && ctx.isAuthorized(req)) ctx.noteActivity()
      if (devUrl) await serveFromDevServer(res, devUrl, url.pathname, url.search)
      else await serveBuilt(res, url.pathname)
    })().catch((err: unknown) => {
      if (res.headersSent) {
        res.end()
        return
      }
      if (err instanceof HttpError) sendStatus(res, err.status)
      else {
        console.error('[remote] request failed', err)
        sendStatus(res, 500)
      }
    })
  }
}
