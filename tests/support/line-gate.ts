import * as net from 'net';

export interface LineGate { readonly origin: string; down(): void; up(): void; close(): Promise<void> }

/** Forwards to the mock until `down()`, then resets every connection until `up()`. */
export async function startLineGate(origin: string): Promise<LineGate> {
  const target = new URL(origin);
  const open = new Set<net.Socket>();
  let online = true;
  const gate = net.createServer((client) => {
    if (!online) {
      client.resetAndDestroy();
      return;
    }
    const upstream = net.connect(Number(target.port), target.hostname);
    for (const socket of [client, upstream]) {
      open.add(socket);
      socket.on('error', () => {});
      socket.on('close', () => { open.delete(socket); client.destroy(); upstream.destroy(); });
    }
    client.pipe(upstream).pipe(client);
  });
  await new Promise<void>((resolve) => gate.listen(0, '127.0.0.1', resolve));
  const cut = (): void => { for (const socket of open) socket.destroy(); };
  return {
    origin: `http://127.0.0.1:${(gate.address() as net.AddressInfo).port}`,
    down: () => { online = false; cut(); },
    up: () => { online = true; },
    close: () => new Promise((resolve) => { gate.close(() => resolve()); cut(); }),
  };
}
