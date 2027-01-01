import { useEffect, useImperativeHandle, useState, type Ref } from 'react';
import { adminApi } from '../admin-api';
import { AccessPicker, Row, Section, Seg, type Access } from '../parts';

export interface AiSaved {
  ttsProvider: 'off' | 'azure';
  ttsRegion: string | null;
  translateAccess: Access;
  translateRegion: string | null;
  aiAccess: Access;
  secrets: { azureSpeech: boolean; azureTranslator: boolean; ai: boolean };
}
/** How the Settings page's save bar drives this section. save() throws when something is refused. */
export interface AiHandle {
  save: () => Promise<void>;
  discard: () => void;
}

const VOICES = [
  ['off', 'Off'],
  ['azure', 'Microsoft Azure'],
] as const;
const region = (v: string) => v.trim().toLowerCase() || null;

/** Voices, translation and AI. It keeps its own draft and tells the page how many changes are not saved yet. */
export function AiSettings({ saved, onSaved, onDirty, ref }: { saved: AiSaved; onSaved: (s: Partial<Omit<AiSaved, 'secrets'>>) => void; onDirty: (n: number) => void; ref: Ref<AiHandle> }) {
  const start = () => ({ ttsProvider: saved.ttsProvider, ttsRegion: saved.ttsRegion ?? '', translateAccess: saved.translateAccess, translateRegion: saved.translateRegion ?? '', aiAccess: saved.aiAccess });
  const [d, setD] = useState(start);
  const voices = { ttsProvider: d.ttsProvider, ttsRegion: region(d.ttsRegion) };
  const help = { translateAccess: d.translateAccess, translateRegion: region(d.translateRegion), aiAccess: d.aiAccess };
  const changed = (part: Partial<AiSaved>) => (Object.keys(part) as (keyof AiSaved)[]).filter((k) => part[k] !== saved[k]).length;
  const dirty = changed(voices) + changed(help);
  useEffect(() => onDirty(dirty), [dirty, onDirty]);

  useImperativeHandle(ref, () => ({
    discard: () => setD(start()),
    save: async () => {
      if (changed(voices)) {
        await adminApi('/settings/voices', { method: 'PUT', body: { provider: voices.ttsProvider, region: voices.ttsRegion } });
        onSaved(voices);
      }
      if (changed(help)) {
        await adminApi('/settings/help', { method: 'PUT', body: help });
        onSaved(help);
      }
    },
  }));

  const field = (key: 'ttsRegion' | 'translateRegion', text: string) => (
    <Row title="Azure region" text={text} htmlFor={key}>
      <input id={key} className="input" placeholder="southeastasia" maxLength={30} value={d[key]} onChange={(e) => setD({ ...d, [key]: e.target.value.replace(/[^a-zA-Z0-9]/g, '') })} />
    </Row>
  );
  return (
    <Section id="ai" title="AI and voices" text="Services outside digibook that help with reading. Readers are asked first, book by book.">
      <Row title="Natural voices" text={<>Plus readers can have a book read by a natural voice. The text is sent to Azure, and 500,000 characters a month are free. {saved.secrets.azureSpeech ? 'The key is set.' : 'Add the AZURE_SPEECH_KEY secret to the API Worker first.'}</>}>
        <Seg label="Natural voices" options={VOICES} value={d.ttsProvider} onChange={(ttsProvider) => setD({ ...d, ttsProvider })} />
      </Row>
      {d.ttsProvider === 'azure' && field('ttsRegion', 'Where your Azure Speech resource is.')}
      <Row title="Translate selected text" text={<>With Microsoft Azure. Two million characters a month are free for the whole site, and each reader gets 100,000. {saved.secrets.azureTranslator ? 'The key is set.' : 'Add the AZURE_TRANSLATOR_KEY secret to the API Worker first.'}</>}>
        <AccessPicker label="Who can translate" value={d.translateAccess} onChange={(translateAccess) => setD({ ...d, translateAccess })} />
      </Row>
      {d.translateAccess !== 'off' && field('translateRegion', 'Where your Azure Translator resource is.')}
      <Row title="Story so far, people and questions" text={<>With Cloudflare Workers AI. It stops for the day before the free allowance runs out, about 50 answers for the whole site. Each reader gets 20 a day.{!saved.secrets.ai && ' Workers AI is not connected to the API Worker.'}</>}>
        <AccessPicker label="Who can use the story so far" value={d.aiAccess} onChange={(aiAccess) => setD({ ...d, aiAccess })} />
      </Row>
    </Section>
  );
}
