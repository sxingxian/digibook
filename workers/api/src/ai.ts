import { aiServices, appSettings, type Db } from '@digibook/db';
import { eq } from 'drizzle-orm';
import { asSystem } from './db';
import { openSecret } from './crypto';
import type { Env } from './env';
import { internetHost, readUpTo } from './outbound';

/**
 * The AI services the owner adds in the admin portal. Nearly all of them, cloud or local, take the request format OpenAI
 * started; Claude and Azure have their own. Keys go only to the address they were saved with: redirects are never followed.
 */
export type Job = 'chat' | 'translate' | 'speech';
interface Kind {
  /** Fixed address. Without one the owner types it. */
  url?: string;
  format: 'openai' | 'claude' | 'azure-translator' | 'azure-speech';
  jobs: Job[];
  /** Voices to offer where the service has no list to read. */
  voices?: string[];
}
const CHAT: Job[] = ['chat', 'translate'];
const KINDS: Record<string, Kind> = {
  ollama: { format: 'openai', jobs: CHAT },
  lmstudio: { format: 'openai', jobs: CHAT },
  kokoro: { format: 'openai', jobs: ['speech'] },
  openai: { url: 'https://api.openai.com/v1', format: 'openai', jobs: [...CHAT, 'speech'], voices: ['alloy', 'ash', 'coral', 'echo', 'fable', 'nova', 'onyx', 'sage', 'shimmer'] },
  claude: { url: 'https://api.anthropic.com/v1', format: 'claude', jobs: CHAT },
  gemini: { url: 'https://generativelanguage.googleapis.com/v1beta/openai', format: 'openai', jobs: CHAT },
  openrouter: { url: 'https://openrouter.ai/api/v1', format: 'openai', jobs: CHAT },
  mistral: { url: 'https://api.mistral.ai/v1', format: 'openai', jobs: CHAT },
  groq: { url: 'https://api.groq.com/openai/v1', format: 'openai', jobs: CHAT },
  deepseek: { url: 'https://api.deepseek.com/v1', format: 'openai', jobs: CHAT },
  'azure-translator': { format: 'azure-translator', jobs: ['translate'] },
  'azure-speech': { format: 'azure-speech', jobs: ['speech'] },
  other: { format: 'openai', jobs: [...CHAT, 'speech'] },
};
export const kindOf = (kind: string): Kind | undefined => (Object.hasOwn(KINDS, kind) ? KINDS[kind] : undefined);

/** A service with its secrets open. Never leaves the API. */
export interface Service {
  id: string;
  kind: string;
  name: string;
  url: string | null;
  region: string | null;
  own: boolean;
  key: string | null;
  accessId: string | null;
  accessSecret: string | null;
  chatModel: string | null;
  speechModel: string | null;
  voices: string[];
  maxChars: number;
  rev: number;
  ok: boolean;
}

/** What a service can be picked for, with the models it was given. */
export function jobsOf(s: Pick<Service, 'kind' | 'chatModel' | 'speechModel'>): Job[] {
  const k = kindOf(s.kind);
  if (!k) return [];
  if (k.format.startsWith('azure')) return k.jobs;
  return k.jobs.filter((j) => (j === 'speech' ? s.speechModel : s.chatModel));
}

/** https on the internet, and none of digibook's own sites. Other names on the same domain are fine: a tunnel to a home computer has one. */
export function serviceUrl(env: Env, raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  const ours = [env.APP_URL, env.ADMIN_URL].map((x) => new URL(x).hostname);
  if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash || !internetHost(host) || ours.includes(host)) return null;
  const path = u.pathname.replace(/\/+$/, '');
  return u.origin + (path || '/v1');
}

type Row = typeof aiServices.$inferSelect;
export async function openService(env: Env, r: Row): Promise<Service> {
  return {
    ...r,
    key: r.keyEnc && (await openSecret(env, `${r.id}:key`, r.keyEnc)),
    accessSecret: r.accessSecretEnc && (await openSecret(env, `${r.id}:access`, r.accessSecretEnc)),
  };
}
export async function serviceById(env: Env, db: Db, id: string): Promise<Service | null> {
  const [r] = await asSystem(db, (tx) => tx.select().from(aiServices).where(eq(aiServices.id, id)).limit(1));
  return r ? openService(env, r) : null;
}

