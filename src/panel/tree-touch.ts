const holdRadius = 10;

function deliver(type:string, target:Element, touch:Touch, dataTransfer:DataTransfer, relatedTarget?:Element) {
  return target.dispatchEvent(new DragEvent(type, {
    bubbles:true, cancelable:true, clientX:touch.clientX, clientY:touch.clientY, dataTransfer, relatedTarget,
  }));
}

function insertText(target:Element, text:string) {
  const field = target.closest<HTMLElement>(
    'textarea:not([readonly]):not(:disabled), input:is(:not([type]),[type=text],[type=search],[type=email],[type=url],[type=tel],[type=password]):not([readonly]):not(:disabled), [contenteditable]:not([contenteditable=false])',
  );
  if (!field || !text) return;
  field.focus({preventScroll:true});
  // Use the browser editing operation so controlled fields and undo see the insertion.
  field.ownerDocument.execCommand('insertText',false,text);
}

export function trackTreeTouch(row:HTMLElement, start:Touch, holdDelay:number, finish:(touch?:Touch) => void) {
  const doc = row.ownerDocument;
  const listeners = new AbortController();
  const startTime = performance.now();
  const draggable = row.draggable;
  const options = {capture:true, passive:false, signal:listeners.signal};
  let drag:DataTransfer | undefined;
  let target:Element | undefined;
  let accepted = false;
  let last = start;
  if (draggable) row.draggable = false;

  function stop(menuTouch?:Touch) {
    if (listeners.signal.aborted) return;
    listeners.abort();
    if (draggable) row.draggable = true;
    if (drag) {
      if (target) deliver('dragleave',target,last,drag);
      deliver('dragend',row,last,drag);
    }
    finish(menuTouch);
  }

  function moveDrag(touch:Touch) {
    if (!drag) return;
    const next = doc.elementFromPoint(touch.clientX,touch.clientY) ?? undefined;
    if (next !== target) {
      if (target) deliver('dragleave',target,touch,drag,next);
      if (next) deliver('dragenter',next,touch,drag,target);
      target = next;
    }
    accepted = !!target && !deliver('dragover',target,touch,drag);
  }

  const finger = (event:TouchEvent) => Array.from(event.changedTouches).find(touch => touch.identifier === start.identifier);
  const moved = (touch:Touch) => Math.hypot(touch.clientX-start.clientX,touch.clientY-start.clientY) > holdRadius;
  const held = () => performance.now()-startTime >= holdDelay;
  doc.addEventListener('touchstart', event => { if (event.touches.length > 1) stop(); },options);
  doc.addEventListener('touchmove', event => {
    const touch = finger(event);
    if (!touch) return;
    last = touch;
    if (!drag) {
      if (!moved(touch)) return;
      if (!held() || !draggable || !event.cancelable || typeof DataTransfer !== 'function') {stop(); return;}
      const data = new DataTransfer();
      if (!deliver('dragstart',row,touch,data)) {stop(); return;}
      drag = data;
    }
    event.preventDefault();
    moveDrag(touch);
  },options);
  doc.addEventListener('touchend', event => {
    const touch = finger(event);
    if (!touch) return;
    last = touch;
    if (drag) {
      event.preventDefault();
      moveDrag(touch);
      if (target && accepted) deliver('drop',target,touch,drag);
      else if (target) insertText(target,drag.getData('text/plain'));
      stop();
    } else if (held() && !moved(touch)) {
      event.preventDefault();
      stop(touch);
    } else stop();
  },options);
  doc.addEventListener('touchcancel',event => { if (finger(event)) stop(); },options);
  doc.defaultView?.addEventListener('pagehide',() => stop(),options);
  return stop;
}
