import { BrowserWindow, powerSaveBlocker } from 'electron'
import { IpcChannel } from '@shared/ipc'
import { keepAwakeUntil, type KeepAwakeChoice, type KeepAwakeState } from '@shared/keepAwake'
import { settingsStore } from '../persistence/store'

/**
 * スリープ防止（`powerSaveBlocker` の `prevent-app-suspension`）。理由（作業中のチャット・手動 ON）が
 * 1つでもある間だけ blocker を1つ持ち、状態を全ウィンドウへ配る。
 */

/** 作業中のチャットの理由。`<タブ id>:turn`（ターン中）と `<タブ id>:after`（ターンの後の作業）。 */
const busyChats = new Set<string>()
/** 手動 ON。`until` が `null` なら OFF にするまで。 */
let manual: { until: number | null } | null = null
let manualTimer: NodeJS.Timeout | null = null
let blockerId: number | null = null
let state: KeepAwakeState = { active: false, manual: null, auto: false }

export function getKeepAwakeState(): KeepAwakeState {
  return state
}

/** チャットの作業の開始・終了。同じ理由を何度送ってもよい。 */
export function setChatBusy(sessionId: string, kind: 'turn' | 'after', busy: boolean): void {
  const key = `${sessionId}:${kind}`
  if (busy === busyChats.has(key)) return
  if (busy) busyChats.add(key)
  else busyChats.delete(key)
  apply()
}

/** タブを閉じたとき。そのタブの理由をすべて消す。 */
export function clearChatBusy(sessionId: string): void {
  const before = busyChats.size
  busyChats.delete(`${sessionId}:turn`)
  busyChats.delete(`${sessionId}:after`)
  if (busyChats.size !== before) apply()
}

/** 手動 ON。すでに ON なら新しい期限で置き換える。`null` で手動 OFF。 */
export function setManualKeepAwake(choice: KeepAwakeChoice | null): void {
  if (manualTimer) clearTimeout(manualTimer)
  manualTimer = null
  if (choice === null) {
    manual = null
  } else {
    const until = keepAwakeUntil(choice, Date.now())
    manual = { until }
    if (until !== null) {
      manualTimer = setTimeout(() => {
        manualTimer = null
        manual = null
        apply()
      }, until - Date.now())
    }
  }
  apply()
}

/** 設定「ターン中はスリープさせない」の切り替えで呼ぶ。 */
export function applyKeepAwakeSetting(): void {
  apply()
}

function apply(): void {
  const auto = settingsStore.get().keepAwakeDuringTurns && busyChats.size > 0
  const active = auto || manual !== null
  if (active && blockerId === null) {
    blockerId = powerSaveBlocker.start('prevent-app-suspension')
  } else if (!active && blockerId !== null) {
    powerSaveBlocker.stop(blockerId)
    blockerId = null
  }
  const next: KeepAwakeState = { active, manual, auto }
  if (next.active === state.active && next.auto === state.auto && next.manual === state.manual) return
  state = next
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.webContents.isDestroyed()) win.webContents.send(IpcChannel.KeepAwakeChanged, state)
  }
}
