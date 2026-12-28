import { expect, it } from 'vitest';
import { prisma } from '../src/db/prisma.js';
import { getCustomThemes, getTheme, saveCustomTheme, setTheme } from '../src/services/brandingService.js';

it('accepts Vesper Dusk and protects a previously installed theme with the same ID', async () => {
  expect(await getTheme()).toBeNull();
  await setTheme('vesper-dusk');
  expect(await getTheme()).toBe('vesper-dusk');

  const legacy = { id: 'vesper-dusk', name: 'Custom', colors: { ink: '1 2 3' } };
  await prisma.appSetting.create({ data: { key: 'custom_themes', value: JSON.stringify([legacy]) } });
  await expect(saveCustomTheme({ ...legacy, name: 'Replacement' })).rejects.toThrow(/reserved/);
  expect(await getCustomThemes()).toEqual([legacy]);
  await setTheme('vesper');
  expect(await getTheme()).toBe('vesper');
});
