/** プロジェクトのサンドボックスで拒否された通信の宛先（`sbx policy log` の `blocked` を宛先ごとにまとめたもの）。 */
export interface BlockedHost {
  /** `host:port` の形。`sbx policy log` の `host` そのまま。 */
  host: string
  /** 拒否された回数の合計。 */
  count: number
  /** 最後に拒否された時刻（ISO 8601）。不明なら null。 */
  lastSeen: string | null
  /** 既定の拒否（どの許可ルールにも当たらない）によるもので、許可ルールを足せば通るなら true。 */
  allowable: boolean
  /** `sbx policy log` の `reason`。 */
  reason: string | null
  /** `sbx policy log` の `rule`。 */
  rule: string | null
  /** プロジェクトの無視リストに入っているなら true。 */
  ignored: boolean
}

/** `sbx policy approval respond --option` に渡せる選択肢のうち、shovel が扱うもの。 */
export type ApprovalOption = 'allow' | 'dismiss'

/** プロジェクトのサンドボックスの承認待ち（`sbx policy approval ls` の1件）。 */
export interface PendingApproval {
  /** 承認待ちの ID（`network:...`）。 */
  id: string
  /** 宛先。`title` そのまま（`host:port` の形）。 */
  host: string
  /** `detail` の最後の行（理由）。 */
  reason: string
  /** 承認待ちができた時刻（ISO 8601）。不明なら null。 */
  createdAt: string | null
  /** この承認待ちが受け付ける選択肢のうち、shovel が扱うもの。 */
  options: ApprovalOption[]
  /** DNS の SRV レコードの問い合わせ（`_https._tcp.…` など）なら true。 */
  dnsLookup: boolean
  /** プロジェクトの無視リストに入っているなら true。 */
  ignored: boolean
}

/** プロジェクトの承認待ち。 */
export interface PendingApprovals {
  /** `sbx policy approval` が使えないなら false（`approvals` は空）。 */
  supported: boolean
  /** このサンドボックスの承認待ち。できた時刻の新しい順。 */
  approvals: PendingApproval[]
}

/** プロジェクトの詳細の「ネットワーク」欄に出す内容。 */
export interface NetworkBlocks {
  /** 承認待ち。`supported` が false なら `entries` だけを使う。 */
  approvals: PendingApprovals
  /**
   * いまのルールでもまだ通らない宛先。最後に拒否された時刻の新しい順。
   * `approvals.supported` が true なら、許可ルールを足しても通らないもの（`allowable: false`）だけ。
   */
  entries: BlockedHost[]
  /** プロジェクトの無視リスト（`Project.ignoredNetworkHosts`）。 */
  ignoredHosts: string[]
}
