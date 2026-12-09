import { useEffect, useState } from 'react';
import { api } from '../api/client.js';

const providers = { anthropic: 'Anthropic', openai: 'OpenAI' };
const inputClass = 'block w-full rounded border border-rule bg-ink px-3 py-2 text-parchment';
const buttonClass = 'rounded border border-rule px-3 py-2 hover:border-brass disabled:opacity-50';

export default function AiConfigurationTab() {
  const [configuration, setConfiguration] = useState(null);
  const [activeProvider, setActiveProvider] = useState('anthropic');
  const [provider, setProvider] = useState('anthropic');
  const [model, setModel] = useState('');
  const [key, setKey] = useState('');
  const [remove, setRemove] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState(null);

  useEffect(() => {
    let cancelled = false;
    api.getAiConfiguration().then((data) => {
      if (cancelled) return;
      setConfiguration(data);
      setActiveProvider(data.activeProvider);
      setProvider(data.activeProvider);
      setModel(data.providers[data.activeProvider].model);
    }).catch((error) => {
      if (!cancelled) setFeedback({ error: true, message: error.message });
    });
    return () => { cancelled = true; };
  }, []);

  function editProvider(next) {
    setProvider(next);
    setModel(configuration.providers[next].model);
    setKey('');
    setRemove(false);
    setFeedback(null);
  }

  async function submit(action) {
    const options = { provider };
    if (model.trim() !== configuration.providers[provider].model) options.model = model.trim();
    if (remove) options.apiKey = null;
    else if (key.trim()) options.apiKey = key.trim();

    setBusy(true);
    setFeedback(null);
    try {
      if (action === 'test') {
        await api.testAiConnection(options);
        setFeedback({ message: `${providers[provider]} connection succeeded.` });
      } else {
        const data = await api.saveAiConfiguration({ ...options, activeProvider });
        setConfiguration(data);
        setModel(data.providers[provider].model);
        setKey('');
        setRemove(false);
        setFeedback({ message: 'AI configuration saved.' });
      }
    } catch (error) {
      setFeedback({ error: true, message: error.message });
    } finally {
      setBusy(false);
    }
  }

  const keySource = configuration?.providers[provider].keySource;
  return (
    <section className="max-w-2xl space-y-4 text-sm text-parchment">
      <h3 className="font-display text-xl">AI configuration</h3>
      {configuration ? (
        <form onSubmit={(event) => { event.preventDefault(); submit('save'); }} autoComplete="off">
          <fieldset disabled={busy} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="space-y-1">
                <span>Active provider</span>
                <select className={inputClass} value={activeProvider} onChange={(event) => setActiveProvider(event.target.value)}>
                  {Object.entries(providers).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                </select>
              </label>
              <label className="space-y-1">
                <span>Provider to configure</span>
                <select className={inputClass} value={provider} onChange={(event) => editProvider(event.target.value)}>
                  {Object.entries(providers).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                </select>
              </label>
            </div>
            <label className="block space-y-1">
              <span>Model ID</span>
              <input className={inputClass} value={model} maxLength={200} autoCapitalize="none"
                spellCheck={false} onChange={(event) => setModel(event.target.value)} />
            </label>
            <label className="block space-y-1">
              <span>API key</span>
              <input className={inputClass} type="password" autoComplete="new-password" maxLength={512}
                placeholder={keySource ? '••••••••' : 'Enter API key'} value={key} disabled={remove}
                onChange={(event) => setKey(event.target.value)} />
            </label>
            <p className="text-muted">{keySource === 'saved' ? 'A key is saved.' : keySource === 'environment'
              ? 'A key is configured through the server environment.' : 'No key is configured.'}</p>
            {keySource && (
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={remove} onChange={(event) => {
                  setRemove(event.target.checked);
                  setKey('');
                }} />
                Remove key and disable its environment fallback on save
              </label>
            )}
            <div className="flex flex-wrap gap-2">
              <button type="button" className={buttonClass} disabled={remove} onClick={() => submit('test')}>Test Connection</button>
              <button type="submit" className={buttonClass}>Save Configuration</button>
            </div>
          </fieldset>
        </form>
      ) : !feedback && <p role="status">Loading AI configuration…</p>}
      {busy && <p role="status">Working…</p>}
      {feedback && <p role={feedback.error ? 'alert' : 'status'}>{feedback.message}</p>}
    </section>
  );
}
