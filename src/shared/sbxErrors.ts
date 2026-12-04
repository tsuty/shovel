/** `sbx` が PATH に無い（spawn が ENOENT）ことを renderer へ伝える Error の message に使う目印。 */
export const SBX_NOT_FOUND_MARKER = 'SBX_NOT_FOUND'

export function isSbxNotFoundMessage(message: string): boolean {
  return message === SBX_NOT_FOUND_MARKER || message.includes(SBX_NOT_FOUND_MARKER)
}

/** 答えようとした承認待ちが、もう承認待ちでない（答え済み・消えた）ことを renderer へ伝える Error の message に使う目印。 */
export const APPROVAL_NOT_PENDING_MARKER = 'APPROVAL_NOT_PENDING'

export function isApprovalNotPendingMessage(message: string): boolean {
  return message.includes(APPROVAL_NOT_PENDING_MARKER)
}
