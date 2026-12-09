import Anthropic from '@anthropic-ai/sdk';

export function createAnthropicProvider({ apiKey, model }, client = new Anthropic({
  apiKey, timeout: 60_000, maxRetries: 0,
})) {
  return {
    complete: (request) => client.messages.create({ ...request, model }),
  };
}
