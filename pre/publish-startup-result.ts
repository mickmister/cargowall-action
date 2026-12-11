import * as core from '@actions/core'
import { readStartupResult } from '../src/startup-result'

function run(): void {
  try {
    const result = readStartupResult()
    // Pre has no named step outputs. Publish them here without initializing again.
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
