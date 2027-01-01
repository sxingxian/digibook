import { useState, type FormEvent } from 'react';
import { adminApi, adminBytes } from '../admin-api';
import { Dialog } from '../parts';
import { Voices } from './Voices';

/** A service as the API tells it: what was set, never the secrets. */
export interface Service {
  id: string;
  kind: string;
  name: string;
  url: string | null;
  region: string | null;
  own: boolean;
  accessId: string | null;
  chatModel: string | null;
  speechModel: string | null;
  voices: string[];
  maxChars: number;
  ok: boolean;
  tookMs: number | null;
  hasKey: boolean;
  hasAccess: boolean;
  jobs: string[];
}
interface Found {
  models: string[];
  voices: string[];
  ms: number | null;
  /** Answers strangers too. */
  open: boolean;
}

/** What the form asks for. Addresses and formats are in the API (workers/api/src/ai.ts). */
export const KINDS: Record<string, { name: string; /** The owner types the address: the placeholder. */ url?: string; own?: boolean; chat?: boolean; speech?: string | true; azure?: boolean }> = {
  ollama: { name: 'Ollama', url: 'https://ollama.example.com', own: true, chat: true },
  lmstudio: { name: 'LM Studio', url: 'https://lmstudio.example.com', own: true, chat: true },
  kokoro: { name: 'Kokoro voices', url: 'https://voices.example.com', own: true, speech: 'kokoro' },
  openai: { name: 'OpenAI', chat: true, speech: true },
  claude: { name: 'Claude', chat: true },
  gemini: { name: 'Gemini', chat: true },
  openrouter: { name: 'OpenRouter', chat: true },
  mistral: { name: 'Mistral', chat: true },
  groq: { name: 'Groq', chat: true },
  deepseek: { name: 'DeepSeek', chat: true },
  'azure-translator': { name: 'Azure Translator', azure: true },
  'azure-speech': { name: 'Azure Speech', azure: true },
  other: { name: 'Other', url: 'https://ai.example.com/v1', chat: true, speech: true },
};
const SIZES = [12_000, 24_000, 56_000];
const NOT_CHAT = /tts|whisper|embed|dall-e|image|moderation|realtime|transcribe|sora/i;

const blank = (kind: string) => {
  const k = KINDS[kind]!;
  return { kind, name: kind === 'other' ? '' : k.name, url: '', region: '', own: Boolean(k.own), key: '', accessId: '', accessSecret: '', chatModel: '', speechModel: typeof k.speech === 'string' ? k.speech : '', voices: [] as string[], maxChars: k.own ? 12_000 : 56_000 };
};

