import { parentPort } from 'node:worker_threads';
import { searchIndex } from '../services/dictionaryIndex.js';

parentPort.on('message', ({ id, file, q, offset }) => {
  try {
    const info = {};
    const rows = searchIndex(file, q, offset, info);
    parentPort.postMessage({ id, result: { rows, ...info } });
  } catch (error) {
    // Transient failures should fall back to keys without discarding a usable index.
    const rebuild = ['SQLITE_CORRUPT', 'SQLITE_NOTADB', 'SQLITE_CANTOPEN'].includes(error.code);
    parentPort.postMessage({ id, result: { rebuild } });
  }
});