/** What the app is told, and sends back with each request, so nothing goes to a service the reader was not asked about. */
export interface Face {
  tag: string;
  name: string;
  own: boolean;
  /** Most characters of a book in one request. */
  room: number;
}
export const WORKERS_AI: Face = { tag: 'workers-ai', name: 'Cloudflare', own: false, room: 56_000 };
export const faceOf = (s: Pick<Service, 'id' | 'rev' | 'name' | 'own' | 'maxChars'>): Face => ({ tag: `${s.id}.${s.rev}`, name: s.name, own: s.own, room: s.maxChars });

export async function aiSettings(db: Db) {
  return asSystem(db, async (tx) => {
    const [s] = await tx.select().from(appSettings).limit(1);
    const rows = await tx.select().from(aiServices);
    const find = (id: string | null | undefined) => rows.find((r) => r.id === id) ?? null;
    return { s: s!, answers: find(s?.aiService), translate: find(s?.translateService), voice: find(s?.voiceService) };
  });
}

// ===== Requests =====

/** Why a service failed, in words for the admin. Readers get a plainer line. */
export class AiError extends Error {
  constructor(
    message: string,
    public status = 0,
  ) {
    super(message);
  }
}

function headersFor(s: Service): Record<string, string> {
  const h: Record<string, string> = {};
  const k = kindOf(s.kind)!;
  if (s.key) {
    if (k.format === 'claude') h['x-api-key'] = s.key;
    else if (k.format === 'openai') h.Authorization = `Bearer ${s.key}`;
    else h['Ocp-Apim-Subscription-Key'] = s.key;
  }
  if (k.format === 'claude') h['anthropic-version'] = '2023-06-01';
  if (k.format === 'azure-translator') h['Ocp-Apim-Subscription-Region'] = s.region!;
  if (!k.url && s.accessId && s.accessSecret) {
    h['CF-Access-Client-Id'] = s.accessId;
    h['CF-Access-Client-Secret'] = s.accessSecret;
  }
  return h;
}

async function send(s: Service, url: string, init: RequestInit & { headers?: Record<string, string> } = {}, timeout = 120_000): Promise<Response> {
  const res = await fetch(url, { ...init, redirect: 'manual', headers: { ...headersFor(s), ...init.headers }, signal: AbortSignal.timeout(timeout) }).catch((e: unknown) => {
    throw new AiError((e as Error)?.name === 'TimeoutError' ? `${s.name} took too long to answer. Try a smaller model.` : `${s.name} didn't answer. Check the address, and that it can be reached from the internet.`);
  });
  if (res.ok) return res;
  void res.body?.cancel();
  const { status } = res;
  throw new AiError(
    status >= 300 && status < 400
      ? `${s.name} sent us to another address. With Cloudflare Access, check the client ID and secret, and that the policy's action is Service Auth.`
      : status === 401 || status === 403
        ? s.accessId
          ? `${s.name} turned us away. Check the key and the Access client ID and secret.`
          : `${s.name} did not accept this key.`
        : status === 404
          ? `${s.name} has nothing at this address, or not this model.`
          : status === 402 || status === 429
            ? `${s.name} has reached its limit or has no credit left.`
            : status >= 500
              ? `${s.name} is not running or not reachable right now (error ${status}).`
              : `${s.name} refused the request (error ${status}). Check the model.`,
    status,
  );
}

async function json<T>(res: Response): Promise<T> {
  const bytes = await readUpTo(res, 2_000_000);
  try {
    return JSON.parse(new TextDecoder().decode(bytes ?? undefined)) as T;
  } catch {
    throw new AiError('The answer was not in a format digibook knows. Check the address.');
  }
}
const post = (body: object) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

/** Thinking counts as output with most models, so there is room for some before the short answer. */
const MAX_TOKENS = 4000;

type Text = string | { type?: string; text?: string }[] | null | undefined;
const words = (t: Text) => (Array.isArray(t) ? t.filter((p) => p.type === 'text').map((p) => p.text ?? '').join('') : (t ?? ''));

