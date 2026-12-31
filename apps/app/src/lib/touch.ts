/**
 * A finger's events go to what it first touched, even once that has left the page (the text of a PDF page that turned
 * under it), and from there they reach nobody else. So this listens on it directly, from the moment it has gone.
 */
export function followTouch(e: Event, onMove: (e: Event) => void, onEnd: (e: Event) => void) {
  const el = e.target as Node;
  const move = (x: Event) => void (el.isConnected || onMove(x));
  const end = (x: Event) => {
    el.removeEventListener('touchmove', move);
    el.removeEventListener('touchend', end);
    el.removeEventListener('touchcancel', end);
    if (!el.isConnected) onEnd(x);
  };
  el.addEventListener('touchmove', move, { passive: false });
  el.addEventListener('touchend', end);
  el.addEventListener('touchcancel', end);
}
