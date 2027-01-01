import { useEffect, useRef, useState } from 'react';
import { PlayIcon, StopIcon } from '../icons';

/** Kokoro's names say the language and the kind of voice: af_bella is an American woman. */
const LANGS: Record<string, string> = { a: 'English, American', b: 'English, British', e: 'Spanish', f: 'French', h: 'Hindi', i: 'Italian', j: 'Japanese', p: 'Portuguese', z: 'Chinese' };
function describe(kind: string, id: string) {
  const k = kind === 'kokoro' ? /^([a-z])([fm])_(.+)$/.exec(id) : null;
  return { group: (k && LANGS[k[1]!]) || '', name: (k ? k[3]! : id).replace(/^./, (x) => x.toUpperCase()), about: k ? (k[2] === 'f' ? 'Woman' : 'Man') : '' };
}

/** Which voices readers can pick. Those the service lists, each with a button to hear it; the rest can be typed in. */
export function Voices({ kind, listed, picked, onChange, ready, ask }: { kind: string; listed: string[]; picked: string[]; onChange: (v: string[]) => void; /** A model for voices is set. */ ready: boolean; ask: (voice: string) => Promise<ArrayBuffer> }) {
  // A voice that is unticked stays in the list, also before the service was asked.
  const [known, setKnown] = useState(picked);
  const all = [...new Set([...listed, ...known, ...picked])];
  const [typed, setTyped] = useState('');
  const [now, setNow] = useState<{ id: string; on: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const sound = useRef<{ ctx: AudioContext; src: AudioBufferSourceNode | null; turn: number } | null>(null);

  function stop() {
    const s = sound.current;
    if (!s) return;
    s.turn++;
    s.src?.stop();
    s.src = null;
    setNow(null);
  }
  useEffect(
    () => () => {
      const s = sound.current;
      if (s) s.turn++;
      void s?.ctx.close();
    },
    [],
  );

  async function play(id: string) {
    stop();
    setError(null);
    // Made inside the tap, or the browser keeps it silent.
    const s = (sound.current ??= { ctx: new AudioContext(), src: null, turn: 0 });
    void s.ctx.resume();
    const { turn } = s;
    setNow({ id, on: false });
    try {
      const buffer = await s.ctx.decodeAudioData(await ask(id)).catch((e) => {
        throw e instanceof DOMException ? new Error('The service sent sound this browser cannot play.') : e;
      });
      if (turn !== s.turn) return;
      s.src = s.ctx.createBufferSource();
      s.src.buffer = buffer;
      s.src.connect(s.ctx.destination);
      s.src.onended = () => turn === s.turn && stop();
      s.src.start();
      setNow({ id, on: true });
    } catch (e) {
      if (turn !== s.turn) return;
      setNow(null);
      setError(`${describe(kind, id).name}: ${(e as Error).message}`);
    }
  }
  function add() {
    const ids = typed.split(',').map((v) => v.trim()).filter(Boolean);
    setKnown([...known, ...ids]);
    onChange([...new Set([...picked, ...ids])]);
    setTyped('');
  }

  const groups = new Map<string, string[]>();
  for (const id of all) {
    const { group } = describe(kind, id);
    groups.set(group, [...(groups.get(group) ?? []), id]);
  }
  return (
    <div className="field voices" role="group" aria-labelledby="v-t">
      <div className="vt">
        <b id="v-t">Voices readers can pick</b>
        {all.length > 0 && (
          <>
            <span className="meta">
              {picked.length} of {all.length}
            </span>
            <button
              className="link"
              type="button"
              onClick={() => {
                setKnown(all);
                onChange(picked.length === all.length ? [] : all);
              }}
            >
              {picked.length === all.length ? 'Untick all' : 'Tick all'}
            </button>
          </>
        )}
      </div>
      {all.length > 0 ? (
        <div className="vlist" tabIndex={-1}>
          {[...groups].map(([group, ids]) => (
            <div key={group} role="group" aria-label={group || undefined}>
              {group && <p className="meta">{group}</p>}
              <ul>
                {ids.map((id) => {
                  const { name, about } = describe(kind, id);
                  const mine = now?.id === id ? now : null;
                  return (
                    <li key={id}>
                      <label>
                        <input
                          type="checkbox"
                          checked={picked.includes(id)}
                          onChange={(e) => {
                            setKnown(all);
                            onChange(e.target.checked ? [...picked, id] : picked.filter((v) => v !== id));
                          }}
                        />
                        <span>{name}</span>
                        {about && <span className="meta">{about}</span>}
                      </label>
                      <button className="icon" type="button" disabled={!ready} aria-busy={mine?.on === false} aria-label={mine ? `Stop ${name}` : `Hear ${name}`} title={ready ? undefined : 'Pick a model first'} onClick={() => (mine ? stop() : void play(id))}>
                        {mine ? <StopIcon /> : <PlayIcon />}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      ) : (
        <p className="meta">Press Check connection to list them.</p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!listed.length && (
        <div className="vadd">
          <input
            className="input"
            aria-label="Name of a voice"
            placeholder="Or type a voice's name"
            autoComplete="off"
            spellCheck={false}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              e.preventDefault();
              if (typed.trim()) add();
            }}
          />
          <button className="btn" type="button" disabled={!typed.trim()} onClick={add}>
            Add
          </button>
        </div>
      )}
    </div>
  );
}
