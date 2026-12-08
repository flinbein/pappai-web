export function historyRefreshes(refresh: () => void) {
  let subscribed = false;
  let initialRequested = false;
  let acknowledged = false;
  const initial=() => {
    if (initialRequested) return;
    initialRequested = true;
    refresh();
  };
  return {
    initial,
    ready() {
      if (acknowledged && !subscribed) refresh();
      acknowledged = true;
      subscribed = true;
    },
    failed() {
      subscribed = false;
      if (!initialRequested) initial();
    },
    event() {
      refresh();
    },
  };
}
