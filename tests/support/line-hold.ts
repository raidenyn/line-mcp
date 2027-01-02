import * as http from 'http';
import type { AddressInfo } from 'net';

export interface LineHold {
  readonly origin: string;
  /** The requests that LINE got, as "<last part of the path> <access token>". */
  readonly sent: string[];
  /** Resolves when LINE has answered the held request, whose answer has not been passed on. */
  readonly holding: Promise<void>;
  close(): Promise<void>;
}

/** Forwards to the mock, but keeps back the first answer to `heldPath` until an answer to `releasePath` was passed on. */
export async function startLineHold(origin: string, heldPath: string, releasePath: string): Promise<LineHold> {
  const sent: string[] = [];
  let holds!: () => void;
  let release!: () => void;
  const holding = new Promise<void>(resolve => { holds = resolve; });
  const released = new Promise<void>(resolve => { release = resolve; });
  const server = http.createServer(async (req, res) => {
    const path = req.url ?? '';
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    sent.push(`${path.split('/').pop()} ${String(req.headers['x-line-access'] ?? '')}`);
    const upstream = http.request(`${origin}${path}`, { method: req.method, headers: req.headers }, async answer => {
      if (path.endsWith(heldPath)) {
        holds();
        await released;
      }
      res.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(res);
      if (path.endsWith(releasePath)) res.on('finish', release);
    });
    upstream.on('error', () => res.destroy());
    upstream.end(Buffer.concat(chunks));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    sent,
    holding,
    close: () => new Promise(resolve => { release(); server.close(() => resolve()); server.closeAllConnections(); }),
  };
}
