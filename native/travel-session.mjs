export function travelSessionEnded(result) {
  return (
    !['agent', 'done'].includes(result?.mode) ||
    ['cancelled', 'input-uncertain', 'release-uncertain', 'observation-error'].includes(result.reason)
  );
}

// Reuse the local detector while an operator reviews successive legs. Nothing
// reads the screen or sends input between calls. Each leg gets its own review,
// motion history and landmark tracker. The native adapter also binds to a
// single child process and invalidates frame tickets at both boundaries.
export async function createTravelSession({ sessionId, cycleId, open, load, execute }) {
  if (
    ![sessionId, cycleId].every((v) => typeof v === 'string' && v.trim()) ||
    ![open, load, execute].every((v) => typeof v === 'function')
  )
    throw Error('invalid-travel-session');
  let current,
    active = false,
    closed = false,
    closing,
    running;
  const controller = new AbortController();
  const verify = (...args) => (current ? current(...args) : { readOnly: true, screenVerified: false });
  const started = Date.now();
  const { game, tab, travel, routeModel } = await open(verify);
  function close() {
    if (closed) return closing;
    closed = true;
    current = undefined;
    controller.abort();
    // Revoke the adapter immediately. A failure in one cleanup path must
    // neither keep the other detector alive nor permit another request.
    const cleanup = [() => game.closeUiDetector(), () => game.closeDuDetector()];
    const stopped = (async () => tab.stop())();
    // A pending read may still be finishing inference. Stop it from
    // reopening a detector after the last cleanup.
    const settled = Promise.allSettled([running]);
    const modelClosed = Promise.resolve().then(() => routeModel?.close());
    closing = Promise.allSettled([stopped, modelClosed, ...cleanup.map((dispose) => settled.then(dispose))]).then(
      (results) => {
        const failed = results.find((item) => item.status === 'rejected');
        if (failed) throw failed.reason;
      }
    );
    return closing;
  }
  try {
    const model = await game.prepareUiDetector();
    if (model.status !== 'ready') throw Error('ui-required');
    const modelReady = routeModel?.prepare();
    const startupMs = Date.now() - started;
    async function run(input) {
      if (closed || active) throw Error(closed ? 'travel-session-closed' : 'travel-session-busy');
      const request = structuredClone(input);
      if (request?.flow !== 'travel' || request.sessionId !== sessionId || request.cycleId !== cycleId)
        throw Error('different-travel-session');
      active = true;
      try {
        const verifier = await load(request, false);
        if (closed) throw Error('travel-session-closed');
        current = verifier;
        let result;
        try {
          running = execute(request, travel, controller.signal);
          result = await running;
        } catch (error) {
          // Execution may have sent input before saving its receipt failed.
          await close();
          throw error;
        }
        if (travelSessionEnded(result)) await close();
        return result;
      } finally {
        current = undefined;
        running = undefined;
        active = false;
      }
    }
    return Object.freeze({ startupMs, engine:routeModel?'lumine':'rules', modelReady, run, close });
  } catch (error) {
    await close();
    throw error;
  }
}
