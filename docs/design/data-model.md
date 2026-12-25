# データモデル

「なぜそう決めたか」は [decisions.md](./decisions.md) を参照。

---

## 1. Project

ホストのディレクトリ・サンドボックス・shovel のプロジェクトは**別物**であり、
名前の制約が異なる。分離して持つ。

```ts
type Project = SandboxProject | LocalProject

// サンドボックス無し（decisions.md G-3-6）。ファイラー・エディタ・ブラウザだけを使う
type LocalProject = {
  kind:        'local'
  id:          string
  displayName: string
  hostPath:    string
  createdAt:   number
}

type SandboxProject = {
  kind?:       'sandbox' // 無ければこれ（導入前に保存したもの）
  id:          string   // UUID。shovel が生成。displayName を変えても不変
  displayName: string   // 自由。日本語・スペース可。UI に出る
  hostPath:    string   // ホストのディレクトリ（/Users/... または C:\...）
  sandboxPath: string   // サンドボックス内のワークスペース。作成直後に実測
  sandboxName: string   // sbx の制約に従って導出＋衝突回避
  sandboxId:   string   // sbx が採番した UUID。照合に使う
  agentId:     string   // エージェント対応表のキー
  acpVersion?:        string  // 使う ACP アダプタの版。セッション開始時に initialize の agentInfo.version を記録
  skippedAcpVersion?: string  // 更新の確認で「今のまま」を選んだ版（decisions.md N-2-5b）
  previousAcpVersion?: string // 「更新する」を選ぶ前の版。プロジェクトの詳細から戻せる（decisions.md N-2-5b）
  ignoredNetworkHosts?: string[]  // 拒否された通信のうち「無視」にした宛先 host:port（decisions.md N-2-8）
  systemPrompt?:      string  // 新しいセッションでシステムプロンプトに追記する文章（ACP systemPrompt の append。decisions.md A-1i）
}
```

### 各フィールドの根拠

| フィールド | 理由 |
| :--- | :--- |
| `id` | `displayName` の変更が `sandboxName` に波及しないようにする。名前を変えてもサンドボックスを作り直さずに済む |
| `displayName` | `sbx --name` が許すのは英数字・ハイフン・ピリオド・プラス・マイナスのみで、日本語やスペースを含む名前は使えない |
| `sandboxPath` | ACP が報告するパスはサンドボックス内のもの。ホストのパスとの変換に必要（Windows では原理的に一致しない） |
| `sandboxId` | 名前より ID の方が照合が堅牢。`sbx ls --json` が UUID を返す |
| `acpVersion` | バージョン無しの `npx -y <pkg>` はキャッシュの古い版を使い続けるため、版を明示して起動する。更新はユーザーが確認して決める（decisions.md N-2-5b） |

### 持たないもの

- **`access`（Read only / Read-write）は持たない。** 安全モデルから概念ごと
  廃止した（architecture.md §6）

---

## 2. エージェント対応表

`sbx` の AGENT と ACP レジストリのエントリを結ぶ。**アプリに同梱する。**

```ts
type AgentEntry = {
  id:         string   // "claude"
  label:      string   // "Claude"
  sbxAgent:   string   // sbx create <AGENT>   → "claude"
  acpPackage: string   // npx -y <package>     → "@agentclientprotocol/claude-agent-acp"
  auth:       AuthMethod
  status:     "verified" | "experimental"
  planUsage?: { command: string[] }  // プランの使用率を出力するコマンド（decisions.md G-1-21）。無ければ表示しない
}

type AuthMethod =
  | { type: "sbx-secret";       service: string }    // API キーを stdin で渡す
  | { type: "sbx-secret-oauth"; service: string }    // sbx の OAuth
  | { type: "acp-authenticate"; methodId: string }   // ACP の authenticate
  | { type: "agent-command";    argv: string[] }     // サンドボックス内でコマンド実行
```

`sbx` が用意している AGENT は
`claude` / `codex` / `copilot` / `cursor` / `docker-agent` / `droid` / `gemini` /
`kiro` / `opencode` / `shell`。

### 方針

- **`shell` は使わない。** `sbx create claude` で作られた環境には
  エージェント本体と認証経路がセットアップ済みであり、その上に ACP アダプタを
  `npx` で足すだけで済む
- **`status: "verified"` のものだけを UI に出す。**
  非エンジニアにとって「選んだエージェントが動かない」はアプリの不具合として
  体験される
- **まず `claude` の1組だけで作り、2組目で抽象化を検証する**

