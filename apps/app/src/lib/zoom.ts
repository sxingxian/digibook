/** PDF zoom, relative to fit width: 1 is the page as wide as the screen allows, and is what "Reset zoom" returns to. */
export const MAX = 5;
const STEPS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 4, 5];

/** `whole` is the zoom that shows the whole page. A page can't get smaller than that, or than fit width if it is whole there. */
export const clampZoom = (z: number, whole: number) => Math.min(MAX, Math.max(Math.min(1, Math.max(0.1, whole)), z));

/** Close to fit width counts as fit width, so swiping turns the page again. */
export const settleZoom = (z: number) => (Math.abs(z - 1) < 0.05 ? 1 : z);

export const stepZoom = (z: number, dir: 1 | -1) => (dir > 0 ? STEPS.find((s) => s > z + 0.01) : STEPS.findLast((s) => s < z - 0.01)) ?? z;

export interface Box {
  w: number;
  h: number;
}

/**
 * Where a comic panel sits on screen at a zoom (1 = the panel fills `area`). Zoomed in, `at` is where its corner should be,
 * held so the panel's edges don't leave the screen. Zoomed out, the view slides from the panel to the whole page.
 * `panel` and `page` are sizes at zoom 1, `inPage` is the panel's corner on the page, also at zoom 1.
 */
export function placePanel(z: number, at: { x: number; y: number }, area: Box, panel: Box, page: Box, inPage: { x: number; y: number }, min: number): { x: number; y: number } {
  const out = z < 1 && min < 1 ? (1 - z) / (1 - min) : 0;
  const axis = (want: number, room: number, size: number, whole: number, offset: number) => {
    const middle = (room - size * z) / 2;
    if (z < 1) return middle + ((room - whole * z) / 2 + offset * z - middle) * out;
    return size * z <= room ? middle : Math.min(0, Math.max(room - size * z, want));
  };
  return { x: axis(at.x, area.w, panel.w, page.w, inPage.x), y: axis(at.y, area.h, panel.h, page.h, inPage.y) };
}
