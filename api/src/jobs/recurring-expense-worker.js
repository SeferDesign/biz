// Expenses only have dates, so a new day's are picked up within 15 minutes of midnight. The recurring expense routes
// process what a change makes due straight away.
export function startRecurringExpenseWorker(store, intervalMs = 15 * 60_000) {
  let running = null;
  const run = async () => {
    try {
      const activated = await store.processDueRecurringExpenses();
      if (activated) console.info(`Activated ${activated} planned expense${activated === 1 ? '' : 's'}`);
    } catch (error) {
      console.error(`Could not process recurring expenses: ${error.message}`);
    }
  };
  const processDue = () => {
    if (running) return running;
    running = run().finally(() => { running = null; });
    return running;
  };
  void processDue();
  const timer = setInterval(processDue, intervalMs);
  timer.unref();
  // Stopping returns the run in flight (if any), so a shutdown can wait for it instead of dropping a claimed invoice.
  return () => {
    clearInterval(timer);
    return running ?? Promise.resolve();
  };
}
