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
    // Also used as the /pre action's pre hook. Only a completed initialization
    // supplies outputs to its main hook; start() can save a pid and then throw.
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
