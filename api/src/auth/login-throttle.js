// Slows password guessing against one account, however many addresses the guesses come from. The per-address limiter in
// routing/security.js cannot see a distributed run; this counts failed password and two-factor attempts per email address.
//
// The counts live in this process, so a restart clears them. That is enough for a single API host: it still caps a run
// at a handful of guesses per window, and what it cannot do is lock the owner out for longer than the window.
export function createLoginThrottle({ maxFailures = 10, windowMs = 15 * 60_000, maxTracked = 5_000, now = () => Date.now() } = {}) {
  const attempts = new Map();

  function current(key) {
    const entry = attempts.get(key);
    if (!entry) return null;
    if (now() - entry.first > windowMs) {
      attempts.delete(key);
      return null;
    }
    return entry;
  }

  return {
    // True while the account has used up its failed attempts for the window.
    isLocked(key) {
      return (current(key)?.count ?? 0) >= maxFailures;
    },
    recordFailure(key) {
      const entry = current(key);
      if (entry) {
        entry.count += 1;
        return;
      }
      if (attempts.size >= maxTracked) {
        for (const tracked of attempts.keys()) current(tracked);
        if (attempts.size >= maxTracked) attempts.delete(attempts.keys().next().value);
      }
      attempts.set(key, { count: 1, first: now() });
    },
    recordSuccess(key) {
      attempts.delete(key);
    }
  };
}
