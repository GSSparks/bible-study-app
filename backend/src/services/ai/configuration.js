import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { config } from '../../config.js';
import { prisma } from '../../db/prisma.js';

const providers = ['anthropic', 'openai'];
const defaults = {
  get anthropic() { return { apiKey: config.anthropicApiKey, model: config.anthropicModel }; },
  openai: { apiKey: process.env.OPENAI_API_KEY || null, model: process.env.OPENAI_MODEL || '' },
};
const activeKey = 'ai.provider';
const setting = (provider, field) => `ai.${provider}.${field}`;
const keys = [activeKey, ...providers.flatMap((p) => [setting(p, 'apiKey'), setting(p, 'model')])];

export function aiError(status, message) {
  return Object.assign(new Error(message), { status });
}

function encryptionKey() {
  return hkdfSync('sha256', process.env.AI_CREDENTIAL_SECRET || config.sessionSecret, '', 'scriptkata-ai-credentials-v1', 32);
}

function encrypt(key, provider) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  cipher.setAAD(Buffer.from(provider));
  const ciphertext = Buffer.concat([cipher.update(key, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), ciphertext].map((part) => part.toString('base64')).join('.');
}

function decrypt(value, provider) {
  try {
    const [iv, tag, ciphertext] = value.split('.').map((part) => Buffer.from(part, 'base64'));
    const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), iv);
    decipher.setAAD(Buffer.from(provider));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch {
    throw aiError(503, 'The saved AI key cannot be decrypted. Check the server credential secret or replace the key in Admin.');
  }
}

async function readSettings() {
  const rows = await prisma.appSetting.findMany({ where: { key: { in: keys } } });
  return Object.fromEntries(rows.map(({ key, value }) => [key, value]));
}

function validateProvider(provider) {
  if (!providers.includes(provider)) throw aiError(400, 'Choose Anthropic or OpenAI.');
}

export function validateOptions({ provider, model, apiKey }) {
  validateProvider(provider);
  if (model !== undefined && (typeof model !== 'string' || !/^[a-zA-Z0-9_.:-]{1,200}$/.test(model))) {
    throw aiError(400, 'Enter a valid model ID.');
  }
  if (apiKey !== undefined && apiKey !== null
      && (typeof apiKey !== 'string' || !/^\S{1,512}$/.test(apiKey))) {
    throw aiError(400, 'Enter a valid API key or choose Remove key.');
  }
}

export async function getAiConfiguration() {
  const rows = await readSettings();
  return {
    activeProvider: rows[activeKey] ?? 'anthropic',
    providers: Object.fromEntries(providers.map((provider) => {
      const storedKey = rows[setting(provider, 'apiKey')];
      return [provider, {
        model: rows[setting(provider, 'model')] ?? defaults[provider].model,
        keySource: storedKey === undefined
          ? (defaults[provider].apiKey ? 'environment' : null)
          : (storedKey ? 'saved' : null),
      }];
    })),
  };
}

export async function saveAiConfiguration({ provider, model, apiKey, activeProvider }) {
  validateOptions({ provider, model, apiKey });
  validateProvider(activeProvider);
  const updates = [[activeKey, activeProvider]];
  if (model !== undefined) updates.push([setting(provider, 'model'), model]);
  // An explicit removal also suppresses any environment key for this provider.
  if (apiKey !== undefined) updates.push([setting(provider, 'apiKey'), apiKey === null ? '' : encrypt(apiKey, provider)]);
  await prisma.$transaction(updates.map(([key, value]) => prisma.appSetting.upsert({
    where: { key }, create: { key, value }, update: { value },
  })));
  return getAiConfiguration();
}

export async function resolveAiConfiguration(overrides = {}) {
  const rows = await readSettings();
  const provider = overrides.provider ?? rows[activeKey] ?? 'anthropic';
  validateProvider(provider);
  const model = overrides.model ?? rows[setting(provider, 'model')] ?? defaults[provider].model;
  const storedKey = rows[setting(provider, 'apiKey')];
  const apiKey = overrides.apiKey !== undefined ? overrides.apiKey
    : storedKey === undefined ? defaults[provider].apiKey : storedKey && decrypt(storedKey, provider);
  return { provider, model, apiKey };
}
