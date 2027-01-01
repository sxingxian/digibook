import { ttsUsage } from '@digibook/db';
import { and, eq, sql } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { AiError, aiSettings, faceOf, mark, openService, speak, voiceOk, voicesOf } from '../ai';
import { asUser } from '../db';
import { fail, type AppEnv } from '../http';
import { limit } from '../limit';
import { planFor } from '../plan';

/**
 * Cloud voices for Plus: one sentence or paragraph at a time is sent to the service the admin picked (ai.ts) and comes
 * back as MP3. Only the text being read aloud leaves the API, never the book file. Each reader has a monthly character cap.
 */
type C = Context<AppEnv>;
export const ttsRoutes = new Hono<AppEnv>();

ttsRoutes.use('*', async (c, next) => {
  if (c.get('surface') !== 'app') fail(404, 'not_found', 'Not found.');
  await next();
});

const month = () => new Date().toISOString().slice(0, 7) + '-01';

/** The service picked for voices, or null while only device voices are on. */
async function config(c: C) {
  const { s, voice } = await aiSettings(c.get('db'));
  return { s, service: voice && (await openService(c.env, voice)) };
}

ttsRoutes.get('/', async (c) => {
  const user = c.get('me')!.user;
  const { service } = await config(c);
  const plan = await planFor(c.get('db'), user);
  const [used] = await asUser(c.get('db'), user.id, (tx) =>
    tx.select({ n: ttsUsage.characters }).from(ttsUsage).where(and(eq(ttsUsage.userId, user.id), eq(ttsUsage.month, month()))),
  );
  return c.json({ available: Boolean(service), allowed: Boolean(service) && plan.plus && plan.ttsChars > 0, used: used?.n ?? 0, cap: plan.ttsChars, service: service && faceOf(service) });
});

ttsRoutes.get('/voices', async (c) => {
  const { service } = await config(c);
  if (!service) fail(404, 'tts_off', 'Cloud voices are not switched on.');
  const lang = (c.req.query('lang') ?? 'en').toLowerCase().split('-')[0]!.slice(0, 3);
  const voices = await voicesOf(service, lang).catch((e) => {
    if (e instanceof AiError) fail(503, 'tts_unavailable', 'Cloud voices are not available right now.');
    throw e;
  });
  c.header('Cache-Control', 'no-store'); // The service can change at any time.
  return c.json({ voices });
});

const speakSchema = z.object({ text: z.string().trim().min(1).max(1500), voice: z.string().min(1).max(120), service: z.string().max(80).default('') });

ttsRoutes.post('/', async (c) => {
  const parsed = speakSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) fail(400, 'invalid', 'That text or voice is not valid.');
  const { text, voice } = parsed.data;
  const user = c.get('me')!.user;
  const db = c.get('db');
  const { s, service } = await config(c);
  if (!service) fail(404, 'tts_off', 'Cloud voices are not switched on.');
  if (parsed.data.service !== faceOf(service).tag) fail(409, 'service_changed', 'Cloud voices now come from another service. Open the book again to see which one.');
  if (!voiceOk(service, voice)) fail(400, 'invalid', 'That text or voice is not valid.');
  const plan = await planFor(db, user);
  if (!plan.plus || plan.ttsChars <= 0) fail(403, 'plus_required', 'Cloud voices come with Plus. Device voices are free.');

  // Count the characters first, in one statement, so two tabs can't both slip under the cap. Without the casts Postgres
  // compares the numbers as text, and "6" is more than "500000".
  const n = text.length;
  const counted = await asUser(db, user.id, (tx) =>
    tx.execute<{ characters: number }>(sql`
      insert into tts_usage (user_id, month, characters) select ${user.id}, ${month()}::date, ${n}::int where ${n}::int <= ${plan.ttsChars}::int
      on conflict (user_id, month) do update set characters = tts_usage.characters + ${n}
        where tts_usage.characters + ${n} <= ${plan.ttsChars}
      returning characters`),
  );
  if (!counted.length) fail(409, 'tts_cap', "You've used this month's cloud voice allowance. Device voices still work.");

  try {
    await limit(db, `tts-all:${month()}`, s.voicePerMonth, 32 * 86400_000, 'Cloud voices have reached their limit for this month. Device voices still work.', n);
    const res = await speak(service, text, voice);
    await mark(db, service, true);
    return new Response(res.body, { headers: { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'no-store' } });
  } catch (e) {
    // Give the characters back: nothing was read.
    await asUser(db, user.id, (tx) => tx.execute(sql`update tts_usage set characters = greatest(0, characters - ${n}) where user_id = ${user.id} and month = ${month()}::date`));
    if (!(e instanceof AiError)) throw e;
    console.error(JSON.stringify({ msg: 'ai-service', kind: service.kind, status: e.status }));
    await mark(db, service, false);
    fail(503, 'tts_unavailable', 'The cloud voice did not answer. Try again, or switch to a device voice.');
  }
});
