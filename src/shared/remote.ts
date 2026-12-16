/** スマートフォンからの操作の、main・PC の画面・スマートフォンの画面で共有する型と純粋な処理。 */

/** 待ち受けに選べるネットワークインターフェースのアドレス（IPv4）。 */
export interface RemoteAddressCandidate {
  interfaceName: string
  address: string
}

/** 自動で停止した理由。 */
export type RemoteStopReason = 'network' | 'sleep' | 'idle' | 'error'

/** main が全ウィンドウへ配る状態。 */
export interface RemoteState {
  running: boolean
  /** 待ち受けているアドレス。`running` のときだけ。 */
  listen: { interfaceName: string; address: string; port: number } | null
  /** ペアリング中の端末。 */
  device: { userAgent: string; pairedAt: number } | null
  /** 最後に自動で停止した理由。ユーザーが開始し直すまで残す。 */
  stopReason: RemoteStopReason | null
}

export const REMOTE_INITIAL_STATE: RemoteState = { running: false, listen: null, device: null, stopReason: null }

/** ペアリング用の URL（QR コードの中身）と、その有効期限（epoch ms）。 */
export interface RemotePairing {
  url: string
  expiresAt: number
}

/** スマートフォンのプロジェクト一覧の1行。 */
export interface RemoteProjectEntry {
  id: string
  name: string
  /** 開けるか（PC でウィンドウが開いていて、チャットがつながっている）。 */
  openable: boolean
}

/** スマートフォンのタブの1つ。 */
export interface RemoteTabEntry {
  sessionId: string
  title: string
  /** ターン中か、ターンの後の作業中か。 */
  working: boolean
  /** 許可カード・質問カードへの返事を待っているか。 */
  awaitingUser: boolean
}

/** ペアリングの Cookie の名前。 */
export const REMOTE_COOKIE = 'shovel_remote'

/** 何も操作されなければ停止するまでの時間。 */
export const REMOTE_IDLE_LIMIT_MS = 60 * 60 * 1000

/** ペアリング用のトークンの有効期限。 */
export const REMOTE_PAIRING_TTL_MS = 5 * 60 * 1000

/** ペアリングの失敗をこの回数受けたら、トークンを無効にする。 */
export const REMOTE_PAIRING_MAX_FAILURES = 10

/** 待ち受けに出してよいアドレスか（IPv4、ループバック・リンクローカル以外）。 */
export function isCandidateAddress(address: string, family: string | number, internal: boolean): boolean {
  if (internal) return false
  if (family !== 'IPv4' && family !== 4) return false
  return !address.startsWith('127.') && !address.startsWith('169.254.')
}

/** `Host` ヘッダが待ち受けている `address:port` と一致するか。 */
export function isExpectedHost(host: string | undefined, address: string, port: number): boolean {
  return host === `${address}:${port}`
}

/** `Origin` ヘッダが待ち受けている `http://address:port` と一致するか。 */
export function isExpectedOrigin(origin: string | undefined, address: string, port: number): boolean {
  return origin === `http://${address}:${port}`
}

/** `Cookie` ヘッダから名前の値を取り出す。 */
export function readCookie(header: string | undefined, name: string): string | null {
  if (!header) return null
  for (const part of header.split(';')) {
    const eq = part.indexOf('=')
    if (eq < 0) continue
    if (part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim()
  }
  return null
}

/** 開始時と今のネットワークを見分ける値。取れなかった値は `null`。 */
export interface NetworkFingerprint {
  /** 待ち受けているインターフェースに、待ち受けているアドレスがまだあるか。 */
  addressPresent: boolean
  gatewayAddress: string | null
  gatewayMac: string | null
}

/**
 * 開始時（`start`）から変わったか。アドレスが無くなったら変わったとみなす。ゲートウェイの値は、
 * 両方とも取れていて違うときだけ変わったとみなす（ARP の表から一時的に消えただけで止めないため）。
 */
export function networkChanged(start: NetworkFingerprint, now: NetworkFingerprint): boolean {
  if (!now.addressPresent) return true
  if (start.gatewayAddress && now.gatewayAddress && start.gatewayAddress !== now.gatewayAddress) return true
  if (start.gatewayMac && now.gatewayMac && start.gatewayMac !== now.gatewayMac) return true
  return false
}

/** MAC アドレスを小文字・コロン区切り・各桁2文字にそろえる（macOS の `arp` は先頭の 0 を省く）。 */
export function normalizeMac(raw: string): string | null {
  const parts = raw.trim().toLowerCase().split(/[:-]/)
  if (parts.length !== 6 || parts.some((p) => !/^[0-9a-f]{1,2}$/.test(p))) return null
  const mac = parts.map((p) => p.padStart(2, '0')).join(':')
  // 未解決（`(incomplete)`）やブロードキャストは値として使わない。
  if (mac === '00:00:00:00:00:00' || mac === 'ff:ff:ff:ff:ff:ff') return null
  return mac
}

const IPV4 = String.raw`\d{1,3}(?:\.\d{1,3}){3}`

/** macOS の `route -n get default` の出力から、ゲートウェイのアドレス。 */
export function parseMacDefaultGateway(output: string): string | null {
  return new RegExp(`^\\s*gateway:\\s*(${IPV4})\\s*$`, 'm').exec(output)?.[1] ?? null
}

/** Linux の `ip -4 route show default` の出力から、`interfaceName` のゲートウェイのアドレス。 */
export function parseLinuxDefaultGateway(output: string, interfaceName: string): string | null {
  for (const line of output.split(/\r?\n/)) {
    const m = new RegExp(`^default via (${IPV4}) dev (\\S+)`).exec(line.trim())
    if (m?.[1] && m[2] === interfaceName) return m[1]
  }
  return null
}

/**
 * Windows の `route print -4 0.0.0.0` の出力から、インターフェースのアドレスが `address` の
 * 既定の経路のゲートウェイ。行は「宛先 ネットマスク ゲートウェイ インターフェース メトリック」。
 */
export function parseWindowsDefaultGateway(output: string, address: string): string | null {
  for (const line of output.split(/\r?\n/)) {
    const cols = line.trim().split(/\s+/)
    const [dest, mask, gateway, iface] = cols
    if (dest === '0.0.0.0' && mask === '0.0.0.0' && iface === address && gateway) {
      return new RegExp(`^${IPV4}$`).test(gateway) ? gateway : null
    }
  }
  return null
}

/**
 * `arp -n <ip>`（macOS）・`arp -a <ip>`（Windows）・`ip neigh show <ip>`（Linux）の出力から、
 * `ip` の MAC アドレス。
 */
export function parseArpMac(output: string, ip: string): string | null {
  for (const line of output.split(/\r?\n/)) {
    if (!new RegExp(`(^|[\\s(])${ip.replace(/\./g, '\\.')}([\\s)]|$)`).test(line)) continue
    const m = /\b([0-9a-f]{1,2}(?:[:-][0-9a-f]{1,2}){5})\b/i.exec(line)
    if (m?.[1]) return normalizeMac(m[1])
  }
  return null
}

/** 最初の USER ブロックの文から、タブの名前の代わりにする1行。 */
export function titleFromPrompt(markdown: string, max = 40): string {
  const line = markdown.split(/\r?\n/).find((l) => l.trim()) ?? ''
  const text = line.trim()
  return text.length > max ? `${text.slice(0, max)}…` : text
}
