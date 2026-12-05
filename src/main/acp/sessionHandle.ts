import type { ActiveSession, ActiveSessionMessage, ContentBlock, PromptResponse } from '@agentclientprotocol/sdk'

/**
 * `runUpdateLoop` から見たセッションの最小インターフェース。
 * 新規のセッションは `ActiveSessionHandle`、復元したセッションは `ManualSession` が満たす。
 */
export interface SessionHandle {
  readonly sessionId: string
  /** 次の更新。セッションが閉じられた（dispose/接続終了）後は reject するか、解決しない。 */
  nextUpdate(): Promise<LoopMessage>
  prompt(blocks: ContentBlock[]): Promise<PromptResponse>
  dispose(): void
}

/** `session/prompt` がエラーで返ったこと。そのターンの更新はここまで。 */
export interface TurnFailedMessage {
  kind: 'turnFailed'
  /** `session/prompt` が返したエラー。 */
  error: unknown
}

/** `runUpdateLoop` が受け取るもの。 */
export type LoopMessage = ActiveSessionMessage | TurnFailedMessage

export function isSessionMessage(message: LoopMessage): message is ActiveSessionMessage {
  return message.kind !== 'turnFailed'
}

/**
 * SDK の `ActiveSession` を `SessionHandle` に合わせる。
 * `ActiveSession` は `session/prompt` が失敗するとそのエラーを更新キューに一度だけ積み、
 * 以後もキューは使える。閉じられたときのエラーとは区別し、前者は `turnFailed` として返す。
 */
export class ActiveSessionHandle implements SessionHandle {
  /** `session/prompt` が返したエラー。 */
  private readonly promptErrors = new WeakSet<object>()

  constructor(private readonly inner: ActiveSession) {}

  get sessionId(): string {
    return this.inner.sessionId
  }

  async nextUpdate(): Promise<LoopMessage> {
    try {
      return await this.inner.nextUpdate()
    } catch (err) {
      if (typeof err === 'object' && err !== null && this.promptErrors.has(err)) return { kind: 'turnFailed', error: err }
      throw err
    }
  }

  prompt(blocks: ContentBlock[]): Promise<PromptResponse> {
    const response = this.inner.prompt(blocks)
    // `ActiveSession` がキューへエラーを積む処理より後、`nextUpdate()` の待ち手が再開するより前に走る。
    response.catch((err: unknown) => {
      if (typeof err === 'object' && err !== null) this.promptErrors.add(err)
    })
    return response
  }

  dispose(): void {
    this.inner.dispose()
  }
}
