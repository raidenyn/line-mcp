import { IMAGE_LIMIT_MS } from './limits';
import { startTurn } from './turn';

/** Downloads an image without a login. It waits in no queue. */
export function getImageBuffer(
  fetchFn: typeof globalThis.fetch,
  url: string,
): Promise<{ buffer: Buffer; mimeType: string }> {
  return startTurn(async ({ signal }) => {
    const response = await fetchFn(url, { signal });
    if (!response.ok) throw new Error(`Image fetch failed: ${response.status} ${url}`);
    const buffer = Buffer.from(await response.arrayBuffer());
    const mimeType = response.headers.get('content-type')?.split(';')[0]?.trim() ?? 'image/jpeg';
    return { buffer, mimeType };
  }, { limitMs: IMAGE_LIMIT_MS }).answer;
}
