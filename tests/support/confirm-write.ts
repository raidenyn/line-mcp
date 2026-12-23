/** Makes a template write the way an agent does: ask for the effect, then confirm it. */
export async function confirmWrite<R extends { structuredContent?: unknown; isError?: boolean }>(
  call: (args: Record<string, unknown>) => Promise<R>,
  args: Record<string, unknown>,
): Promise<R> {
  const first = await call(args);
  if (first.isError) return first;
  const { confirm_token } = first.structuredContent as { confirm_token: string };
  return call({ ...args, confirm_token });
}
