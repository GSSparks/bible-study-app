import Anthropic from '@anthropic-ai/sdk';

export function createAnthropicProvider({ apiKey, model }, client = new Anthropic({
  apiKey, timeout: 120_000, maxRetries: 0,
})) {
  return {
    async listModels() {
      // The existing SDK predates the typed Models resource.
      const models = [];
      let cursor;
      do {
        const page = await client.get('/v1/models', {
          query: { limit: 100, 'lifecycle[]': 'active', after_id: cursor },
        });
        models.push(...page.data.map(({ id, display_name }) => ({ id, label: display_name || id })));
        cursor = page.has_more ? page.last_id : undefined;
      } while (cursor);
      return models;
    },
    complete: (request) => client.messages.create({ ...request, model }),
  };
}
