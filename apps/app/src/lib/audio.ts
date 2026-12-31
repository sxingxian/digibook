import type { IAudioMetadata } from 'music-metadata';
import { joinMp3 } from './mp3';

export interface AudioChapter {
  title: string;
  /** Seconds from the beginning. */
  start: number;
}
export interface AudioInfo {
  duration: number;
  chapters: AudioChapter[];
}
export const isAudioFile = (f: Pick<File, 'name'>) => /\.(m4b|m4a|mp3)$/i.test(f.name);
/** 30 hours at a good quality. */
export const MAX_AUDIO_BYTES = 2_000_000_000;
const MAX_CHAPTERS = 1000;

export type AudioResult =
  | { ok: true; format: 'm4b' | 'mp3'; file: File; title: string; authors: string; cover: Blob | null; audio: AudioInfo }
  | { ok: false; reason: string };

const REASONS = {
  audible: 'This is an Audible file. It is protected by DRM and only opens in Audible.',
  itunes: 'This audiobook is protected by Apple DRM and only opens in Apple Books.',
  parts: 'Only MP3 parts can be joined. Add an M4B file on its own.',
  mixed: 'These parts were recorded at different sample rates, so they can\'t be joined into one audiobook.',
  size: 'Audiobooks can be up to 2 GB.',
  unreadable: "We couldn't read this audiobook. It may be damaged.",
};
const no = (reason: string): AudioResult => ({ ok: false, reason });
const natural = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
const bare = (name: string) => name.replace(/\.\w{3,4}$/, '').replace(/_+/g, ' ').trim();
const ascii = (b: Uint8Array) => new TextDecoder('latin1').decode(b);

/** Looks for a DRM sample entry in the index of an MP4 file. Walks the boxes, so the sound itself is not read. */
async function mp4Problem(file: File): Promise<string | null> {
  for (let at = 0; at + 8 <= file.size; ) {
    const h = new DataView(await file.slice(at, at + 16).arrayBuffer());
    const name = ascii(new Uint8Array(h.buffer, 4, 4));
    const size = h.getUint32(0) === 1 ? Number(h.getBigUint64(8)) : h.getUint32(0) || file.size - at;
    if (size < 8) return REASONS.unreadable;
    if (name === 'ftyp' && /^aax/i.test(ascii(new Uint8Array(await file.slice(at + 8, at + 12).arrayBuffer())))) return REASONS.audible;
    if (name === 'moov') {
      if (size > 100_000_000) return REASONS.unreadable;
      const moov = ascii(new Uint8Array(await file.slice(at, at + size).arrayBuffer()));
      if (/drms|sinf[\s\S]{4}(frma|schm)/.test(moov)) return REASONS.itunes;
      if (/stsd[\s\S]{12}(aavd)/.test(moov)) return REASONS.audible;
      return null;
    }
    at += size;
  }
  return REASONS.unreadable;
}

/** Parts in the order they are heard: by their track numbers when all have one, or else by name (2 before 10). */
export function inOrder<T extends { name: string; track: number | null; disk: number | null }>(parts: T[]): T[] {
  const key = (p: T) => (p.disk ?? 1) * 10_000 + (p.track ?? 0);
  const numbered = parts.every((p) => p.track) && new Set(parts.map(key)).size === parts.length;
  return [...parts].sort((a, b) => (numbered ? key(a) - key(b) : natural.compare(a.name, b.name)));
}

/** Clean titles, in order, one for each start. Without any, one chapter that is the whole book. */
export function tidyChapters(list: AudioChapter[], duration: number, title: string): AudioChapter[] {
  const out: AudioChapter[] = [];
  for (const c of [...list].sort((a, b) => a.start - b.start)) {
    if (!(c.start >= 0) || c.start >= duration || out.length >= MAX_CHAPTERS || (out.length && c.start - out.at(-1)!.start < 0.5)) continue;
    out.push({ title: c.title.replace(/\s+/g, ' ').trim().slice(0, 200) || `Part ${out.length + 1}`, start: Math.round(c.start * 1000) / 1000 });
  }
  if (!out.length) return [{ title: title.slice(0, 200), start: 0 }];
  if (out[0]!.start < 3) out[0]!.start = 0;
  else out.unshift({ title: 'Opening', start: 0 });
  return out;
}

/** The names of the parts as chapter names: their titles, unless every part is called the same. */
export function partNames(parts: { name: string; title?: string }[]): string[] {
  const titles = parts.map((p) => p.title?.trim() ?? '');
  if (titles.every(Boolean) && new Set(titles).size === titles.length) return titles;
  const names = parts.map((p) => bare(p.name));
  // "Moby Dick 01", "Moby Dick 02": what they share says nothing.
  let same = 0;
  while (names.length > 1 && names[0]![same] !== undefined && names.every((n) => n[same] === names[0]![same])) same++;
  const rest = names.map((n) => n.slice(same).replace(/^[\s\-_.]+/, ''));
  return rest.map((r, i) => (/\p{L}/u.test(r) ? r.replace(/^\d+[\s\-_.]+/, '') : `Part ${i + 1}`));
}

