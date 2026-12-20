import OpenAI from 'openai';

const responseItems = Symbol('OpenAI response items');

function toInput({ role, content }) {
  if (typeof content === 'string') return [{ role, content }];
  if (content[responseItems]) return content[responseItems];
  return content.map((block) => ({
    type: 'function_call_output', call_id: block.tool_use_id, output: block.content,
  }));
}

export function createOpenAiProvider({ apiKey, model }, client = new OpenAI({
  apiKey, timeout: 60_000, maxRetries: 0, logLevel: 'off', baseURL: 'https://api.openai.com/v1',
})) {
  return {
    async listModels() {
      const { data } = await client.models.list();
      // The Models API returns IDs and creation dates without endpoint or capability metadata.
      const studyModel = /^(?:gpt-[456](?:\.\d+)?(?:-(?:astra|sol|terra|luna|mini|nano|pro))?|gpt-4o(?:-mini)?|o[134](?:-mini|-pro)?)(?:-\d{4}-\d{2}-\d{2})?$/;
      const snapshot = /-\d{4}-\d{2}-\d{2}$/;
      return data.filter(({ id }) => studyModel.test(id))
        .sort((a, b) => Number(snapshot.test(a.id)) - Number(snapshot.test(b.id)) || b.created - a.created)
        .map(({ id }) => ({ id, label: id }));
    },
    async complete({ system, messages, max_tokens, tools }) {
      const response = await client.responses.create({
        model,
        instructions: Array.isArray(system) ? system.map(({ text }) => text).join('\n') : system,
        input: messages.flatMap(toInput),
        max_output_tokens: max_tokens,
        store: false,
        ...(tools?.length ? {
          tools: tools.map(({ name, description, input_schema }) => ({
            type: 'function', name, description, parameters: input_schema, strict: false,
          })),
          include: ['reasoning.encrypted_content'],
        } : {}),
      });

      if (response.status !== 'completed') {
        throw { code: response.incomplete_details?.reason || response.error?.code || 'incomplete_response' };
      }
      const content = response.output.flatMap((item) => {
        if (item.type === 'function_call') {
          let input;
          try {
            input = JSON.parse(item.arguments);
          } catch {
            throw { code: 'invalid_tool_arguments' };
          }
          return [{ type: 'tool_use', name: item.name, id: item.call_id, input }];
        }
        if (item.type === 'message') {
          return item.content.map((part) => ({ type: 'text', text: part.text ?? part.refusal }));
        }
        return [];
      });
      // Replay the response items in memory for tool follow-ups with store:false.
      Object.defineProperty(content, responseItems, { value: response.output });
      if (!content.length) throw { code: 'incomplete_response' };
      return { content, stop_reason: content.some((block) => block.type === 'tool_use') ? 'tool_use' : 'end_turn' };
    },
  };
}
