import { buildIndex } from '../services/dictionaryIndex.js';
import { builtinRows, isBuiltinModuleCode } from '../services/builtinLexiconService.js';
import { isMdModuleCode, mdDictionaryRows, mdDirName } from '../services/mdModuleService.js';
import { marked } from 'marked';

const [code, file, home, prefix] = process.argv.slice(2);

async function* rows() {
  if (isBuiltinModuleCode(code)) {
    yield* builtinRows(code);
  } else if (isMdModuleCode(code)) {
    for await (const { key, content } of mdDictionaryRows(mdDirName(code))) {
      yield { key, raw: marked.parse(content) };
    }
  } else {
    // One native binding in a separate process. A bad module cannot crash Express.
    const { default: Sword } = await import('node-sword-interface');
    const sword = new Sword(home);
    sword.enableMarkup();
    for (const key of sword.getDictModuleKeys(code)) {
      let raw;
      try { raw = sword.getRawModuleEntry(code, key); } catch { /* retain unreadable keys */ }
      yield { key, raw: raw || '' };
    }
  }
}

await buildIndex(file, rows(), prefix);
