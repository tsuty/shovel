/**
 * セッション関連の型。UI が扱う実行時の状態と、ローカルスナップショットの形を定義する。
 * Model は `configOptions` のうち `category: "model"` のものとして扱う。
 */

import type { AttachmentChip, ToolCallPayload } from './transcript'

export interface SessionMode {
  id: string
  name: string
  description?: string
}

export interface ConfigOptionValue {
  value: string
  label: string
  description?: string
}

export interface ConfigOption {
  configId: string
  /** "mode" | "model" | "model_config" | "speed" | "thought_level" | 独自文字列。 */
  category: string
  label: string
  description?: string
  kind: 'select' | 'boolean'
  /** kind: 'select' のとき現在選択されている値、kind: 'boolean' のとき 'true'/'false'。 */
  currentValue: string
  options?: ConfigOptionValue[]
}

/** トークン使用量。`usage_update` を一度も受け取っていなければ undefined。 */
export interface SessionUsage {
  used: number
  size: number
  costAmount?: number
  costCurrency?: string
}

/** スラッシュコマンドの候補（`available_commands_update`）。`input.hint` は引数のプレースホルダ。 */
export interface SessionCommand {
  name: string
  description: string
  inputHint?: string
}

/** タブが保持するセッションの実行時メタデータ。 */
export interface SessionMeta {
  sessionId: string
  projectId: string
  /** ローカルで保持する名前の上書き。 */
  titleOverride?: string
  modes: SessionMode[]
  currentModeId?: string
  configOptions: ConfigOption[]
  usage?: SessionUsage
  commands: SessionCommand[]
}

/** セッションの作成元。 */
export type SessionOrigin = 'external'

/** 別の記録を引き継いで始めたセッションの、引き継ぎ元のローカル記録。 */
export interface HandoffSource {
  /** 引き継いだときのファイル名。後で削除されると変わる。 */
  fileName: string
  title: string
}

/** 引き継ぎのために書き出したファイル。 */
export interface Handoff {
  /** プロジェクトのルートからの相対パス。 */
  relPath: string
  source: HandoffSource
}

/** 個別 JSON ファイルとして永続化するスナップショット。 */
export interface SessionSnapshot {
  schemaVersion: 1
  /** shovel のタブ id。スナップショットのファイル名にもなる。 */
  sessionId: string
  /**
   * エージェント側のセッション id（`session/load` / `session/resume` に渡す）。
   * これを持たないスナップショットは再開できない。
   */
  acpSessionId?: string
  projectId: string
  title: string
  savedAt: number
  /** エージェントが報告する最終更新時刻。 */
  agentUpdatedAt?: number
  /**
   * このセッションを `session/new` で始めたときに送ったシステムプロンプトの追記。送っていなければ
   * undefined。`session/load` / `session/resume` で再開するときに同じ値を送る。
   */
  systemPrompt?: string
  /** このアプリの外で作られたセッションなら `external`。このアプリで始めたものと、項目ができる前の記録は undefined。 */
  origin?: SessionOrigin
  /** 別の記録を引き継いで始めたセッションなら、その記録。 */
  continuedFrom?: HandoffSource
  /** トランスクリプトの再描画に使うエントリ。 */
  entries: SnapshotEntry[]
}

export interface SnapshotEntry {
  /** ブロックの id。`TOOL_GROUP` のときはツールコールのグループ id。 */
  id: string
  /** `TOOL_GROUP` は連続するツールコールのまとまり（`markdown` は空、中身は `toolCalls`）。 */
  role: 'USER' | 'AGENT' | 'THOUGHT' | 'PLAN' | 'SYSTEM' | 'COMPLETION' | 'ERROR' | 'COMPACTION' | 'TOOL_GROUP'
  /** `COMPACTION` のときは要約の本文。 */
  markdown: string
  /** `TOOL_GROUP` のツールコール（`rawInput` は保存しない）。 */
  toolCalls?: ToolCallPayload[]
  /** USER ブロックに付けた添付（コンテキスト）チップ。 */
  chips?: AttachmentChip[]
  /**
   * AGENT エントリだけが持つ、ACP `agent_message_chunk` の `messageId`（無ければ undefined）。
   * ローカル記録と `session/load` の replay の比較に使う。
   */
  messageId?: string
  /**
   * `SYSTEM` エントリのうち、ターンの停止理由を示すもの（ACP の `stopReason`、または shovel 独自の
   * `auth_required` / `error`）。`error` のときは `markdown` にエラーの文言を入れる。
   */
  stopReason?: string
  /** AGENT ブロックに含まれていた画像の形式（画像そのものは保存しない）。 */
  images?: { mimeType: string }[]
  /** `COMPACTION` エントリの状態と、失敗したときのエラー。 */
  compaction?: CompactionState
}

/**
 * コンテキストの圧縮（ACP `compaction_update`）の状態。`status` は ACP の値をそのまま運ぶ
 * （`in_progress` / `completed` / `failed` / `cancelled` 以外の値もありうる）。
 */
export interface CompactionState {
  status: string
  error?: string
}

/**
 * ローカルスナップショットのファイル種別。
 *   - `current`: `{sessionId}.json`（現行の記録）
 *   - `backup`:  `{sessionId}.json.{epochMillis}.backup`（食い違い検出時の退避）
 *   - `deleted`: `{sessionId}.json.{epochMillis}.deleted`（ソフトデリート）
 *   - `deletedBackup`: `{sessionId}.json.{epochMillis}.deleted-backup`（ソフトデリートしたバックアップ）
 */