/** One audiobook: an M4B or MP3 file, or MP3 parts that belong together. */
export async function inspectAudio(files: File[]): Promise<AudioResult> {
  if (files.reduce((n, f) => n + f.size, 0) > MAX_AUDIO_BYTES) return no(REASONS.size);
  const mp3 = files.every((f) => /\.mp3$/i.test(f.name));
  if (!mp3 && files.length > 1) return no(REASONS.parts);
  try {
    if (!mp3) {
      const problem = await mp4Problem(files[0]!);
      if (problem) return no(problem);
    }
    const { parseBlob } = await import('music-metadata');
    const tags = new Map<File, IAudioMetadata>();
    for (const f of files) tags.set(f, await parseBlob(f, { duration: false, includeChapters: true, skipPostHeaders: true }));
    const parts = inOrder(files.map((f) => ({ file: f, name: f.name, title: tags.get(f)!.common.title, track: tags.get(f)!.common.trackNumber ?? null, disk: tags.get(f)!.common.discNumber ?? null })));
    const { common, format } = tags.get(parts[0]!.file)!;
    const title = ((files.length > 1 ? common.album : (common.album ?? common.title)) || (files.length > 1 ? '' : common.title) || bare(parts[0]!.name)).trim().slice(0, 500);
    const authors = (common.albumArtist ?? common.artist ?? '').trim().slice(0, 500);
    const picture = common.picture?.[0];
    const cover = picture ? new Blob([picture.data as Uint8Array<ArrayBuffer>], { type: picture.format }) : null;
    const inside = (common.chapters ?? format.chapters ?? []).map((c) => ({ title: c.title, start: Number(c.start) / (c.timeScale ?? 1) }));

    if (!mp3) {
      if (!format.duration) return no(REASONS.unreadable);
      const file = new File([files[0]!], `${title}.m4b`, { type: 'audio/mp4' });
      return { ok: true, format: 'm4b', file, title, authors, cover, audio: { duration: format.duration, chapters: tidyChapters(inside, format.duration, title) } };
    }
    const joined = await joinMp3(parts.map((p) => p.file));
    if (!joined) return no(REASONS.unreadable);
    if (joined === 'mixed') return no(REASONS.mixed);
    const names = partNames(parts);
    const chapters = parts.length > 1 ? joined.starts.map((start, i) => ({ title: names[i]!, start })) : inside;
    return { ok: true, format: 'mp3', file: new File([joined.file], `${title}.mp3`, { type: 'audio/mpeg' }), title, authors, cover, audio: { duration: joined.duration, chapters: tidyChapters(chapters, joined.duration, title) } };
  } catch {
    return no(REASONS.unreadable);
  }
}

// ===== The same place in the ebook =====

const ROMAN: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100 };
const roman = (s: string) => [...s].reduce((n, ch, i, all) => n + (ROMAN[ch]! < (ROMAN[all[i + 1]!] ?? 0) ? -ROMAN[ch]! : ROMAN[ch]!), 0);
const COUNT = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];

/** "Chapter IV. The Sea" and "04 - The Sea": number 4, name "the sea". */
export function nameParts(title: string): { number: number | null; name: string } {
  let words: string[] = title.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const lead = /^(chapter|kapitel|chapitre|capítulo|capitulo|capitolo|hoofdstuk|track|part)$/.test(words[0] ?? '');
  if (lead) words = words.slice(1);
  const w = words[0] ?? '';
  const n = /^\d{1,3}$/.test(w) ? Number(w) : COUNT.includes(w) && lead ? COUNT.indexOf(w) + 1 : /^[ivxlc]+$/.test(w) && (lead || words.length === 1 || /^[ivxlc]+[.:]/i.test(title)) ? roman(w) : null;
  return { number: n, name: (n === null ? words : words.slice(1)).join(' ') };
}

/** Which of `titles` is this chapter: the same name first, then the same number. -1: none, or no way to tell. */
export function sameChapter(title: string, titles: string[]): number {
  const want = nameParts(title);
  const all = titles.map(nameParts);
  const only = (hit: (p: { number: number | null; name: string }) => boolean) => (all.filter(hit).length === 1 ? all.findIndex(hit) : -1);
  if (want.name.length > 2) {
    const i = only((p) => p.name === want.name);
    if (i >= 0) return i;
  }
  return want.number === null ? -1 : only((p) => p.number === want.number && (!p.name || !want.name));
}
