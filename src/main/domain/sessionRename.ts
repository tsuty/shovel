export interface RenameSteps {
  /** ローカルに名前を保存する。ローカル記録の無いセッションでは undefined。 */
  saveLocal?: (title: string) => Promise<void>
  /** エージェントに名前を送り、エージェントが保存した名前を返す。送れないときは undefined。 */
  sendToAgent?: (title: string) => Promise<string>
}

/**
 * セッションの名前を変え、最終的な名前を返す。
 *   1. ローカルに保存する。
 *   2. 送れるならエージェントへ送る。ローカルに保存してあれば、失敗しても続行する。
 *   3. エージェントが整えた名前が違えば、ローカルもそれに合わせる。
 * どちらにも保存できなければ失敗にする。
 */
export async function renameEverywhere(title: string, { saveLocal, sendToAgent }: RenameSteps): Promise<string> {
  if (!saveLocal && !sendToAgent) {
    throw new Error('このセッションはエージェント側にしか無く、いまは名前を変えられません。')
  }
  await saveLocal?.(title)
  if (!sendToAgent) return title
  let stored: string
  try {
    stored = await sendToAgent(title)
  } catch (err) {
    if (!saveLocal) throw err
    console.info('[acp] session/set_title failed; the new name is kept locally only', err)
    return title
  }
  if (!stored.trim() || stored === title) return title
  await saveLocal?.(stored)
  return stored
}
