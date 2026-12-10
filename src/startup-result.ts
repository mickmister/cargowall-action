import * as core from '@actions/core'

// Action-private state shared by the /pre variant's initialization and main.
// The pid itself is already saved by start() for post reporting.
const STARTUP_RESULT = 'cargowall-startup-result'

export type StartupResult =
  | { supported: true; pid: number }
  | { supported: false; pid: null }

export function saveStartupResult(supported: boolean): void {
  core.saveState(STARTUP_RESULT, supported ? 'ready' : 'unsupported')
}

export function readStartupResult(): StartupResult {
  const status = core.getState(STARTUP_RESULT)
  if (status === 'unsupported') return { supported: false, pid: null }
  if (status === 'ready') {
    const savedPid = core.getState('cargowall-pid')
    const pid = Number(savedPid)
    if (!/^[1-9]\d*$/.test(savedPid) || !Number.isSafeInteger(pid)) {
      throw new Error('CargoWall initialization completed without a valid saved pid.')
    }
    return { supported: true, pid }
  }
  if (status === '') {
    throw new Error(
      'CargoWall pre initialization did not complete; startup will not be retried in main. ' +
      'The /pre action requires a remote uses: owner/repo/pre@ref reference; local actions do not support pre hooks.'
    )
  }
  throw new Error('Invalid saved CargoWall startup result; startup will not be retried in main.')
}
