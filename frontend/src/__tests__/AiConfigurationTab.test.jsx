import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import AiConfigurationTab from '../components/AiConfigurationTab.jsx';
import { api } from '../api/client.js';

vi.mock('../api/client.js', () => ({
  api: { getAiConfiguration: vi.fn(), listAiModels: vi.fn(), saveAiConfiguration: vi.fn() },
}));

it('uses one provider selector and loads models from an unsaved key', async () => {
  const configuration = {
    activeProvider: 'anthropic',
    providers: {
      anthropic: { model: 'claude-saved', keySource: null },
      openai: { model: '', keySource: null },
    },
  };
  api.getAiConfiguration.mockResolvedValue(configuration);
  api.listAiModels.mockResolvedValue({ models: [{ id: 'gpt-available', label: 'Available GPT' }] });
  api.saveAiConfiguration.mockResolvedValue({
    ...configuration,
    activeProvider: 'openai',
    providers: {
      ...configuration.providers,
      openai: { model: 'gpt-available', keySource: 'saved' },
    },
  });
  const user = userEvent.setup();
  render(<AiConfigurationTab />);
  const provider = await screen.findByRole('combobox', { name: 'Active Provider' });
  const model = screen.getByRole('combobox', { name: 'Model ID' });
  expect(screen.getAllByRole('combobox')).toHaveLength(2);
  expect(model.value).toBe('claude-saved');
  await user.selectOptions(provider, 'openai');
  expect(model.value).toBe('gpt-6.2-sol');
  await user.type(screen.getByLabelText('API key'), 'fixture-model-key');
  await user.tab();
  await screen.findByRole('option', { name: 'Available GPT' });
  expect(model.value).toBe('gpt-available');
  await user.click(screen.getByRole('button', { name: 'Save Configuration' }));
  expect(api.saveAiConfiguration).toHaveBeenCalledWith({
    provider: 'openai', activeProvider: 'openai', model: 'gpt-available', apiKey: 'fixture-model-key',
  });
  await screen.findByText('AI configuration saved.');
  await user.selectOptions(provider, 'anthropic');
  expect(model.value).toBe('claude-saved');
  expect(screen.getByLabelText('API key').value).toBe('');
});
