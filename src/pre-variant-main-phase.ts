import * as core from '@actions/core'
import { readStartupResult } from './startup-result'

// This main entrypoint just publishes step output with info from the pre phase.
function run(): void {
  try {
    const result = readStartupResult()
    core.setOutput('supported', String(result.supported))
    if (result.pid !== null) core.setOutput('pid', result.pid)
  } catch (error) {
    if (error instanceof Error) {
      core.setFailed(error.message)
    } else {
      core.setFailed(String(error))
    }
  }
}

run()