export type LocalRecordKind = 'current' | 'backup' | 'deleted' | 'deletedBackup'

/** Read Only タブで開くローカル記録の種別。 */
export type ReadOnlyRecordKind = Exclude<LocalRecordKind, 'current'>

/**
 * ウィンドウを閉じても残しておく、開いていたタブ。配列の並びはタブバーの表示順。
 *   - `file`: ファイルのタブ
 *   - `browser`: ブラウザのタブ（開いていたページの URL とタイトル）
 *   - `record`: セッション・履歴・Read Only のタブ。`fileName` はローカル記録のファイル名
 *   - `agentOnly`: `session/list` にだけあった（ローカル記録の無い）履歴のタブ
 * `pane` は分割ビューのペイン（同じ `index` のタブが1つのペイン）と、その幅の比率・前面のタブか。
 * `attachedFile` はチャットの右に添えていたファイル（以前の形式。読み込むだけで、もう書き込まない）。
 */
export type SavedTab =
  | { kind: 'file'; relPath: string; pane?: SavedPane }
  | { kind: 'browser'; url: string; title: string; pane?: SavedPane }
  | { kind: 'record'; fileName: string; attachedFile?: string; pane?: SavedPane }
  | {
      kind: 'agentOnly'
      key: string
      acpSessionId: string
      title: string
      savedAt: number
      attachedFile?: string
      pane?: SavedPane
    }

export interface SavedPane {
  index: number
  weight: number
  /** そのペインの前面のタブ。 */
  active?: boolean
  /** 前面のペインの前面のタブ。 */
  focused?: boolean
}

/**
 * 保存しておいたタブを開き直すための中身。消えたファイル・記録はここに含めない。
 * セッションのタブも接続はせず、履歴のタブとして開き直す。
 */
export type RestoredTab =
  | { kind: 'file'; relPath: string; pane?: SavedPane }
  | { kind: 'browser'; url: string; title: string; pane?: SavedPane }
  | {
      kind: 'history'
      snapshot: SessionSnapshot
      /** バックアップ／削除済み／削除したバックアップの記録。 */
      readOnly?: { kind: ReadOnlyRecordKind; timestamp: number; fileName: string }
      agentOnly?: boolean
      /** 以前の形式で、チャットの右に添えていたファイル。 */
      attachedFile?: string
      pane?: SavedPane
    }

/**
 * チャット履歴パネル・ローカル検索が扱う、スナップショットファイル1つ分の
 * 要約（本文 `entries` は含まない）。`fileName` がファイルの識別子で、
 * 中身は `session.readLocalRecord(fileName)` で取り出す。
 */
export interface LocalRecordSummary {
  fileName: string
  kind: LocalRecordKind
  sessionId: string
  title: string
  /**
   * `current` はスナップショットの `savedAt`、`backup` / `deleted` は
   * ファイル名の `{epochMillis}`（退避・削除した時刻）。
   */
  timestamp: number
  sizeBytes: number
}

/**
 * 履歴一覧の1行がどちら側に存在するか。
 *   - `both`: `session/list` にあり、ローカル記録もある
 *   - `localOnly`: `session/list` を取得できたが、そこに無い
 *   - `agentOnly`: `session/list` にあるが、ローカル記録が無い
 *   - `unknown`: `session/list` を取得できていない（接続が無い・非対応・失敗）
 */
export type HistoryEntryState = 'both' | 'localOnly' | 'agentOnly' | 'unknown'

/** 履歴一覧の1行（`session/list` とローカル記録の和集合）。 */
export interface HistoryEntry {
  /** 行の識別子。ローカル記録があればその id、無ければ `acp:{acpSessionId}`。 */
  key: string
  /** ローカル記録（`{snapshotId}.json`）があればその id。 */
  snapshotId?: string
  /** エージェント側のセッション id（分かっていれば）。 */
  acpSessionId?: string
  title: string
  /** ローカルの `savedAt` とエージェントの `updatedAt` の新しい方。 */
  updatedAt: number
  state: HistoryEntryState
  /** このアプリの外で作られたセッションか。 */
  external: boolean
}

export interface HistoryListing {
  entries: HistoryEntry[]
  /**
   * いま `session/delete` を送れるか（同じウィンドウにライブタブがあり、
   * エージェントが `delete` に対応している）。
   */
  canDeleteAgentSessions: boolean
  /** いま `session/set_title` を送れるか（条件は `canDeleteAgentSessions` と同じ）。 */
  canRenameAgentSessions: boolean
}

/** ローカルセッション検索の結果1行。 */
export interface LocalSearchResult {
  record: LocalRecordSummary
  /**
   * マッチ箇所を含む一文（Markdown 記法を落とした平文）。`match` を太字に
   * する。タイトルにだけ一致した場合は undefined。
   */
  snippet?: { before: string; match: string; after: string }
}

/**
 * `initialize` の応答が告げるエージェント側の対応状況。
 * `load` は `agentCapabilities.loadSession`、それ以外は
 * `agentCapabilities.sessionCapabilities.*`（`{}` = 対応 / 欠落・null = 非対応）から読む。
 */
export interface SessionCapabilities {
  list: boolean
  load: boolean
  resume: boolean
  delete: boolean
  close: boolean
  /** `session/set_title` を受け付けるか。 */
  setTitle: boolean
  /** `session/new` などで `configOptions` の初期値を受け付けるか。 */
  initialConfigOptions: boolean
  /** `systemPrompt`（`append`）を受け付けるか。 */
  systemPrompt: boolean
}
