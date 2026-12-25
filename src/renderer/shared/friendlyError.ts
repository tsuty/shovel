import type { TFunction } from 'i18next'
import { isSbxNotFoundMessage } from '@shared/sbxErrors'
import { parseSandboxUnreachableMessage } from '@shared/sandboxUnreachable'
import { parseAlreadyRegisteredMessage } from '@shared/projectErrors'
import { parseNodeRuntimeMessage } from '@shared/nodeRuntime'
import { ADAPTER_BUSY_MARKER, LOW_DISK_MB, parseAdapterBrokenMessage } from '@shared/acpCache'

/** `ipcRenderer.invoke` が main の例外に付ける前置き（`Error invoking remote method '<channel>': Error: `）。 */
const IPC_ERROR_PREFIX = /^Error invoking remote method '[^']*': (?:\w*Error: )?/

/** main から届く Error のうち、既知のマーカーを持つものを案内文言に差し替える。未知のエラーは IPC の前置きだけ外して出す。 */
export function friendlyErrorMessage(rawMessage: string, t: TFunction): string {
  if (isSbxNotFoundMessage(rawMessage)) return t('errors.sbxNotFound')
  const registered = parseAlreadyRegisteredMessage(rawMessage)
  if (registered !== null) return t('errors.alreadyRegistered', { name: registered })
  const unreachable = parseSandboxUnreachableMessage(rawMessage)
  if (unreachable) {
    const text = t(`errors.sandboxUnreachable.${unreachable.reason}`)
    return unreachable.detail ? `${text}\n\n${unreachable.detail}` : text
  }
  const nodeRuntime = parseNodeRuntimeMessage(rawMessage)
  if (nodeRuntime) {
    const text = t(`errors.nodeRuntime.${nodeRuntime.reason}`, { sandbox: nodeRuntime.sandboxName })
    return nodeRuntime.detail ? `${text}\n\n${nodeRuntime.detail}` : text
  }
  if (rawMessage.includes(ADAPTER_BUSY_MARKER)) return t('errors.adapter.busy')
  const broken = parseAdapterBrokenMessage(rawMessage)
  if (broken) {
    return broken.freeMb !== null && broken.freeMb < LOW_DISK_MB
      ? t('errors.adapter.brokenLowDisk', { free: broken.freeMb })
      : t('errors.adapter.broken')
  }
  return rawMessage.replace(IPC_ERROR_PREFIX, '')
}

/** Docker へのサインイン（`sbx login`）が必要なエラーか。 */
export function needsSbxLogin(rawMessage: string): boolean {
  return parseSandboxUnreachableMessage(rawMessage)?.reason === 'notSignedIn'
}

/** ACP アダプタの入れ直しで直る見込みのエラーか。 */
export function needsAdapterReinstall(rawMessage: string): boolean {
  return parseAdapterBrokenMessage(rawMessage) !== null
}
