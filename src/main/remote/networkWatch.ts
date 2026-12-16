import { execFile } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import {
  isCandidateAddress,
  parseArpMac,
  parseLinuxDefaultGateway,
  parseMacDefaultGateway,
  parseWindowsDefaultGateway,
  type NetworkFingerprint,
  type RemoteAddressCandidate
} from '@shared/remote'

/** 待ち受けに選べるアドレス（IPv4、ループバック・リンクローカル以外）。 */
export function listAddressCandidates(): RemoteAddressCandidate[] {
  const candidates: RemoteAddressCandidate[] = []
  for (const [interfaceName, infos] of Object.entries(os.networkInterfaces())) {
    for (const info of infos ?? []) {
      if (isCandidateAddress(info.address, info.family, info.internal)) {
        candidates.push({ interfaceName, address: info.address })
      }
    }
  }
  return candidates
}

function addressPresent(interfaceName: string, address: string): boolean {
  return (os.networkInterfaces()[interfaceName] ?? []).some((info) => info.address === address)
}

/** Windows の System32 にあるコマンド（PATH を当てにしない）。 */
function system32(name: string): string {
  return path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', name)
}

/** コマンドの標準出力。失敗・時間切れは空文字。 */
function run(file: string, args: string[]): Promise<string> {
  return new Promise((resolve) => {
    execFile(file, args, { timeout: 3000, windowsHide: true }, (err, stdout) => {
      resolve(err ? '' : String(stdout))
    })
  })
}

async function defaultGateway(interfaceName: string, address: string): Promise<string | null> {
  if (process.platform === 'darwin') return parseMacDefaultGateway(await run('/sbin/route', ['-n', 'get', 'default']))
  if (process.platform === 'win32') {
    return parseWindowsDefaultGateway(await run(system32('route.exe'), ['print', '-4', '0.0.0.0']), address)
  }
  return parseLinuxDefaultGateway(await run('ip', ['-4', 'route', 'show', 'default']), interfaceName)
}

async function macOf(ip: string): Promise<string | null> {
  if (process.platform === 'darwin') return parseArpMac(await run('/usr/sbin/arp', ['-n', ip]), ip)
  if (process.platform === 'win32') return parseArpMac(await run(system32('arp.exe'), ['-a', ip]), ip)
  return parseArpMac(await run('ip', ['neigh', 'show', ip]), ip)
}

/** いまのネットワークを見分ける値。 */
export async function readFingerprint(interfaceName: string, address: string): Promise<NetworkFingerprint> {
  const present = addressPresent(interfaceName, address)
  const gatewayAddress = present ? await defaultGateway(interfaceName, address) : null
  const gatewayMac = gatewayAddress ? await macOf(gatewayAddress) : null
  return { addressPresent: present, gatewayAddress, gatewayMac }
}
