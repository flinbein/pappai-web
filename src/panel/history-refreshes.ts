// A subscription acknowledgement establishes the boundary for the initial read.
export function historyRefreshes(refresh: () => void) {
  let subscribed = false;
  let triedFallback = false;
  return {
    ready() {
      subscribed = true;
      triedFallback = false;
      refresh();
    },
    failed() {
      subscribed = false;
      if (triedFallback) return;
      triedFallback = true;
      refresh();
    },
    event() {
      if (subscribed) refresh();
    },
  };
}
