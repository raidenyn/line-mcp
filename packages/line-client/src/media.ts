export async function getImageBuffer(
  fetchFn: typeof globalThis.fetch,
  url: string,
): Promise<{ buffer: Buffer; mimeType: string }> {
  const response = await fetchFn(url);
  if (!response.ok) throw new Error(`Image fetch failed: ${response.status} ${url}`);
  const buffer = Buffer.from(await response.arrayBuffer());
  const mimeType = response.headers.get('content-type')?.split(';')[0]?.trim() ?? 'image/jpeg';
  return { buffer, mimeType };
}
