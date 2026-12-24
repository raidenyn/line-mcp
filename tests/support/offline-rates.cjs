/* global Request, URL, Response, process */
// Preloaded with NODE_OPTIONS into a server under test: answers the exchange
// rate service itself, so that no test reaches it. Everything else is fetched.
// It has no rate for the currency in OFFLINE_RATES_WITHOUT.
const original = globalThis.fetch;

globalThis.fetch = (input, init) => {
  const url = String(input instanceof Request ? input.url : input);
  if (!url.startsWith('https://api.frankfurter.dev/')) return original(input, init);
  const { searchParams } = new URL(url);
  if (searchParams.get('from') === process.env.OFFLINE_RATES_WITHOUT) return Promise.resolve(new Response('', { status: 404 }));
  const to = searchParams.get('to');
  return Promise.resolve(Response.json({ rates: { [to]: 0.215 } }));
};
