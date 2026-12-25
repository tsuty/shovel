import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { canHandOff, handoffFileStem, handoffMarkdown } from '@shared/handoff'
import type { Handoff, HandoffSource } from '@shared/types/session'
import { resolveLocale } from '../locale'
import { parseRecordName, readLocalRecord } from '../persistence/snapshot'
import { fileStamp, findAvailableName, requireProject, resolveAbsolute } from './filerService'

/** 書き出した記録を置くフォルダ（プロジェクトのルートからの相対パス）。 */
const HANDOFF_DIR = '.shovel/handoff'

/** ローカル記録を Markdown にして `.shovel/handoff/` に書き出す。フォルダには、中身を git に載せない `.gitignore` を置く。 */
export async function createHandoff(projectId: string, fileName: string, now = new Date()): Promise<Handoff> {
  const project = requireProject(projectId)
  const snapshot = await readLocalRecord(projectId, fileName)
  if (!snapshot || !canHandOff(snapshot.entries)) throw new Error(`no record to hand off: ${fileName}`)

  const dirAbs = resolveAbsolute(project, HANDOFF_DIR)
  await mkdir(dirAbs, { recursive: true })
  await writeFile(path.join(dirAbs, '.gitignore'), '*\n', { flag: 'wx' }).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== 'EEXIST') throw err
  })
  const name = await findAvailableName(dirAbs, handoffFileStem(fileStamp(now), snapshot.title), '.md')
  await writeFile(path.join(dirAbs, name), handoffMarkdown(snapshot, resolveLocale()), { encoding: 'utf8', flag: 'wx' })
  return { relPath: `${HANDOFF_DIR}/${name}`, source: { fileName, title: snapshot.title } }
}

/** renderer から届いた値を、記録に残せる形の引き継ぎ元に限る。 */
export function toHandoffSource(value: unknown): HandoffSource | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { fileName, title } = value as Record<string, unknown>
  if (typeof fileName !== 'string' || typeof title !== 'string') return undefined
  return path.basename(fileName) === fileName && parseRecordName(fileName) ? { fileName, title } : undefined
}
