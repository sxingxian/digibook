import { appSettings, ttsUsage } from '@digibook/db';
import { and, eq, sql } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { asUser } from '../db';
import { fail, type AppEnv } from '../http';
import { planFor } from '../plan';

/**
 * Cloud voices for Plus: one sentence or paragraph at a time is sent to the provider (Azure AI Speech) and comes back
 * as MP3. Only the text being read aloud leaves the API, never the book file. Each reader has a monthly character cap.
 */
type C = Context<AppEnv>;
export const ttsRoutes = new Hono<AppEnv>();

ttsRoutes.use('*', async (c, next) => {
  if (c.get('surface') !== 'app') fail(404, 'not_found', 'Not found.');
  await next();
});

const month = () => new Date().toISOString().slice(0, 7) + '-01';

async function config(c: C) {
  const [s] = await c.get('db').select({ provider: appSettings.ttsProvider, region: appSettings.ttsRegion }).from(appSettings).limit(1);
  const ready = s?.provider === 'azure' && Boolean(s.region) && Boolean(c.env.AZURE_SPEECH_KEY);
  return { ready, region: s?.region ?? '' };
}

ttsRoutes.get('/', async (c) => {
  const user = c.get('me')!.user;
  const { ready } = await config(c);
  const plan = await planFor(c.get('db'), user);
  const [used] = await asUser(c.get('db'), user.id, (tx) =>
    tx.select({ n: ttsUsage.characters }).from(ttsUsage).where(and(eq(ttsUsage.userId, user.id), eq(ttsUsage.month, month()))),
  );
  return c.json({ available: ready, allowed: ready && plan.plus && plan.ttsChars > 0, used: used?.n ?? 0, cap: plan.ttsChars, provider: 'Microsoft Azure' });
});

interface AzureVoice {
  ShortName: string;
  LocalName: string;
  Locale: string;
  Gender: string;
  VoiceType: string;
}
let voiceCache: { at: number; region: string; voices: AzureVoice[] } | null = null;

ttsRoutes.get('/voices', async (c) => {
  const { ready, region } = await config(c);
  if (!ready) fail(404, 'tts_off', 'Cloud voices are not switched on.');
  if (!voiceCache || voiceCache.region !== region || Date.now() - voiceCache.at > 86400_000) {
    const res = await fetch(`https://${region}.tts.speech.microsoft.com/cognitiveservices/voices/list`, { headers: { 'Ocp-Apim-Subscription-Key': c.env.AZURE_SPEECH_KEY! } });
    if (!res.ok) fail(503, 'tts_unavailable', 'Cloud voices are not available right now.');
    voiceCache = { at: Date.now(), region, voices: ((await res.json()) as AzureVoice[]).filter((v) => v.VoiceType === 'Neural') };
  }
  const lang = (c.req.query('lang') ?? 'en').toLowerCase().split('-')[0]!.slice(0, 3);
  const voices = voiceCache.voices
    .filter((v) => v.Locale.toLowerCase().startsWith(lang))
    .map((v) => ({ id: v.ShortName, name: `${v.LocalName} (${v.Locale})`, gender: v.Gender }));
  c.header('Cache-Control', 'private, max-age=3600');
  return c.json({ voices });
});

const esc = (s: string) => s.replace(/[<>&"']/g, (ch) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[ch]!);

const speakSchema = z.object({
  text: z.string().trim().min(1).max(1500),
  voice: z.string().regex(/^[a-z]{2,3}-[A-Za-z0-9]{2,8}-[A-Za-z0-9:]+Neural$/),
  rate: z.number().min(0.5).max(2).default(1),
});

ttsRoutes.post('/', async (c) => {
  const parsed = speakSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) fail(400, 'invalid', 'That text or voice is not valid.');
  const { text, voice, rate } = parsed.data;
  const user = c.get('me')!.user;
  const db = c.get('db');
  const { ready, region } = await config(c);
  if (!ready) fail(404, 'tts_off', 'Cloud voices are not switched on.');
  const plan = await planFor(db, user);
  if (!plan.plus || plan.ttsChars <= 0) fail(403, 'plus_required', 'Cloud voices come with Plus. Device voices are free.');

  // Count the characters first, in one statement, so two tabs can't both slip under the cap.
  const n = text.length;
  const counted = await asUser(db, user.id, (tx) =>
    tx.execute<{ characters: number }>(sql`
      insert into tts_usage (user_id, month, characters) select ${user.id}, ${month()}::date, ${n} where ${n} <= ${plan.ttsChars}
      on conflict (user_id, month) do update set characters = tts_usage.characters + ${n}
        where tts_usage.characters + ${n} <= ${plan.ttsChars}
      returning characters`),
  );
  if (!counted.length) fail(409, 'tts_cap', "You've used this month's cloud voice allowance. Device voices still work.");

  const lang = voice.split('-').slice(0, 2).join('-');
  const pct = Math.round((rate - 1) * 100);
  const ssml = `<speak version="1.0" xml:lang="${lang}"><voice name="${voice}"><prosody rate="${pct >= 0 ? '+' : ''}${pct}%">${esc(text)}</prosody></voice></speak>`;
  const res = await fetch(`https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
    method: 'POST',
    headers: {
      'Ocp-Apim-Subscription-Key': c.env.AZURE_SPEECH_KEY!,
      'Content-Type': 'application/ssml+xml',
      'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3',
      'User-Agent': 'digibook',
    },
    body: ssml,
  });
  if (!res.ok || !res.body) {
    // Give the characters back: nothing was read.
    await asUser(db, user.id, (tx) => tx.execute(sql`update tts_usage set characters = greatest(0, characters - ${n}) where user_id = ${user.id} and month = ${month()}::date`));
    fail(503, 'tts_unavailable', 'The cloud voice did not answer. Try again, or switch to a device voice.');
  }
  return new Response(res.body, { headers: { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'no-store' } });
});