### `auth` の中身は未確定

V-2 / V-3 / V-10 / V-11 の検証を待って埋める（[open-issues.md](./open-issues.md)）。
構造だけ先に定めてある。

---

## 3. Session

### 真実の所在（Local Record First。decisions.md C-1/C-2）

セッションの**存在・一覧**はエージェント側に問い合わせる（`session/list`）。
しかし過去のやり取りの**内容**は**ローカルスナップショットを正とする**。
ローカルスナップショットに1件でも記録があれば、`session/load` の replay で
それを上書きしない。

理由: エージェントは長い会話になるとコンテキストを要約・省略することがある。
`session/load` の replay は「エージェントが（要約後も）憶えていて語れる範囲」
でしかなく、実際にやり取りされた完全な記録ではない。ローカルスナップショットは
エージェントのコンテキストウィンドウのサイズや要約方針に依存せず情報を保持
できるため、セッションでやり取りされた情報そのものの記録として優先する。

### スナップショットが必要な理由

1. `session/list` も `session/load` も capability 依存。非対応エージェントでは
   履歴機能が丸ごと消える
2. **ACP に `session/rename` が無い。** セッション名の上書きはクライアント側が
   持つしかない
3. 上記の通り、エージェント側の記憶がコンテキスト省略で欠落しうるため、
   ローカル記録そのものに独立した価値がある

### 復元戦略

`resume` より `load` を優先する（decisions.md C-1/C-2、2026-09-30 改定）。

| ローカルスナップショット | エージェントの capability | 振る舞い |
| :--- | :--- | :--- |
| あり（1件以上） | `load` 対応（`resume` の可否は問わない） | スナップショットを即座に描画する。`session/load` の replay 通知は描画せず、ローカル記録と `messageId` で比較する（decisions.md C-4）。食い違えばバックアップを取ってから表示を replay 側に置き換える |
| あり（1件以上） | `load` 非対応・`resume` のみ対応 | スナップショットを描画し `session/resume` で文脈を再接続（比較はしない） |
| 無し／空 | `load` か `resume` のいずれか対応 | `session/load` のライブ replay を描画し、完了後にそれを最初のスナップショットとして保存 |
| あり（1件以上） | 非対応 | **スナップショットのみ描画。** 文脈の再接続はできない旨を通知 |
| 無し／空 | 非対応 | 選択を拒否し、現在のセッションを維持 |

### スナップショットの実装要件

- 保存先は**プロジェクトツリーの外**（VCS に載せない）
- 書き込みは一時ファイル経由の**アトミックな move**（中断時の破損を防ぐ）
- **`schemaVersion` を持つ。** 移行経路の無いバージョンは「履歴なし」として破棄する
  （読み込み失敗で接続そのものを壊さないため）
- **`systemPrompt` を持つ**（`session/new` で送ったシステムプロンプトの追記。送らなかったら無い）。
  再開時の `session/load` / `session/resume` に同じ値を送る（decisions.md A-1i）
- **`origin` を持つ**（shovel の外で作られたセッションなら `'external'`。shovel で始めたものには無い）。
  履歴の「他で作られた」の印に使う（decisions.md C-1/C-2 補遺2）
- **`continuedFrom` を持つ**（別の記録を引き継いで始めたセッションなら、引き継ぎ元のファイル名とタイトル。
  それ以外には無い）。引き継ぎ元へのリンクに使う（decisions.md C-7）
- プロンプトを一度も受け取っていないセッションは、別セッションへ切り替える際に
  破棄する（空セッションがエージェント側に溜まるのを防ぐ）

### 「アプリ外のセッション」の範囲

`session/list` はサンドボックス内のエージェントに問い合わせるため、
**同一サンドボックスでターミナルから動かしたセッション**は列挙される。

**範囲外**: 別サンドボックスのセッション、別エージェントのセッション、
ホスト側で直接動かしたセッション。いずれも ACP 経由では原理的に取得できない。

---

## 4. 永続化

すべて `app.getPath('userData')` 配下。**SQLite は使わない。**

