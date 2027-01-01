import { useCallback, useEffect, useImperativeHandle, useState, type Ref } from 'react';
import { adminApi } from '../admin-api';
import { AccessPicker, Row, Section, type Access } from '../parts';
import { AiService, KINDS, type Service } from './AiService';

/** How the Settings page's save bar drives this section. save() throws when something is refused. */
export interface AiHandle {
  save: () => Promise<void>;
  discard: () => void;
}

interface Jobs {
  /** null: Cloudflare Workers AI. */
  aiService: string | null;
  aiAccess: Access;
  aiPerReader: number;
  aiPerDay: number;
  translateService: string | null;
  translateAccess: Access;
  translatePerReader: number;
  translatePerMonth: number;
  /** null: device voices only. */
  voiceService: string | null;
  voicePerMonth: number;
}
interface Ai {
  services: Service[];
  workersAi: boolean;
  owner: boolean;
  jobs: Jobs;
}
const KEYS = ['aiService', 'aiAccess', 'aiPerReader', 'aiPerDay', 'translateService', 'translateAccess', 'translatePerReader', 'translatePerMonth', 'voiceService', 'voicePerMonth'] as const;
type Count = 'aiPerReader' | 'aiPerDay' | 'translatePerReader' | 'translatePerMonth' | 'voicePerMonth';

/** AI services the owner adds, and which one does what. It keeps its own draft and tells the page how many changes are not saved yet. */
export function AiSettings({ onDirty, ref }: { onDirty: (n: number) => void; ref: Ref<AiHandle> }) {
  const [ai, setAi] = useState<Ai | null>(null);
  const [d, setD] = useState<Jobs | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<Service | 'new' | null>(null);

  const load = useCallback(
    () =>
      adminApi<Ai>('/ai').then(
        (r) => {
          setAi(r);
          setD((now) => now ?? r.jobs); // What is not saved yet stays when a service is added.
          setError(null);
        },
        (e) => setError((e as Error).message),
      ),
    [],
  );
  useEffect(() => void load(), [load]);

  const dirty = ai && d ? KEYS.filter((k) => d[k] !== ai.jobs[k]).length : 0;
  useEffect(() => onDirty(dirty), [dirty, onDirty]);
  useImperativeHandle(ref, () => ({
    discard: () => ai && setD(ai.jobs),
    save: async () => {
      if (!ai || !d || !dirty) return;
      if (KEYS.some((k) => typeof ai.jobs[k] === 'number' && !d[k])) throw new Error('Enter a limit of 1 or more for AI and voices.');
      await adminApi('/ai/jobs', { method: 'PUT', body: d });
      setAi({ ...ai, jobs: d });
    },
  }));

  const about = 'Add any AI you run or subscribe to, then pick what each one does. Keys are encrypted and never shown again.';
  if (!ai || !d)
    return (
      <Section id="ai" title="AI and voices" text={about}>
        <Row title={error ?? 'Loading…'}>
          {error && (
            <button className="btn" type="button" onClick={() => void load()}>
              Try again
            </button>
          )}
        </Row>
      </Section>
    );

  const set = (part: Partial<Jobs>) => setD({ ...d, ...part });
  const pick = (key: 'aiService' | 'translateService' | 'voiceService', job: string, none: string) => (
    <Row title="Service" htmlFor={key}>
      <select id={key} className="input" value={d[key] ?? ''} onChange={(e) => set({ [key]: e.target.value || null })}>
        <option value="">{none}</option>
        {ai.services
          .filter((s) => s.jobs.includes(job))
          .map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
      </select>
    </Row>
  );
  const limit = (key: Count, title: string, text?: string) => (
    <Row title={title} text={text} htmlFor={key}>
      <input id={key} className="input" inputMode="numeric" value={d[key] ? d[key].toLocaleString('en-SG') : ''} onChange={(e) => set({ [key]: Number(e.target.value.replace(/\D/g, '').slice(0, 9)) })} />
    </Row>
  );
  const workers = ai.workersAi ? 'Cloudflare Workers AI' : 'Cloudflare Workers AI (not connected)';
  const free = 'Workers AI also stops for the day at its free allowance, about 50 answers.';
  return (
    <>
      <Section id="ai" title="AI and voices" text={about}>
        {ai.services.map((s) => (
          <Row
            key={s.id}
            title={s.name}
            text={[KINDS[s.kind]?.name !== s.name && KINDS[s.kind]?.name, s.chatModel, s.speechModel, s.region, s.own && s.url && new URL(s.url).host].filter(Boolean).join(', ')}
          >
            <div className="svc">
              <span className={`st ${s.ok ? 'ok' : 'bad'}`}>{s.ok ? `Answered in ${Math.max(1, Math.round((s.tookMs ?? 0) / 1000))} s` : 'Not answering'}</span>
              {ai.owner && (
                <button className="btn" type="button" onClick={() => setOpen(s)}>
                  Edit<span className="sr"> {s.name}</span>
                </button>
              )}
            </div>
          </Row>
        ))}
        <Row title="Cloudflare Workers AI" text="Comes with digibook and needs no key. Free, for about 50 answers a day for the whole site.">
          <span className={`st ${ai.workersAi ? 'ok' : 'warn'}`}>{ai.workersAi ? 'Ready' : 'Not connected'}</span>
        </Row>
        <Row title="Something else" text={ai.owner ? 'OpenAI, Claude, Gemini, Azure, Ollama at home, or anything that takes the OpenAI format.' : 'Only the owner can add or change services.'}>
          {ai.owner && (
            <button className="btn" type="button" onClick={() => setOpen('new')}>
              Add a service
            </button>
          )}
        </Row>
      </Section>

      <Section id="ai-jobs" title="What they do" text="Readers are asked first, book by book, and asked again when you pick another service. Nothing moves to another service by itself.">
        <Row title={<span className="job">Story so far, people and questions</span>} text="Sends the chapters a reader has finished.">
          <AccessPicker label="Who can use the story so far" value={d.aiAccess} onChange={(aiAccess) => set({ aiAccess })} />
        </Row>
        {d.aiAccess !== 'off' && (
          <>
            {pick('aiService', 'chat', workers)}
            {limit('aiPerReader', 'Answers a day, each reader')}
            {limit('aiPerDay', 'Answers a day, whole site', d.aiService ? undefined : free)}
          </>
        )}
        <Row title={<span className="job">Translate selected text</span>} text="Sends only the words a reader picks.">
          <AccessPicker label="Who can translate" value={d.translateAccess} onChange={(translateAccess) => set({ translateAccess })} />
        </Row>
        {d.translateAccess !== 'off' && (
          <>
            {pick('translateService', 'translate', workers)}
            {limit('translatePerReader', 'Characters a month, each reader')}
            {limit('translatePerMonth', 'Characters a month, whole site', d.translateService ? undefined : free)}
          </>
        )}
        <Row title={<label htmlFor="voiceService" className="job">Natural voices</label>} text="Sends one sentence at a time. Comes with Plus, up to the characters set in each plan.">
          <select id="voiceService" className="input" value={d.voiceService ?? ''} onChange={(e) => set({ voiceService: e.target.value || null })}>
            <option value="">Off, device voices only</option>
            {ai.services
              .filter((s) => s.jobs.includes('speech'))
              .map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
          </select>
        </Row>
        {d.voiceService && limit('voicePerMonth', 'Characters a month, whole site')}
      </Section>
      {open && (
        <AiService
          service={open === 'new' ? null : open}
          onClose={() => setOpen(null)}
          onDone={() => {
            setOpen(null);
            void load();
          }}
        />
      )}
    </>
  );
}
