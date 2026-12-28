/**
 * Turns a cover into the app's colours: a ground and an ink for dark, and a pair for light. The hue is the cover's
 * strongest one; lightness is ours, so text stays readable whatever the cover looks like.
 */
export type Room = [darkGround: string, darkInk: string, lightGround: string, lightInk: string];
type Rgb = [number, number, number];

const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toGamma = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

/** sRGB (0 to 255) to OKLCH, hue in radians. */
function oklch(r: number, g: number, b: number): [l: number, c: number, h: number] {
  const [x, y, z] = [r, g, b].map((v) => toLinear(v / 255)) as Rgb;
  const l = Math.cbrt(0.4122214708 * x + 0.5363325363 * y + 0.0514459929 * z);
  const m = Math.cbrt(0.2119034982 * x + 0.6806995451 * y + 0.1073969566 * z);
  const s = Math.cbrt(0.0883024619 * x + 0.2817188376 * y + 0.6299787005 * z);
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, Math.hypot(a, bb), Math.atan2(bb, a)];
}

/** OKLCH to sRGB (0 to 1), easing the chroma down until the colour exists on a screen. */
function rgb(L: number, C: number, h: number): Rgb {
  for (let c = C; ; c -= 0.005) {
    const [a, b] = [Math.max(c, 0) * Math.cos(h), Math.max(c, 0) * Math.sin(h)];
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    const out: Rgb = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
    if (c <= 0 || out.every((v) => v >= -0.001 && v <= 1.001)) return out.map((v) => toGamma(Math.min(1, Math.max(0, v)))) as Rgb;
  }
}

const hex = (c: Rgb) => `#${c.map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('')}`;
const luminance = (c: Rgb) => 0.2126 * toLinear(c[0]) + 0.7152 * toLinear(c[1]) + 0.0722 * toLinear(c[2]);

export function contrast(a: Rgb, b: Rgb): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
export const parseHex = (s: string) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16) / 255) as Rgb;

/** The faintest text in the app: this much ink over the ground (the already read line, styles.css .was). */
export const FAINT = 0.66;
export const mix = (ink: Rgb, ground: Rgb, k: number) => ink.map((v, i) => v * k + ground[i]! * (1 - k)) as Rgb;

/** A ground and ink of one hue. Ground and ink move apart until even the faintest text passes 4.5 to 1. */
function pair(gl: number, gc: number, il: number, ic: number, h: number): [string, string] {
  const dir = il > gl ? 1 : -1;
  for (let step = 0; ; step += 0.01) {
    const ground = rgb(gl - dir * step, gc, h);
    const ink = rgb(Math.min(0.99, Math.max(0.05, il + dir * step)), ic, h);
    if (step > 0.25 || contrast(mix(ink, ground, FAINT), ground) >= 4.6) return [hex(ground), hex(ink)];
  }
}

export function roomOf(hue: number, chroma: number): Room {
  return [...pair(0.28, Math.min(chroma, 0.075), 0.93, Math.min(chroma, 0.04), hue), ...pair(0.87, Math.min(chroma, 0.075), 0.24, Math.min(chroma, 0.06), hue)] as Room;
}

/** The room for a cover's pixels (RGBA, as a canvas gives them). */
export function roomFromPixels(px: ArrayLike<number>): Room {
  const BINS = 24;
  const bins = Array.from({ length: BINS }, () => ({ w: 0, x: 0, y: 0 }));
  let n = 0;
  for (let i = 0; i + 3 < px.length; i += 4) {
    const [l, c, h] = oklch(px[i]!, px[i + 1]!, px[i + 2]!);
    n++;
    if (l < 0.12 || c < 0.02) continue; // Black, white and grey say nothing about the hue.
    const b = bins[Math.floor(((h / (2 * Math.PI) + 1) % 1) * BINS)]!;
    b.w += c;
    b.x += c * Math.cos(h);
    b.y += c * Math.sin(h);
  }
  const around = (i: number) => [bins[(i + BINS - 1) % BINS]!, bins[i]!, bins[(i + 1) % BINS]!];
  const weight = (i: number) => around(i).reduce((s, b) => s + b.w, 0);
  const best = bins.reduce((top, _, i) => (weight(i) > weight(top) ? i : top), 0);
  // A nearly colourless cover gets a nearly colourless room.
  if (!n || weight(best) / n < 0.006) return roomOf(-1.7, 0.012);
  const [x, y] = around(best).reduce(([x, y], b) => [x + b.x, y + b.y], [0, 0]);
  return roomOf(Math.atan2(y!, x!), Math.min(0.1, 0.05 + weight(best) / n));
}

/** The room for a cloth cover (components/Cover draws one in hsl(hue 30% 34%) when a book has no picture). */
export function roomFromHue(degrees: number): Room {
  const f = (n: number) => {
    const k = (n + degrees / 30) % 12;
    return 255 * (0.34 - 0.3 * 0.34 * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  };
  return roomOf(oklch(f(0), f(8), f(4))[2], 0.07);
}
