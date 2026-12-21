// Answers that arrive out of order: only the latest request may apply its result. next() starts a request and returns
// the check to make when its answer arrives; invalidate() drops every answer still on its way.
export function latestGuard() {
  let n = 0;
  return {
    next() { const mine = ++n; return () => mine === n; },
    invalidate() { n++; },
  };
}