/** Adds or changes one service. It saves by itself, after the API has tried the service once. */
export function AiService({ service, onClose, onDone }: { service: Service | null; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState(() =>
    service
      ? { ...blank(service.kind), ...service, url: service.url ?? '', region: service.region ?? '', accessId: service.accessId ?? '', chatModel: service.chatModel ?? '', speechModel: service.speechModel ?? '' }
      : blank('ollama'),
  );
  const [found, setFound] = useState<Found | null>(null);
  const [busy, setBusy] = useState<'check' | 'save' | 'remove' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const k = KINDS[f.kind]!;
  const set = (part: Partial<typeof f>) => {
    setF({ ...f, ...part });
    setError(null);
  };
  const body = () => ({
    id: service?.id,
    kind: f.kind,
    name: f.name.trim(),
    url: f.url,
    region: f.region,
    own: f.own,
    key: f.key.trim(),
    accessId: f.accessId.trim(),
    accessSecret: f.accessSecret.trim(),
    chatModel: f.chatModel,
    speechModel: f.speechModel,
    voices: f.voices,
    maxChars: f.maxChars,
  });

  async function run(what: 'check' | 'save' | 'remove', job: () => Promise<void>) {
    setBusy(what);
    setError(null);
    try {
      await job();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(null);
  }
  const check = () =>
    run('check', async () => {
      setFound(null);
      const r = await adminApi<Found>('/ai/services/check', { method: 'POST', body: body() });
      setFound(r);
      if (!f.voices.length && k.speech) setF((now) => ({ ...now, voices: r.voices }));
    });
  const save = (e: FormEvent) => {
    e.preventDefault();
    void run('save', async () => {
      await adminApi('/ai/services', { method: 'POST', body: body() });
      onDone();
    });
  };

  const text = (key: 'name' | 'url' | 'region' | 'key' | 'accessId' | 'accessSecret', label: string, o: { help?: string; placeholder?: string; secret?: boolean; required?: boolean; max?: number } = {}) => (
    <div className="field">
      <label htmlFor={`s-${key}`}>{label}</label>
      <input
        id={`s-${key}`}
        className="input"
        type={o.secret ? 'password' : 'text'}
        autoComplete={o.secret ? 'new-password' : 'off'}
        spellCheck={false}
        required={o.required}
        maxLength={o.max}
        placeholder={o.placeholder}
        value={f[key]}
        onChange={(e) => set({ [key]: e.target.value })}
      />
      {o.help && <p className="meta">{o.help}</p>}
    </div>
  );
  /** A list once the service has told what it has, a plain field before that or for a name that isn't listed. */
  const model = (key: 'chatModel' | 'speechModel', label: string, list: string[], required: boolean) => <Model id={`s-${key}`} label={label} list={list} required={required} value={f[key]} onChange={(v) => set({ [key]: v })} />;
  const sizes = SIZES.includes(f.maxChars) ? SIZES : [...SIZES, f.maxChars].sort((a, b) => a - b);

  return (
    <Dialog kind="modal wide" label={service ? `Edit ${service.name}` : 'Add a service'} onClose={onClose}>
      <h3>{service ? `Edit ${service.name}` : 'Add a service'}</h3>
      {!service && (
        <>
          <p>Pick what you run or subscribe to. Anything that takes the OpenAI format works under Other.</p>
          <div className="kinds" role="group" aria-label="Service">
            {Object.entries(KINDS).map(([kind, { name }]) => (
              <button
                key={kind}
                className="chip"
                type="button"
                aria-pressed={f.kind === kind}
                disabled={busy !== null}
                onClick={() => {
                  setF(blank(kind));
                  setFound(null);
                  setError(null);
                }}
              >
                {name}
              </button>
            ))}
          </div>
        </>
      )}
      <form onSubmit={save}>
        <fieldset disabled={busy !== null}>
          {text('name', 'Name readers see', { required: true, max: 60 })}
          {k.url && text('url', 'Address', { required: true, placeholder: k.url, max: 300, help: 'An https address on the internet. For a computer at home, make one with Cloudflare Tunnel.' })}
          {k.azure ? (
            <div className="pair">
              {text('key', 'Key', { secret: true, required: !service, placeholder: service?.hasKey ? 'Saved' : undefined, help: 'In the Azure portal, under Keys and Endpoint.' })}
              {text('region', 'Region', { required: true, placeholder: 'southeastasia', max: 30 })}
            </div>
          ) : (
            text('key', k.url ? 'API key (if it has one)' : 'API key', { secret: true, required: !k.url && !service, placeholder: service?.hasKey ? 'Saved' : undefined, help: k.url ? undefined : 'Make a key for digibook alone, with a spending limit.' })
          )}
          {k.url && (
            <>
              <div className="pair">
                {text('accessId', 'Access client ID', { max: 200 })}
                {text('accessSecret', 'Access client secret', { secret: true, placeholder: service?.hasAccess ? 'Saved' : undefined })}
              </div>
              <p className="meta under">From a Cloudflare Access service token. It keeps everyone else out of your AI.</p>
              <label className="check">
                <input type="checkbox" checked={f.own} onChange={(e) => set({ own: e.target.checked })} />
                We run this ourselves. Readers are told so.
              </label>
            </>
          )}
          {k.chat && (
            <div className="pair">
              {model('chatModel', k.speech ? 'Model for answers (optional)' : 'Model', (found?.models ?? []).filter((m) => f.kind !== 'openai' || !NOT_CHAT.test(m)), !k.speech)}
              <div className="field">
                <label htmlFor="s-max">Characters at once</label>
                <select id="s-max" className="input" value={f.maxChars} onChange={(e) => set({ maxChars: Number(e.target.value) })}>
                  {sizes.map((n) => (
                    <option key={n} value={n}>
                      {n.toLocaleString('en-SG')}
                    </option>
                  ))}
                </select>
                <p className="meta">Small models lose the start of long texts.</p>
              </div>
            </div>
          )}
          {k.speech && (
            <>
              {model('speechModel', k.chat ? 'Model for voices (optional)' : 'Model', (found?.models ?? []).filter((m) => f.kind !== 'openai' || /tts/.test(m)), !k.chat)}
              <Voices key={f.kind} kind={f.kind} listed={found?.voices ?? []} picked={f.voices} onChange={(voices) => set({ voices })} ready={Boolean(f.speechModel)} ask={(voice) => adminBytes('/ai/services/voice', { method: 'POST', body: { ...body(), voice } })} />
            </>
          )}
        </fieldset>
        <div role="status">
          {busy && busy !== 'remove' && <p className="result">Waiting for an answer. A model that has to start first can take a minute.</p>}
          {!busy && found && !error && (
            <p className="result ok">
              <b>{found.ms === null ? 'Connected. Now pick a model.' : `It works. Answered in ${Math.max(1, Math.round(found.ms / 1000))} s.`}</b> Only a test word was sent, not a book.
            </p>
          )}
          {!busy && found?.open && (
            <p className="result warn">
              <b>Anyone on the internet can use this AI.</b> Protect its address with Cloudflare Access, then fill in the client ID and secret above.
            </p>
          )}
        </div>
        {error && (
          <p className="result bad" role="alert">
            {error}
          </p>
        )}
        <div className="acts">
          {service && (
            <button className="btn danger" type="button" disabled={busy !== null} onClick={() => (removing ? void run('remove', () => adminApi(`/ai/services/${service.id}`, { method: 'DELETE' }).then(onDone)) : setRemoving(true))}>
              {removing ? 'Yes, remove it' : 'Remove'}
            </button>
          )}
          <span className="gap" />
          <button className="btn" type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="btn" type="button" disabled={busy !== null} onClick={(e) => e.currentTarget.form!.querySelector<HTMLInputElement>('#s-name:invalid, #s-url:invalid, #s-key:invalid, #s-region:invalid')?.reportValidity() ?? void check()}>
            {busy === 'check' ? 'Checking…' : 'Check connection'}
          </button>
          <button className="btn pri" type="submit" disabled={busy !== null}>
            {busy === 'save' ? 'Saving…' : service ? 'Save' : 'Add service'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function Model({ id, label, list, required, value, onChange }: { id: string; label: string; list: string[]; required: boolean; value: string; onChange: (v: string) => void }) {
  const [typing, setTyping] = useState(false);
  const pick = list.length > 0 && !typing && (!value || list.includes(value));
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {pick ? (
        <select id={id} className="input" required={required} value={value} onChange={(e) => (e.target.value === '…' ? setTyping(true) : onChange(e.target.value))}>
          <option value="">{required ? 'Pick a model' : 'None'}</option>
          {list.map((m) => (
            <option key={m}>{m}</option>
          ))}
          <option value="…">Type another name</option>
        </select>
      ) : (
        <input id={id} className="input" autoComplete="off" spellCheck={false} maxLength={120} required={required} placeholder="Check connection for a list" value={value} onChange={(e) => onChange(e.target.value)} />
      )}
    </div>
  );
}
