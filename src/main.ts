import * as core from '@actions/core'
import { setup } from './setup'
import { start } from './start'
import { saveStartupResult } from './startup-result'

async function run(): Promise<void> {
  try {
    const ebpfSupported = await setup()

    if (!ebpfSupported) {
      core.setOutput('supported', 'false')
      core.saveState('cargowall-skipped', 'true')
      saveStartupResult(false)
      return
    }

    const result = await start()
    saveStartupResult(result.supported)
  } catch (error) {
    if (error instanceof Error) {
      core.setFailed(error.message)
    } else {
      core.setFailed(String(error))
    }
  }
}

run()
