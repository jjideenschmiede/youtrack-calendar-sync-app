import {readFileSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const SOURCE = resolve(dirname(fileURLToPath(import.meta.url)), '../src');

export function load(name, stubs = {}) {
  const cache = {};
  const requireModule = (id) => {
    if (id in stubs) {
      return stubs[id];
    }
    if (!id.startsWith('./')) {
      throw new Error('Missing stub for ' + id);
    }
    const file = id.slice(2);
    if (!(file in cache)) {
      const module = {exports: {}};
      cache[file] = module.exports;
      const code = readFileSync(resolve(SOURCE, file + '.js'), 'utf8');
      new Function('require', 'exports', 'module', 'console', code)(requireModule, module.exports, module, stubs.console || console);
      cache[file] = module.exports;
    }
    return cache[file];
  };
  return requireModule('./' + name);
}
