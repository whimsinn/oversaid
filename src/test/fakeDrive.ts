// An in-memory stand-in for the six Drive REST calls the app makes.
// Unknown URLs throw, so nothing can reach the network.
import { createHash } from 'node:crypto';

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

export interface FakeFile { id: string; createdTime: string; content: string; rev: number }

export class FakeDrive {
  /** token -> files in that account's appDataFolder */
  accounts = new Map<string, Map<string, FakeFile>>();
  tokens = new Map<string, string>();
  log: { method: string; url: string }[] = [];
  etags = true;
  /** Whether replies about a file, rather than its body, carry an ETag. */
  metadataEtags = true;
  checksums = true;
  /** While set, replies about a file describe this earlier version of it. Its body is always current. */
  stale: Pick<FakeFile, 'content' | 'rev'> | null = null;
  offline = false;
  expired = new Set<string>();
  /** Await this before answering a request whose label matches. */
  gates: { match: (m: string, url: string) => boolean; wait: Promise<void> }[] = [];
  fail: ((method: string, url: string) => Response | Error | null) | null = null;
  private n = 0;
  private clock = Date.parse('2026-01-01T00:00:00Z');

  grant(token: string, account: string) {
    this.tokens.set(token, account);
    if (!this.accounts.has(account)) this.accounts.set(account, new Map());
  }

  seed(account: string, library: unknown) {
    if (!this.accounts.has(account)) this.accounts.set(account, new Map());
    const id = 'seed_' + ++this.n;
    this.accounts.get(account)!.set(id, {
      id, createdTime: new Date(this.clock++).toISOString(), content: JSON.stringify(library), rev: 1,
    });
    return id;
  }

  read(account: string): any {
    const files = [...(this.accounts.get(account)?.values() ?? [])]
      .sort((a, b) => a.createdTime.localeCompare(b.createdTime) || (a.id < b.id ? -1 : 1));
    return files[0] ? JSON.parse(files[0].content) : null;
  }

  /** alias name -> post texts, for the file the app would open. */
  summary(account: string): Record<string, string[]> | null {
    const lib = this.read(account);
    if (!lib) return null;
    const out: Record<string, string[]> = {};
    for (const a of lib.aliases) {
      let key = a.name;
      while (key in out) key += ' (again)';
      out[key] = a.writings.map((w: any) => w.text + (w.excluded ? ' [left out]' : ''));
    }
    return out;
  }

  fetch = async (input: any, init: any = {}): Promise<Response> => {
    const url = String(input);
    const method = init.method ?? 'GET';
    const token = new Headers(init.headers).get('Authorization')?.replace('Bearer ', '') ?? '';
    const account = this.tokens.get(token) ?? '';
    this.log.push({ method, url });
    for (const gate of this.gates) if (gate.match(method, url)) await gate.wait;
    if (this.offline) throw new TypeError('Failed to fetch');
    const failure = this.fail?.(method, url);
    if (failure instanceof Error) throw failure;
    if (failure) return failure;
    if (!account || this.expired.has(token)) return new Response('{}', { status: 401 });
    const files = this.accounts.get(account)!;

    if (method === 'GET' && url.startsWith('https://www.googleapis.com/drive/v3/files/generateIds')) {
      return Response.json({ ids: ['file_' + ++this.n] });
    }
    if (method === 'GET' && url.startsWith('https://www.googleapis.com/drive/v3/files?')) {
      return Response.json({ files: [...files.values()].map(({ id, createdTime, content }) => ({
        id, createdTime,
        ...(this.checksums && url.includes('sha256Checksum') ? { sha256Checksum: sha256((this.stale ?? { content }).content) } : {}),
      })) });
    }
    const media = /^https:\/\/www\.googleapis\.com\/drive\/v3\/files\/([^?]+)\?alt=media$/.exec(url);
    if (method === 'GET' && media) {
      const file = files.get(decodeURIComponent(media[1]!));
      if (!file) return new Response('{}', { status: 404 });
      return new Response(file.content, { headers: { 'Content-Type': 'application/json', ...(this.etags ? { ETag: `"${file.rev}"` } : {}) } });
    }
    const check = /^https:\/\/www\.googleapis\.com\/drive\/v3\/files\/([^?]+)\?fields=sha256Checksum$/.exec(url);
    if (method === 'GET' && check) {
      const file = files.get(decodeURIComponent(check[1]!));
      if (!file) return new Response('{}', { status: 404 });
      const { content, rev } = this.stale ?? file;
      return Response.json(this.checksums ? { sha256Checksum: sha256(content) } : {},
        { headers: this.etags && this.metadataEtags ? { ETag: `"${rev}"` } : {} });
    }
    const patch = /^https:\/\/www\.googleapis\.com\/upload\/drive\/v3\/files\/([^?]+)\?uploadType=media/.exec(url);
    if (method === 'PATCH' && patch) {
      const file = files.get(decodeURIComponent(patch[1]!));
      if (!file) return new Response('{}', { status: 404 });
      const want = new Headers(init.headers).get('If-Match');
      if (want && want !== `"${file.rev}"`) return new Response('{}', { status: 412 });
      file.content = String(init.body);
      file.rev++;
      return Response.json({ id: file.id });
    }
    if (method === 'POST' && url.startsWith('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart')) {
      const boundary = /boundary=(.+)$/.exec(new Headers(init.headers).get('Content-Type')!)![1]!;
      const parts = String(init.body).split('--' + boundary).slice(1, 3).map(p => p.slice(p.indexOf('\r\n\r\n') + 4).replace(/\r\n$/, ''));
      const meta = JSON.parse(parts[0]!);
      if (files.has(meta.id)) return new Response('{}', { status: 409 });
      files.set(meta.id, { id: meta.id, createdTime: new Date(this.clock++).toISOString(), content: parts[1]!, rev: 1 });
      return Response.json({ id: meta.id });
    }
    throw new Error('FakeDrive got an unexpected request: ' + method + ' ' + url);
  };
}