export async function chat(s: Service, system: string, user: string): Promise<string | null> {
  let text: string;
  if (kindOf(s.kind)!.format === 'claude') {
    const r = await json<{ content?: Text }>(await send(s, `${s.url}/messages`, post({ model: s.chatModel, max_tokens: MAX_TOKENS, system, messages: [{ role: 'user', content: user }] })));
    text = words(r.content);
  } else {
    const r = await json<{ choices?: { message?: { content?: Text } }[] }>(
      await send(
        s,
        `${s.url}/chat/completions`,
        post({
          model: s.chatModel,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ],
          // OpenAI's newer models refuse the old name and any temperature of their own.
          ...(s.kind === 'openai' ? { max_completion_tokens: MAX_TOKENS } : { max_tokens: MAX_TOKENS, temperature: 0.2 }),
          ...(s.kind === 'ollama' ? { reasoning_effort: 'none' } : {}),
        }),
      ),
    );
    text = words(r.choices?.[0]?.message?.content);
  }
  // Some local models write their thinking into the answer.
  return text.replace(/^\s*<think>[^]*?<\/think>/, '').trim() || null;
}

export async function azureTranslate(s: Service, text: string, to: string): Promise<{ text: string; from: string | null } | null> {
  const r = await json<{ detectedLanguage?: { language?: string }; translations?: { text?: string }[] }[]>(
    await send(s, `https://api.cognitive.microsofttranslator.com/translate?api-version=3.0&textType=plain&to=${to}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify([{ Text: text }]) }, 15_000),
  );
  const out = r?.[0]?.translations?.[0]?.text;
  return out ? { text: out, from: r[0]!.detectedLanguage?.language ?? null } : null;
}

// ===== Voices =====

export interface Voice {
  id: string;
  name: string;
}
interface AzureVoice {
  ShortName: string;
  LocalName: string;
  Locale: string;
  VoiceType: string;
}
let azureVoices: { at: number; tag: string; voices: AzureVoice[] } | null = null;
/** Kokoro's names start with a letter for the language. */
const KOKORO: Record<string, string> = { a: 'en', b: 'en', e: 'es', f: 'fr', h: 'hi', i: 'it', j: 'ja', p: 'pt', z: 'zh' };

/** Voices for a language. Those of other services speak whatever they are given. */
export async function voicesOf(s: Service, lang: string): Promise<Voice[]> {
  if (s.kind === 'azure-speech') {
    const { tag } = faceOf(s);
    if (azureVoices?.tag !== tag || Date.now() - azureVoices.at > 86400_000) {
      const all = await json<AzureVoice[]>(await send(s, `https://${s.region}.tts.speech.microsoft.com/cognitiveservices/voices/list`, {}, 15_000));
      azureVoices = { at: Date.now(), tag, voices: all.filter((v) => v.VoiceType === 'Neural') };
    }
    return azureVoices.voices.filter((v) => v.Locale.toLowerCase().startsWith(lang)).map((v) => ({ id: v.ShortName, name: `${v.LocalName} (${v.Locale})` }));
  }
  const fits = s.kind === 'kokoro' ? s.voices.filter((v) => KOKORO[v[0]!] === lang) : s.voices;
  return fits.map((id) => ({ id, name: (s.kind === 'kokoro' ? id.replace(/^[a-z]{2}_/, '') : id).replace(/^./, (x) => x.toUpperCase()) }));
}

