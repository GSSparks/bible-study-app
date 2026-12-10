import NodeSwordInterface from 'node-sword-interface';
import { writeFileSync } from 'node:fs';
import { readCatalogJson } from '../services/catalogRefresh.js';
import { refreshRepositorySources } from '../services/swordCatalog.js';

const [home, resultFile, previousRefreshFile] = process.argv.slice(2);
const sword = new NodeSwordInterface(home);
const previous = await readCatalogJson(previousRefreshFile);
const result = await refreshRepositorySources(sword, previous);
writeFileSync(resultFile, JSON.stringify(result));
process.exit(0);
