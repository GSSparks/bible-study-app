import { aiError, resolveAiConfiguration, validateOptions } from './configuration.js';
import { createAnthropicProvider } from './anthropic.js';
import { createOpenAiProvider } from './openai.js';

const adapters = { anthropic: createAnthropicProvider, openai: createOpenAiProvider };
const labels = { anthropic: 'Anthropic', openai: 'OpenAI' };

function safeProviderError(error, name) {
  const code = error.code ?? error.error?.type;
  if (code === 'insufficient_quota' || code === 'billing_hard_limit_reached' || error.status === 402) {
    return aiError(503, `${name} API credits or quota are exhausted.`);
  }
  if (error.status === 401) return aiError(502, `The ${name} API key is invalid or revoked.`);
  if (code === 'model_not_found' || error.status === 404) {
    return aiError(502, `The selected ${name} model is unavailable to this API key.`);
  }
  if (error.status === 403) return aiError(502, `The ${name} API key lacks the required permission.`);
  if (error.status === 429) return aiError(429, `${name} rate limit reached. Try again shortly.`);
  if (code === 'context_length_exceeded' || error.status === 413) {
    return aiError(400, `The request exceeds the ${name} model's context limit. Reduce the study context or start a new conversation.`);
  }
  if (code === 'max_output_tokens' || code === 'incomplete_response') {
    return aiError(502, `${name} did not finish the response. Try a shorter request or a different model.`);
  }
  if (error.status === 400 || error.status === 422) {
    return aiError(502, `${name} rejected the request. Verify that the selected model supports this AI feature.`);
  }
  if (error.name === 'APIConnectionTimeoutError' || error.message === 'Request timed out.'
      || error.status === 408 || error.status === 504) {
    return aiError(504, `The ${name} request timed out. Try again shortly.`);
  }
  return aiError(503, `${name} is unavailable or the connection failed. Try again shortly.`);
}

// Pin the provider, key and model for the lifetime of an operation, including tool rounds.
export async function getAiProvider(overrides) {
  const settings = await resolveAiConfiguration(overrides);
  const name = labels[settings.provider];
  if (!settings.apiKey) throw aiError(503, `No ${name} API key is configured. Set one in Admin → AI.`);
  if (!settings.model) throw aiError(503, `No ${name} model is configured. Set one in Admin → AI.`);
  const adapter = adapters[settings.provider](settings);
  return {
    async complete(request) {
      try {
        return await adapter.complete(request);
      } catch (error) {
        // SDK errors may contain credentials, private context and request headers.
        throw safeProviderError(error, name);
      }
    },
  };
}

export async function completeAi(request) {
  return (await getAiProvider()).complete(request);
}

export async function testAiConnection(options) {
  validateOptions(options);
  const provider = await getAiProvider(options);
  await provider.complete({
    max_tokens: 128,
    messages: [{ role: 'user', content: 'Reply with OK.' }],
  });
  return { ok: true };
}

export async function listAiModels(options) {
  validateOptions(options);
  const settings = await resolveAiConfiguration(options);
  if (!settings.apiKey) return { models: [] };
  try {
    return { models: await adapters[settings.provider](settings).listModels() };
  } catch (error) {
    throw safeProviderError(error, labels[settings.provider]);
  }
}