const esc = (s: string) => s.replace(/[<>&"']/g, (ch) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[ch]!);
const AZURE_VOICE = /^[a-z]{2,3}-[A-Za-z0-9]{2,8}-[A-Za-z0-9:]+Neural$/;
export const voiceOk = (s: Service, voice: string) => (s.kind === 'azure-speech' ? AZURE_VOICE.test(voice) : s.voices.includes(voice));

/** MP3 of a sentence or paragraph. */
export async function speak(s: Service, text: string, voice: string): Promise<Response> {
  let res: Response;
  if (s.kind === 'azure-speech') {
    const lang = voice.split('-').slice(0, 2).join('-');
    res = await send(
      s,
      `https://${s.region}.tts.speech.microsoft.com/cognitiveservices/v1`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/ssml+xml', 'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3', 'User-Agent': 'digibook' },
        body: `<speak version="1.0" xml:lang="${lang}"><voice name="${voice}">${esc(text)}</voice></speak>`,
      },
      30_000,
    );
  } else res = await send(s, `${s.url}/audio/speech`, post({ model: s.speechModel, input: text, voice, response_format: 'mp3' }), 60_000);
  if (!res.body || /json|html|text/.test(res.headers.get('Content-Type') ?? '')) {
    void res.body?.cancel();
    throw new AiError(`${s.name} did not send audio.`);
  }
  return res;
}

/** A line to hear a voice with, in the language it was made for where its name tells. */
const LINES: Record<string, string> = {
  en: 'The lamp was still on when she opened the book again.',
  es: 'La lámpara seguía encendida cuando volvió a abrir el libro.',
  fr: "La lampe était encore allumée quand elle rouvrit le livre.",
  hi: 'जब उसने किताब फिर से खोली, तब भी दीपक जल रहा था।',
  it: 'La lampada era ancora accesa quando riaprì il libro.',
  ja: '彼女がもう一度本を開いたとき、明かりはまだついていた。',
  pt: 'A lâmpada ainda estava acesa quando ela abriu o livro de novo.',
  zh: '她再次翻开书时，灯还亮着。',
};
export const lineFor = (s: Service, voice: string) => LINES[(s.kind === 'kokoro' && KOKORO[voice[0]!]) || 'en']!;

// ===== Checking one before it is saved =====

export interface Found {
  models: string[];
  voices: string[];
}
const ID = /^[\w.:/@+() -]{1,120}$/;

/** What the service says it has. Empty when it keeps no such list. */
export async function look(s: Service): Promise<Found> {
  const k = kindOf(s.kind)!;
  if (k.format.startsWith('azure')) return { models: [], voices: [] };
  const list = async (path: string) => json<Record<string, unknown>>(await send(s, `${s.url}${path}`, {}, 20_000));
  const ids = (x: unknown) => (Array.isArray(x) ? x.map((m: unknown) => (typeof m === 'string' ? m : String((m as { id?: unknown })?.id ?? ''))).filter((m) => ID.test(m)) : []);
  let failed: unknown;
  const models = await list(k.format === 'claude' ? '/models?limit=100' : '/models').then(
    (r) => ids(r.data).map((m) => (s.kind === 'gemini' ? m.replace(/^models\//, '') : m)),
    (e) => ((failed = e), []),
  );
  let voices = k.voices ?? [];
  if (k.jobs.includes('speech') && !k.voices) voices = await list('/audio/voices').then((r) => ids(r.voices), () => []);
  if (failed && (k.voices || !voices.length)) throw failed; // Some voice servers list voices but no models.
  return { models: models.sort().slice(0, 1000), voices: voices.slice(0, 200) };
}

/** Uses it once for everything it was set up for, with a made-up line. Throws an AiError that says what is wrong. */
export async function tryOut(s: Service): Promise<number> {
  const start = Date.now();
  const jobs = jobsOf(s);
  if (!jobs.length) throw new AiError('Pick a model first.');
  if (s.kind === 'azure-translator') {
    if (!(await azureTranslate(s, 'Hello', 'fr'))) throw new AiError(`${s.name} did not translate the test word.`);
  } else if (jobs.includes('chat') && !(await chat(s, 'You answer in one word.', 'Say hello.'))) throw new AiError(`${s.name} answered with nothing. Try another model.`);
  if (s.kind === 'azure-speech') await voicesOf(s, 'en');
  else if (jobs.includes('speech')) {
    if (!s.voices.length) throw new AiError('Add at least one voice.');
    await readUpTo(await speak(s, 'Hello.', s.voices[0]!), 2_000_000);
  }
  return Date.now() - start;
}

/** Whether strangers can use it too: the owner's own machine, asked without the key. */
export async function wideOpen(s: Service): Promise<boolean> {
  if (!s.own || !s.url) return false;
  const res = await fetch(`${s.url}/models`, { redirect: 'manual', signal: AbortSignal.timeout(10_000) }).catch(() => null);
  void res?.body?.cancel();
  return Boolean(res?.ok);
}

/** Keeps the status in the portal true. Only writes when it changes. */
export async function mark(db: Db, s: Service, ok: boolean) {
  if (s.ok !== ok) await asSystem(db, (tx) => tx.update(aiServices).set({ ok }).where(eq(aiServices.id, s.id)));
}