| 保存するもの | 保存先 |
| :--- | :--- |
| プロジェクト一覧（`Project[]`） | `electron-store`（JSON） |
| 設定（自動添付、フォントサイズ・書体、言語 …） | `electron-store` |
| ウィンドウ状態、サイドバー幅 | `electron-store` |
| 開いていたタブ（プロジェクト単位・表示順。decisions.md G-1-17） | `electron-store`（`openTabs`） |
| ブラウザのブックマーク（プロジェクトの `hostPath` 単位。プロジェクトを削除しても残る。decisions.md G-1-20） | `electron-store`（`bookmarksByHostPath`） |
| ブラウザの Cookie・ログイン状態（アプリ共通。decisions.md G-1-20） | Electron の保存領域 `persist:shovel-browser` |
| セッション名の上書き | `electron-store` |
| コマンド履歴（**プロジェクト単位**） | `electron-store` |
| セッションのスナップショット | **個別 JSON ファイル**（`{sessionId}.json`） |
| セッションのバックアップ（decisions.md C-4。自動削除しない） | `{sessionId}.json.{epochMillis}.backup` |
| 削除済みセッション（ソフトデリート。decisions.md C-5。自動削除しない） | `{sessionId}.json.{epochMillis}.deleted` |
| 削除したバックアップ（ソフトデリート。decisions.md C-4。epochMillis はバックアップの時刻） | `{sessionId}.json.{epochMillis}.deleted-backup` |
| ACP トラフィックログ | **セッションごとのファイル**（`{timestamp}_{sessionId}.log`） |

### 状態の真実の所在

**shovel の設定を真実とする。** `sbx` は実行基盤として使う。
起動時に `sbx ls --json` と突き合わせ、**差分を UI に提示する。自動同期はしない。**

| 差分 | 振る舞い |
| :--- | :--- |
| shovel にあって sbx に無い | 「サンドボックスがありません」＋［再作成…］（プロジェクトの `id` を変えずに作り直す。decisions.md N-2-2c）。**設定も履歴も消さない**。名前・ワークスペース・エージェントが同じで ID だけが違うものがあれば、確認のうえ付け替える（decisions.md N-2-2b） |
| sbx にあって shovel に無い | プロジェクト追加画面に「既存のサンドボックスから追加」として提示 |
| `workspace_missing: true` | ホストのディレクトリが消えている旨を提示 |
| `status: "stopped"` | 何もしない（開けば自動起動する） |

`sbx ls --json` はラベルやメタデータを保存できず `displayName` の置き場がないため、
sbx 側を真実にはできない。自動で消さない・自動で足さないのは
「使い方を強制しない」原則の具体化。

---

## 5. トランスクリプトのプロトコル

**main ⇔ renderer の IPC 契約**として使う。
ACP の生イベントを UI が扱える語彙に翻訳した中間表現。

### main → renderer（`TranscriptEvent`）

| イベント | ペイロード | 意味 |
| :--- | :--- | :--- |
| `reset` | `sessionId` | 全エントリを破棄（セッション切替・再接続） |
| `theme` | `tokens`, `dark` | CSS カスタムプロパティを設定。DOM は保つ |
| `agent` | `name`, `iconSymbol` | エージェント名とアイコン |
| `block` | `id`, `role`, `html`, `streaming` | ブロックを追加 |
| `stream` | `id`, `text` | ストリーミング中のブロックに生テキストを追記 |
| `blockHtml` | `id`, `html` | ブロック本文を確定した Markdown で置換 |
| `attachments` | `id`, `chips` | USER ブロックに添付チップを追加 |
| `images` | `id`, `images[{mimeType, data}]` | AGENT ブロックの画像（置き換え）。`data` の無い画像はプレースホルダ（decisions.md A-1e） |
| `group` | `id`, `timed`, `closed`, `elapsedMs` | ツールコールグループの開閉 |
| `toolCall` | （下記） | ツールコールカードの追加・更新（`id` で upsert） |
| `permission` | `id`, `toolCallId`, `headline`, `bodyHtml`, `flat`, `options` | インライン承認カード |
| `permissionResolved` | `id`, `status` | ボタンを無効化し、選択結果を表示 |
| `elicitation` | `id`, `message`, `title`, `description`, `fields` | 質問カード（`elicitation/create` のフォームモード）。`fields` はスキーマの各項目を入力欄の種類（`text` / `select` / `number` / `boolean` / `multiSelect`）に整理したもの。選択肢は `value` / `label` / `description` / `preview` |
| `elicitationResolved` | `id`, `action`, `content` | 入力欄を無効化し、送った内容と結果（`accept` / `decline` / `cancel`）を表示 |
| `agentNotice` | `id`, `severity`, `title`, `description` | エージェントの `notice` を1行で表示（スナップショットには残さない） |
| `compaction` | `id`, `summary`, `state{status, error}` | コンテキストの圧縮。同じ `id` はその場で置き換える。`COMPACTION` ブロックとして描き、スナップショットにも残す |
| `stopReason` | `id`, `reason` | ターンが `end_turn` 以外で終わった理由を末尾に1行で表示。スナップショットには `SYSTEM` エントリの `stopReason` として残す（decisions.md A-1f） |
| `turnEnd` | `id`, `targetId` | 「ターンの先頭へ戻る」操作を紐付ける |
| `blockReopen` | `id` | `blockMarkdown` で描き直したブロックに続きが届く。以降の `stream` は、描き直した部分（Markdown のまま）の下にプレーンテキストで足す（decisions.md A-1h） |
| `afterTurn` | `active` | ターンの外でエージェントが作業を始めた（`true`）・作業が途切れた（`false`）。タブのアイコンと、ファイラーの読み直しに使う（decisions.md A-1h）。スナップショットには残さない |
| `toast` | `text` | 下端に一時メッセージを表示 |

