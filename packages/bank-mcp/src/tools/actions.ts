import { z } from 'zod';
import { invalidArgument } from '../ledger/errors';

type FieldType = 'string' | 'integer' | 'boolean' | ['string', 'null'];

/** An argument that `tools/list` shows with its type and that only the handler checks. */
export function field(description: string, type: FieldType): z.ZodOptional<z.ZodUnknown> {
  return z.unknown().optional().meta({ type, description });
}

/** The `action` argument of a tool with actions. */
export function parseAction<A extends string>(value: unknown, actions: readonly A[]): A {
  if (value === undefined) throw invalidArgument('action', 'action is required');
  if (typeof value !== 'string' || !(actions as readonly string[]).includes(value)) {
    throw invalidArgument('action', `action must be one of ${actions.join(', ')}`);
  }
  return value as A;
}

/** Refuses an argument of `names` that is given and that the chosen action does not use. */
export function refuseUnusedFields(
  input: Record<string, unknown>, action: string, names: readonly string[], allowed: readonly string[],
): void {
  for (const name of names) {
    if (input[name] !== undefined && !allowed.includes(name)) {
      throw invalidArgument(name, `${name} is not used by action ${action}`);
    }
  }
}
