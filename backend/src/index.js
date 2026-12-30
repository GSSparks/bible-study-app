import { createApp } from './app.js';
import { config } from './config.js';
import { ensureBuiltInPlans } from './services/readingPlanService.js';
import { ensureBuiltInLayers } from './services/calendarService.js';
import { migrateCommentaryToNotes } from '../scripts/migrate-commentary-to-notes.js';
import { refreshFrameSrcCache } from './services/frameSrcCache.js';
import { scheduleCatalogRefresh } from './services/catalogRefresh.js';
import { refreshDictionaries } from './services/dictionarySearch.js';
import { swordService } from './services/swordService.js';
import { refreshCatalog as refreshESwordCatalog } from './services/eswordLibraryService.js';

const app = createApp();
const server = app.listen(config.port, () => {
  console.log(`Bible study backend listening on port ${config.port}`);
  ensureBuiltInLayers().catch((e) => console.error('Failed to seed calendar layers:', e));
  ensureBuiltInPlans().catch((e) => console.error('Failed to seed reading plans:', e));
  migrateCommentaryToNotes().catch((e) => console.error('Commentary migration failed:', e));
  refreshFrameSrcCache().catch((e) => console.error('Failed to load frame-src origins:', e));
  void refreshDictionaries();
  const stopSword = scheduleCatalogRefresh('SWORD', swordService.refreshCatalog);
  const stopESword = scheduleCatalogRefresh('e-Sword', refreshESwordCatalog);
  server.once('close', () => {
    stopSword();
    stopESword();
  });
});