`toolCall` のペイロードは `id`, `groupId`, `kind`, `title`, `status`, `locations`, `diffs`, `rawInput`,
`content`, `images`, `ask`。`images` は `content` に含まれていた画像（`data` の無いものはプレースホルダ）。`ask` は `kind` が `other`（または無指定）で、入力が `AskUserQuestion` の形
（`questions` の各要素が `question` と `label` 付きの `options` を持つ）のときだけ、main が取り出した質問
（`header` / `question` / `multiSelect` / `options[{label, description, preview}]`）。スナップショットには
`rawInput` を保存しないが `ask` は保存するので、履歴でも質問を開ける。

`role` は `USER` / `AGENT` / `THOUGHT` / `PLAN` / `SYSTEM` / `COMPLETION` / `ERROR` / `COMPACTION`。
スナップショットには画像そのものを保存せず、AGENT エントリとツールコールの `images` に形式（`mimeType`）だけを残す。
`COMPACTION` のスナップショットのエントリは、`markdown` に要約、`compaction` に状態（`status`・`error`）を持つ。
枠・アイコン・タイトル・地味な見た目はこの `role` が決める。

### renderer → main（`TranscriptAction`）

`ready` / `openFile{path,line}` / `openDiff{toolCallId,diffIndex}` / `openUrl{url}` /
`openAttachment{key}` / `copyBlock{id}` / `copyText{text}` /
`permission{id,optionId}` / `elicitation{id,reply}`

renderer は生の Markdown を持っているため、`copyBlock` / `copyText` はどちらも
main を経由せず renderer 内で `navigator.clipboard.writeText()` を直接呼ぶ
（architecture.md §5 参照）。この2つが main まで届くことはない。

### 扱う `session/update` のバリアント

`agent_message_chunk` / `agent_thought_chunk` / `user_message_chunk` /
`tool_call` / `tool_call_update` / `plan` / `current_mode_update` /
`config_option_update` / `available_commands_update` /
`usage_update` / `session_info_update` / `notice` / `compaction_update` / `compaction_summary_chunk`

`plan` は同じターンの PLAN ブロックを置き換える（decisions.md A-1d）。

未知のバリアントはログに残して無視し、デコード全体を失敗させない。

`session_info_update` の `title` は、そのセッションのタイトルとしてタブ名とスナップショットの
`title` に反映する。優先順は「ユーザーによる名前変更 → エージェントのタイトル → 最初の発言」
（履歴一覧も同じ）。ターン終了の応答より後に届くことがあるため、受け取った時点で記録を保存し直す。

### `configOptions` の更新規則

| 送られ方 | 扱い |
| :--- | :--- |
| `session/new` / `load` / `resume` の応答、`config_option_update` 通知 | **全体**の状態。キャッシュを**置き換える** |
| `session/set_config_option` の応答 | **部分的**（`mode` / `model` のみ）。キャッシュに**マージする** |

素朴に「応答で置き換える」と実装すると Effort などのセレクタが消える。

`session/set_config_option` / `session/set_mode` を送ったあとの表示は、通知を待たずに応答で更新する。
claude-agent-acp は、クライアントから変更したときに `config_option_update`
（`set_mode` の場合は `current_mode_update`）を送らないことがある。そうなると、
制御されたセレクタは元の値に戻って見える。

- `set_config_option` の応答の `configOptions` は、上の規則どおりマージする。
- `set_mode` が成功したら `currentModeId` を要求した値にする。ただし応答待ちの間に
  `current_mode_update` が届いていれば、実際に適用された値としてそちらを優先する
  （例: Auto が使えず別モードに落ちたとき）。
