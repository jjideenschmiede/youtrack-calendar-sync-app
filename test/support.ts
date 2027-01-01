import {readFileSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const COMPILED = resolve(dirname(fileURLToPath(import.meta.url)), '../.build/backend');

interface Modules {
  common: typeof import('../src/backend/common.ts');
  engine: typeof import('../src/backend/engine.ts');
  events: typeof import('../src/backend/events.ts');
  planning: typeof import('../src/backend/planning.ts');
  removal: {rule: unknown};
  summary: {rule: unknown};
  sync: {rule: unknown};
}

export type Stubs = Record<string, unknown>;

export interface FakeUser {
  login: string;
  timeZoneId: string;
  extensionProperties: Record<string, string | null>;
}

export interface FakeProject {
  key: string;
  fields: {name: string; typeName: string}[] | null;
  isArchived?: boolean;
  extensionProperties: Record<string, string | boolean | null>;
}

export interface FakeIssue {
  id: string;
  summary: string;
  description?: string;
  url: string;
  resolved: number | null;
  isReported: boolean;
  isVisibleTo: () => boolean;
  isChanged?: (name: string) => boolean;
  fields: Record<string, unknown>;
  extensionProperties: Record<string, string | null>;
  project: FakeProject;
}

export interface RecordedRequest {
  method: string;
  url: string;
  query: unknown;
  payload?: string;
  headers: Record<string, string>;
}

export interface FakeResponse {
  code: number;
  body?: unknown;
}

export interface Exchange {
  requests: RecordedRequest[];
  responses: FakeResponse[];
}

export function load<K extends keyof Modules>(name: K, stubs: Stubs = {}): Modules[K] {
  const cache: Record<string, unknown> = {};
  const requireModule = (id: string): unknown => {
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
      const code = readFileSync(resolve(COMPILED, file + '.js'), 'utf8');
      new Function('require', 'exports', 'module', 'console', code)(requireModule, module.exports, module, stubs.console || console);
      cache[file] = module.exports;
    }
    return cache[file];
  };
  return requireModule('./' + name) as Modules[K];
}

export function entity<T>(fake: object): T {
  return fake as unknown as T;
}

export function parsed(value: string | null | undefined) {
  return JSON.parse(String(value));
}

export function connectionClass(exchange: Exchange) {
  return class Connection {
    url: string;
    headers: Record<string, string> = {};

    constructor(url: string) {
      this.url = url;
    }

    addHeader(name: string, value: string) {
      this.headers[name] = value;
      return this;
    }

    bearerAuth(token: string) {
      this.headers.Authorization = 'Bearer ' + token;
      return this;
    }

    basicAuth(login: string, password: string) {
      this.headers.Authorization = 'Basic ' + login + ':' + password;
      return this;
    }

    send(method: string, path: string, query: unknown, payload?: string) {
      exchange.requests.push({method, url: this.url + path, query, payload, headers: this.headers});
      const response = exchange.responses.shift() || {code: 200, body: {}};
      return {
        code: response.code,
        isSuccess: response.code >= 200 && response.code < 400,
        response: JSON.stringify(response.body || {})
      };
    }

    getSync(path: string, query: unknown) {
      return this.send('GET', path, query);
    }

    deleteSync(path: string, query: unknown) {
      return this.send('DELETE', path, query);
    }

    postSync(path: string, query: unknown, payload: string) {
      return this.send('POST', path, query, payload);
    }

    putSync(path: string, query: unknown, payload: string) {
      return this.send('PUT', path, query, payload);
    }
  };
}
