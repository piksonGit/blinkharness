/** Build a local desktop client with the repository's locked package manager. */
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'

const { values } = parseArgs({ options: {
  installer: { type: 'boolean' },
  check: { type: 'boolean' },
} })
const mac = process.platform === 'darwin'
if (!(mac && ['arm64', 'x64'].includes(process.arch)) && !(process.platform === 'win32' && process.arch === 'x64')) {
  throw new Error('Use a native macOS arm64/x64 or Windows x64 Node.js installation.')
}
const root = import.meta.dirname
const platform = mac ? 'mac' : 'win'
const script = `package:desktop:${platform}:${process.arch}:unsigned`
const output = join(root, 'apps', 'desktop', '.desktop-build', 'targets', `${platform}-${process.arch}`, 'unsigned-artifacts')

/** Run only fixed pnpm commands. Windows resolves pnpm.cmd through cmd.exe. */
function pnpm(args) {
  const result = spawnSync('pnpm', args, { cwd: root, stdio: 'inherit', shell: !mac })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
}

pnpm(['install', '--frozen-lockfile'])
pnpm(['run', script, '--check'])
if (!values.check) {
  pnpm(['run', script, ...(values.installer ? [] : ['--dir'])])
  const client = mac
    ? join(output, process.arch === 'arm64' ? 'mac-arm64' : 'mac', 'blinkharness.app')
    : join(output, 'win-unpacked', 'blinkharness.exe')
  if (!existsSync(client)) throw new Error(`Missing desktop client at ${client}`)
  console.log('blinkharness', client)
  if (values.installer) console.log('Installer directory', output)
}
