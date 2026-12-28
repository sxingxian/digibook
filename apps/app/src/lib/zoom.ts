/** PDF zoom, relative to fit width: 1 is the page as wide as the screen allows, and is what "Reset zoom" returns to. */
const MAX = 5;
const STEPS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 4, 5];

/** `whole` is the zoom that shows the whole page. A page can't get smaller than that, or than fit width if it is whole there. */
export const clampZoom = (z: number, whole: number) => Math.min(MAX, Math.max(Math.min(1, Math.max(0.1, whole)), z));

/** Close to fit width counts as fit width, so swiping turns the page again. */
export const settleZoom = (z: number) => (Math.abs(z - 1) < 0.05 ? 1 : z);

export const stepZoom = (z: number, dir: 1 | -1) => (dir > 0 ? STEPS.find((s) => s > z + 0.01) : STEPS.findLast((s) => s < z - 0.01)) ?? z;
