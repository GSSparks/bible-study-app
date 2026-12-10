import { useEffect, useState } from 'react';
import { api } from '../api/client.js';

const providers = { anthropic: 'Anthropic', openai: 'OpenAI' };
const recommended = {
  anthropic: ['claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-opus-5-5'],
  openai: ['gpt-6.2-sol', 'gpt-6-luna', 'gpt-6.2-astra'],
};
const inputClass = 'block w-full rounded border border-rule bg-ink px-3 py-2 text-parchment';
const buttonClass = 'rounded border border-rule px-3 py-2 hover:border-brass disabled:opacity-50';

export default function AiConfigurationTab() {
  const [configuration, setConfiguration] = useState(null);
  const [provider, setProvider] = useState('anthropic');
  const [model, setModel] = useState('');
  const [key, setKey] = useState('');
  const [lookupKey, setLookupKey] = useState('');
  const [catalog, setCatalog] = useState(null);
  const [catalogError, setCatalogError] = useState('');
  const [remove, setRemove] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState(null);

  useEffect(() => {
    let cancelled = false;
    api.getAiConfiguration().then((data) => {
      if (cancelled) return;
      setConfiguration(data);
      setProvider(data.activeProvider);
      setModel(data.providers[data.activeProvider].model);
    }).catch((error) => {
      if (!cancelled) setFeedback({ error: true, message: error.message });
    });
    return () => { cancelled = true; };
  }, []);

  const keySource = configuration?.providers[provider].keySource;
  const fallback = recommended[provider].map((id) => ({ id, label: id }));
  const models = catalog ?? fallback;
  const selectedModel = model || models[0]?.id || '';

  useEffect(() => {
    setCatalog(null);
    setCatalogError('');
    if (remove || (!lookupKey && !keySource)) return;

    const controller = new AbortController();
    const options = { provider, ...(lookupKey ? { apiKey: lookupKey } : {}) };
    api.listAiModels(options, controller.signal).then(({ models }) => {
      if (!controller.signal.aborted) setCatalog(models);
    }).catch((error) => {
      if (!controller.signal.aborted) setCatalogError(error.message);
    });
    return () => controller.abort();
  }, [provider, keySource, lookupKey, remove]);

  function editProvider(next) {
    setProvider(next);
    setModel(configuration.providers[next].model);
    setKey('');
    setLookupKey('');
    setRemove(false);
    setFeedback(null);
  }

  async function submit(action) {
    const options = { provider };
    if (selectedModel && selectedModel !== configuration.providers[provider].model) options.model = selectedModel;
    if (remove) options.apiKey = null;
    else if (key.trim()) options.apiKey = key.trim();

    setBusy(true);
    setFeedback(null);
    try {
      if (action === 'test') {
        await api.testAiConnection(options);
        setFeedback({ message: `${providers[provider]} connection succeeded.` });
      } else {
        const data = await api.saveAiConfiguration({ ...options, activeProvider: provider });
        setConfiguration(data);
        setModel(data.providers[provider].model);
        setKey('');
        setLookupKey('');
        setRemove(false);
        setFeedback({ message: 'AI configuration saved.' });
      }
    } catch (error) {
      setFeedback({ error: true, message: error.message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="max-w-2xl space-y-4 text-sm text-parchment">
      <h3 className="font-display text-xl">AI configuration</h3>
      {configuration ? (
        <form onSubmit={(event) => { event.preventDefault(); submit('save'); }} autoComplete="off">
          <fieldset disabled={busy} className="space-y-4">
            <label className="block space-y-1">
              <span>Active Provider</span>
              <select className={inputClass} value={provider} onChange={(event) => editProvider(event.target.value)}>
                {Object.entries(providers).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select>
            </label>
            <label className="block space-y-1">
              <span>API key</span>
              <input className={inputClass} type="password" autoComplete="new-password" maxLength={512}
                placeholder={keySource ? '••••••••' : 'Enter API key'} value={key} disabled={remove}
                onChange={(event) => setKey(event.target.value)}
                onBlur={() => setLookupKey(key.trim())} />
            </label>
            <p className="text-muted">{keySource === 'saved' ? 'A key is saved.' : keySource === 'environment'
              ? 'A key is configured through the server environment.' : 'No key is configured.'}</p>
            {keySource && (
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={remove} onChange={(event) => {
                  setRemove(event.target.checked);
                  setKey('');
                  setLookupKey('');
                }} />
                Remove key and disable its environment fallback on save
              </label>
            )}
            <label className="block space-y-1">
              <span>Model ID</span>
              <select className={inputClass} value={selectedModel} onChange={(event) => setModel(event.target.value)}>
                {!selectedModel && <option value="">No models available</option>}
                {model && !models.some(({ id }) => id === model) && <option value={model}>{model}</option>}
                {models.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
              </select>
            </label>
            {catalogError && <p role="alert">Could not load available models. {catalogError}</p>}
            {catalog?.length === 0 && <p role="status">This key has no listed study models.</p>}
            <div className="flex flex-wrap gap-2">
              <button type="button" className={buttonClass} disabled={remove || !selectedModel} onClick={() => submit('test')}>Test Connection</button>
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
