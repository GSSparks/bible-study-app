import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getApp, createAuthAgent, bootstrapTestAdmin, createTestUser, loginAs } from './helpers.js';
import { config } from '../src/config.js';
import { prisma } from '../src/db/prisma.js';
import { getAiProvider } from '../src/services/ai/index.js';

const sdk = vi.hoisted(() => ({ anthropic: vi.fn(), openai: vi.fn(), openAiModels: vi.fn(), anthropicModels: vi.fn() }));
vi.mock('@anthropic-ai/sdk', () => ({
  default: class { messages = { create: sdk.anthropic }; get = sdk.anthropicModels; },
}));
vi.mock('openai', () => ({
  default: class { responses = { create: sdk.openai }; models = { list: sdk.openAiModels }; },
}));

const settings = '/api/admin/ai';
const request = { max_tokens: 128, messages: [{ role: 'user', content: 'Explain this passage.' }] };
const text = (value) => ({
  status: 'completed',
  output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: value }] }],
});

describe('AI providers', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    sdk.anthropic.mockResolvedValue({ content: [{ type: 'text', text: 'Claude reply' }], stop_reason: 'end_turn' });
    sdk.openai.mockResolvedValue(text('OpenAI reply'));
  });

  async function admin() {
    const app = await getApp();
    const agent = createAuthAgent(app);
    await bootstrapTestAdmin(agent);
    return { app, agent };
  }

  it('keeps existing Anthropic environment configuration on a migrated database', async () => {
    const { agent } = await admin();
    const previous = config.anthropicApiKey;
    config.anthropicApiKey = 'fixture-legacy-key';
    try {
      const res = await agent.get(settings).expect(200);
      expect(res.body.activeProvider).toBe('anthropic');
      expect(res.body.providers.anthropic.keySource).toBe('environment');
      expect(res.text).not.toContain(config.anthropicApiKey);
      const provider = await getAiProvider();
      expect((await provider.complete(request)).content[0].text).toBe('Claude reply');
      expect(sdk.anthropic).toHaveBeenCalledWith({ ...request, model: config.anthropicModel });
    } finally {
      config.anthropicApiKey = previous;
    }
  });

  it('keeps settings independent across saves and reloads, encrypts keys, and supports removal', async () => {
    const { app, agent } = await admin();
    await agent.put(settings).send({
      provider: 'anthropic', activeProvider: 'anthropic', model: 'claude-fixture', apiKey: 'fixture-anthropic-secret',
    }).expect(200);
    const save = await agent.put(settings).send({
      provider: 'openai', activeProvider: 'openai', model: 'gpt-fixture', apiKey: 'fixture-openai-secret',
    }).expect(200);
    expect(save.text).not.toContain('fixture-openai-secret');
    expect(save.headers['cache-control']).toBe('no-store');
    const otherSession = createAuthAgent(app);
    await loginAs(otherSession, 'admin', 'adminpass123');
    const reload = await otherSession.get(settings).expect(200);
    expect(reload.body).toEqual(save.body);
    expect(JSON.stringify(await prisma.appSetting.findMany())).not.toContain('fixture-openai-secret');
    expect(JSON.stringify(await prisma.appSetting.findMany())).not.toContain('fixture-anthropic-secret');
    expect((await (await getAiProvider()).complete(request)).content[0].text).toBe('OpenAI reply');
    expect(sdk.openai).toHaveBeenCalledWith({
      model: 'gpt-fixture', input: request.messages, max_output_tokens: 128, store: false,
    });

    await agent.put(settings).send({ provider: 'openai', activeProvider: 'anthropic' }).expect(200);
    expect((await (await getAiProvider()).complete(request)).content[0].text).toBe('Claude reply');
    expect(sdk.anthropic).toHaveBeenCalledWith({ ...request, model: 'claude-fixture' });
    const removed = await agent.put(settings).send({
      provider: 'openai', activeProvider: 'anthropic', apiKey: null,
    }).expect(200);
    expect(removed.body.providers.openai).toEqual({ model: 'gpt-fixture', keySource: null });
    await agent.post(settings + '/test').send({ provider: 'openai' }).expect(503);
  });

  it('rejects non-admin reads, saves and connection tests', async () => {
    const { app, agent } = await admin();
    await createTestUser(agent, { username: 'reader' });
    const reader = createAuthAgent(app);
    await loginAs(reader, 'reader', 'userpass123');
    for (const [client, status] of [[reader, 403], [createAuthAgent(app), 401]]) {
      await client.get(settings).expect(status);
      await client.post(settings + '/models').send({ provider: 'openai' }).expect(status);
      await client.put(settings).send({ activeProvider: 'openai' }).expect(status);
      await client.post(settings + '/test').send({ provider: 'openai' }).expect(status);
    }
    expect(sdk.openai).not.toHaveBeenCalled();
  });

  it.each([
    [{ status: 401 }, 502, /invalid or revoked/],
    [{ status: 403 }, 502, /permission/],
    [{ status: 404 }, 502, /unavailable/],
    [{ status: 429 }, 429, /rate limit/],
    [{ status: 429, code: 'insufficient_quota' }, 503, /credits or quota/],
    [{ name: 'APIConnectionTimeoutError' }, 504, /timed out/],
    [{ status: 500 }, 503, /connection failed/],
    [{ code: 'context_length_exceeded' }, 400, /context limit/],
  ])('sanitizes upstream errors without fallback (%j)', async (error, status, message) => {
    const { agent } = await admin();
    sdk.openai.mockRejectedValue({ ...error, message: 'fixture-sensitive-key' });
    const response = await agent.post(settings + '/test').send({
      provider: 'openai', model: 'gpt-fixture', apiKey: 'fixture-sensitive-key',
    }).expect(status);
    expect(response.body.error).toMatch(message);
    expect(response.text).not.toContain('fixture-sensitive-key');
    expect(sdk.anthropic).not.toHaveBeenCalled();
    const saved = await agent.get(settings).expect(200);
    expect(saved.body.providers.openai.keySource).toBeNull();
  });

  it('lists general-purpose OpenAI models with a draft key without saving it', async () => {
    const { agent } = await admin();
    sdk.openAiModels.mockResolvedValue({
      data: [
        { id: 'gpt-6.2-sol-2026-12-01', created: 3 },
        { id: 'gpt-image-2', created: 4 },
        { id: 'gpt-6.2-sol', created: 2 },
        { id: 'gpt-6-cyber', created: 5 },
      ],
    });
    const res = await agent.post(settings + '/models').send({
      provider: 'openai', apiKey: 'fixture-unsaved-model-key',
    }).expect(200);
    expect(res.body.models.map(({ id }) => id)).toEqual(['gpt-6.2-sol', 'gpt-6.2-sol-2026-12-01']);
    expect((await agent.get(settings)).body.providers.openai.keySource).toBeNull();
  });

  it('includes Claude model labels and follows pagination', async () => {
    const { agent } = await admin();
    sdk.anthropicModels
      .mockResolvedValueOnce({
        data: [{ id: 'claude-first', display_name: 'Claude First' }],
        has_more: true, last_id: 'claude-first',
      })
      .mockResolvedValueOnce({ data: [{ id: 'claude-second' }], has_more: false });
    const res = await agent.post(settings + '/models').send({
      provider: 'anthropic', apiKey: 'fixture-claude-model-key',
    }).expect(200);
    expect(res.body.models).toEqual([
      { id: 'claude-first', label: 'Claude First' },
      { id: 'claude-second', label: 'claude-second' },
    ]);
    expect(sdk.anthropicModels.mock.calls[1][1].query.after_id).toBe('claude-first');
  });

  it('replays tool calls and results with storage disabled', async () => {
    const { agent } = await admin();
    await agent.put(settings).send({
      provider: 'openai', activeProvider: 'openai', model: 'gpt-fixture', apiKey: 'fixture-openai-key',
    }).expect(200);
    const toolCall = { type: 'function_call', name: 'get_passage', call_id: 'call_1', arguments: '{"reference":"John 1:1"}' };
    sdk.openai.mockResolvedValueOnce({ status: 'completed', output: [toolCall] });
    const response = await agent.post('/api/context/ask').send({
      context: { passages: [{ kind: 'bible', module: 'KJV', reference: 'John 1:1', text: 'In the beginning' }], notes: [] },
      messages: request.messages,
    }).expect(200);
    expect(response.body.reply).toBe('OpenAI reply');
    const first = sdk.openai.mock.calls[0][0];
    const second = sdk.openai.mock.calls[1][0];
    expect(first.instructions).toContain('In the beginning');
    expect(first.tools[0]).toMatchObject({ type: 'function', name: 'get_passage' });
    expect(second).toMatchObject({ store: false, input: [
      request.messages[0], toolCall,
      { type: 'function_call_output', call_id: 'call_1' },
    ] });
  });
});
