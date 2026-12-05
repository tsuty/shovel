import * as acp from '@agentclientprotocol/sdk'
import type { ClientContext, SessionUpdate } from '@agentclientprotocol/sdk'
import { describe, expect, it } from 'vitest'
import { ActiveSessionHandle, type LoopMessage } from '@main/acp/sessionHandle'

const SESSION_ID = 'session-1'

function chunk(text: string): SessionUpdate {
  return { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } }
}

/** 1回目の `session/prompt` は更新を1件送ってから認証エラーで返し、2回目以降は更新を1件送って `end_turn` で返すエージェント。 */
function fakeAgent(): acp.AgentApp {
  let prompts = 0
  return acp
    .agent({ name: 'fake-agent' })
    .onRequest(acp.AGENT_METHODS.initialize, () => ({ protocolVersion: acp.PROTOCOL_VERSION, agentCapabilities: {} }))
    .onRequest(acp.AGENT_METHODS.session_new, () => ({ sessionId: SESSION_ID }))
    .onRequest(acp.AGENT_METHODS.session_prompt, async ({ client }) => {
      prompts++
      await client.notify(acp.CLIENT_METHODS.session_update, {
        sessionId: SESSION_ID,
        update: chunk(`turn ${prompts}`)
      })
      if (prompts === 1) throw acp.RequestError.authRequired()
      return { stopReason: 'end_turn' }
    })
}

async function withSession(run: (handle: ActiveSessionHandle) => Promise<void>): Promise<void> {
  await acp.client({ name: 'test-client' }).connectWith(fakeAgent(), async (ctx: ClientContext) => {
    await ctx.request(acp.AGENT_METHODS.initialize, { protocolVersion: acp.PROTOCOL_VERSION })
    const session = await ctx.buildSession({ cwd: '/work', mcpServers: [] }).start()
    await run(new ActiveSessionHandle(session))
  })
}

function describeMessage(message: LoopMessage): string {
  if (message.kind === 'turnFailed') return 'turnFailed'
  if (message.kind === 'stop') return `stop:${message.stopReason}`
  const update = message.update
  return update.sessionUpdate === 'agent_message_chunk' && update.content.type === 'text'
    ? `chunk:${update.content.text}`
    : update.sessionUpdate
}

describe('ActiveSessionHandle', () => {
  it('turns a failed prompt into turnFailed and keeps delivering later turns (loop waiting)', async () => {
    await withSession(async (handle) => {
      const seen: string[] = []
      const loop = (async () => {
        while (seen.length < 4) seen.push(describeMessage(await handle.nextUpdate()))
      })()
      await expect(handle.prompt([{ type: 'text', text: 'first' }])).rejects.toBeDefined()
      await handle.prompt([{ type: 'text', text: 'second' }])
      await loop
      expect(seen).toEqual(['chunk:turn 1', 'turnFailed', 'chunk:turn 2', 'stop:end_turn'])
    })
  })

  it('turns a failed prompt into turnFailed when the error is read after the prompt settled', async () => {
    await withSession(async (handle) => {
      await expect(handle.prompt([{ type: 'text', text: 'first' }])).rejects.toBeDefined()
      expect(describeMessage(await handle.nextUpdate())).toBe('chunk:turn 1')
      expect(describeMessage(await handle.nextUpdate())).toBe('turnFailed')
    })
  })

  it('rejects nextUpdate after dispose', async () => {
    await withSession(async (handle) => {
      handle.dispose()
      await expect(handle.nextUpdate()).rejects.toThrow()
    })
  })
})
