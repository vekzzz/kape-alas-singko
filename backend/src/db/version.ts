/**
 * Admin forms send back the `updatedAt` they loaded, so an edit made on top of someone else's change is refused.
 * Versions are compared to the millisecond, because that is all a JSON date holds.
 */
export function sameVersion(version: Date, sent: string): boolean {
  return version.getTime() === new Date(sent).getTime();
}

/** The version a row gets when it is edited: now, but always later than the one it replaces. */
export function nextVersion(previous: Date, now: Date): Date {
  return new Date(Math.max(now.getTime(), previous.getTime() + 1));
}
