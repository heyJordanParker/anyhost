export const LIVE_MS = 9000
export const PING_MS = 3000
export const PONG_MS = 8000
export const ANSWER_MS = 14_000
export const TELL_MS = 12_000
export const EXIT_MS = 3000
export const NO_REPO_MS = 0
export const WAIT_HOLD_MS = 2000
export const TOLD_LANDS_MS = 2000
export const JOIN_MS = 20_000
export const SYNC_RETRY_MS = 50

export const TIMES: Record<string, string> = {
  ANYHOST_LIVE_MS: String(LIVE_MS),
  ANYHOST_PING_MS: String(PING_MS),
  ANYHOST_PONG_MS: String(PONG_MS),
  ANYHOST_ANSWER_MS: String(ANSWER_MS),
  ANYHOST_TELL_MS: String(TELL_MS),
  ANYHOST_LAST_BACKUP_MS: '3000',
  ANYHOST_EXIT_MS: String(EXIT_MS),
  ANYHOST_NO_REPO_MS: String(NO_REPO_MS),
  ANYHOST_WAIT_HOLD_MS: String(WAIT_HOLD_MS),
  ANYHOST_TOLD_LANDS_MS: String(TOLD_LANDS_MS),
  ANYHOST_SYNC_RETRY_MS: String(SYNC_RETRY_MS),
  ANYHOST_SNAPSHOT_MS: 'Infinity',
}

Object.assign(process.env, TIMES)
