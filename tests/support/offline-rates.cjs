/* global Request, URL, Response */
// Preloaded with NODE_OPTIONS into a server under test: answers the exchange
// rate service itself, so that no test reaches it. Everything else is fetched.
const original = globalThis.fetch;

globalThis.fetch = (input, init) => {
  const url = String(input instanceof Request ? input.url : input);
  if (!url.startsWith('https://api.frankfurter.dev/')) return original(input, init);
  const to = new URL(url).searchParams.get('to');
  return Promise.resolve(Response.json({ rates: { [to]: 0.215 } }));
};
