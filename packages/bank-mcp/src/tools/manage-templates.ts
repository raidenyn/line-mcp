import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { RequestContext, Principal } from '@raidenyn/mcp-runtime';
import { normalizeTimezone } from '../ledger/validation';
import { NamedTemplateSchema } from '../template-store';
import type { BankToolDeps } from './deps';

export function registerManageTemplates<P extends Principal>(
  server: McpServer,
  _context: RequestContext<P>,
  deps: BankToolDeps<P>,
): void {
  server.registerTool(
    'manage_templates',
    {
      description:
        'Create, update, deactivate, delete, or list saved transaction regex templates for a LINE chat. ' +
        'Templates are persisted in data/templates/<chatMid>.json and used by the expense ledger. ' +
        'Recommended workflow: call sample_messages first to inspect raw message text, then save the templates here, ' +
        'then add the chat as a source (manage_accounts) and call ledger_status or list_transactions. ' +
        'When the bank changes its message format, add a new template with valid_from at the time of the change and leave the old one alone; ' +
        'edit a template only to repair a mistake in it. ' +
        'After any change the next refresh of the expense ledger reads every recorded message of the chat again.',
      inputSchema: {
        chatMid: z.string().describe('Chat MID from list_chats'),
        action: z.enum(['upsert', 'deactivate', 'reactivate', 'delete', 'list', 'upsert_alias', 'delete_alias', 'list_aliases', 'list_presets', 'apply_preset']).describe(
          '"upsert" — save or replace a template by name. ' +
          '"deactivate" — keep a named template but let it read no message. ' +
          '"reactivate" — let a deactivated template read messages again. ' +
          '"delete" — remove a named template. ' +
          '"list" — return all saved templates for this chat (full objects, in insertion order). ' +
          '"upsert_alias" — save or replace a currency alias (e.g. alias: "บาท", canonical: "THB"). ' +
          '"delete_alias" — remove a currency alias by its alias string. ' +
          '"list_aliases" — return all currency aliases for this chat. ' +
          '"list_presets" — list all available built-in bank presets (chatMid is ignored). ' +
          '"apply_preset" — copy all templates and aliases from a named preset into this chat\'s template file.'
        ),
        template: NamedTemplateSchema.optional().describe(
          'Required for action: upsert. Pattern rules: ' +
          'Use named capture groups — (?<original_amount>...) and (?<original_currency>...) are REQUIRED; ' +
          '(?<amount>...), (?<currency>...), (?<merchant>...), (?<date>...), (?<balance>...), (?<account>...) are optional. ' +
          '(?<amount>) captures the amount in the account currency when the message states one. ' +
          '(?<currency>) captures the account default currency (e.g. "THB"); (?<original_currency>) captures the transaction currency (e.g. "USD" for foreign spends). ' +
          'In the expense ledger, amount with currency is the base amount when that currency is the base currency; balance and account serve a cross-check. ' +
          'Pattern is compiled with the "s" flag (dotAll) — . matches newlines, enabling one pattern for bilingual messages. ' +
          'Backslashes must be doubled in JSON strings: \\\\d, \\\\s, \\\\. — but / does NOT need escaping. ' +
          'Bank messages often use non-breaking spaces (U+00A0) — use \\\\s+ instead of a literal space at word boundaries. ' +
          'amount_sign: "debit" is money out, "credit" money in, unless the captured amount has a sign. ' +
          'date_format hint: "DD/MM", "DD/MM/YYYY", or "DD/MM/YYYY HH:mm" — omit if date is already ISO-parseable. ' +
          'valid_from / valid_until: ISO 8601 with timezone offset, e.g. "2025-03-01T00:00:00+07:00". ' +
          'Messages outside this window skip this template — use when the bank changed its message format. ' +
          'timezone: IANA name for dates the message writes without an offset, when it differs from the timezone of the source. ' +
          'active is ignored here: use the actions deactivate and reactivate.'
        ),
        name: z.string().optional().describe('Template name (required for actions: deactivate, reactivate, delete)'),
        alias: z.string().optional().describe('Currency string captured by regex (required for upsert_alias and delete_alias)'),
        canonical: z.string().optional().describe('Canonical currency code to normalise to, e.g. "THB" (required for upsert_alias)'),
        preset_name: z.string().optional().describe('Preset name to apply (required for action: apply_preset). Use list_presets to see available names.'),
      },
    },
    async ({ chatMid, action, template, name, alias, canonical, preset_name }) => {
      /** Names those of the just saved templates that stay deactivated, because a save does not reactivate. */
      const inactiveNote = (names: readonly string[]): string => {
        const inactive = deps.templates.list(chatMid).filter((t) => t.active === false && names.includes(t.name));
        return inactive.length === 0
          ? ''
          : ` Still deactivated: ${inactive.map((t) => `'${t.name}'`).join(', ')}. Use action: reactivate to use it again.`;
      };

      if (action === 'upsert') {
        if (!template) {
          return { content: [{ type: 'text' as const, text: 'template is required for action: upsert' }], isError: true };
        }
        try {
          await deps.regex.validate(template.pattern, 's', `template "${template.name}"`);
          const saved = template.timezone === undefined
            ? template
            : { ...template, timezone: normalizeTimezone(template.timezone, 'template.timezone') };
          deps.templates.upsert(chatMid, saved);
          return { content: [{ type: 'text' as const, text: `Template '${template.name}' saved for chat ${chatMid}.${inactiveNote([template.name])}` }] };
        } catch (err) {
          return { content: [{ type: 'text' as const, text: `Failed to save template: ${(err as Error).message}` }], isError: true };
        }
      }

      if (action === 'deactivate' || action === 'reactivate') {
        if (!name) {
          return { content: [{ type: 'text' as const, text: `name is required for action: ${action}` }], isError: true };
        }
        try {
          if (!deps.templates.setActive(chatMid, name, action === 'reactivate')) {
            return { content: [{ type: 'text' as const, text: `No template named '${name}' found for this chat.` }], isError: true };
          }
          return { content: [{ type: 'text' as const, text: `Template '${name}' ${action}d for chat ${chatMid}.` }] };
        } catch (err) {
          return { content: [{ type: 'text' as const, text: `Failed to ${action} template: ${(err as Error).message}` }], isError: true };
        }
      }

      if (action === 'delete') {
        if (!name) {
          return { content: [{ type: 'text' as const, text: 'name is required for action: delete' }], isError: true };
        }
        try {
          const deleted = deps.templates.delete(chatMid, name);
          if (!deleted) {
            return { content: [{ type: 'text' as const, text: `No template named '${name}' found for this chat.` }], isError: true };
          }
          return { content: [{ type: 'text' as const, text: `Template '${name}' deleted from chat ${chatMid}.` }] };
        } catch (err) {
          return { content: [{ type: 'text' as const, text: `Failed to delete template: ${(err as Error).message}` }], isError: true };
        }
      }

      if (action === 'upsert_alias') {
        if (!alias || !canonical) {
          return { content: [{ type: 'text' as const, text: 'alias and canonical are required for action: upsert_alias' }], isError: true };
        }
        try {
          deps.templates.upsertAlias(chatMid, alias, canonical);
          return { content: [{ type: 'text' as const, text: `Alias '${alias}' → '${canonical}' saved for chat ${chatMid}.` }] };
        } catch (err) {
          return { content: [{ type: 'text' as const, text: `Failed to save alias: ${(err as Error).message}` }], isError: true };
        }
      }

      if (action === 'delete_alias') {
        if (!alias) {
          return { content: [{ type: 'text' as const, text: 'alias is required for action: delete_alias' }], isError: true };
        }
        try {
          const deleted = deps.templates.deleteAlias(chatMid, alias);
          if (!deleted) {
            return { content: [{ type: 'text' as const, text: `No alias '${alias}' found for this chat.` }], isError: true };
          }
          return { content: [{ type: 'text' as const, text: `Alias '${alias}' deleted from chat ${chatMid}.` }] };
        } catch (err) {
          return { content: [{ type: 'text' as const, text: `Failed to delete alias: ${(err as Error).message}` }], isError: true };
        }
      }

      if (action === 'list_aliases') {
        try {
          const aliases = deps.templates.listAliases(chatMid);
          const text = Object.keys(aliases).length === 0
            ? `No currency aliases saved for chat ${chatMid}.`
            : JSON.stringify(aliases, null, 2);
          return { content: [{ type: 'text' as const, text }] };
        } catch (err) {
          return { content: [{ type: 'text' as const, text: `Failed to list aliases: ${(err as Error).message}` }], isError: true };
        }
      }

      if (action === 'list_presets') {
        try {
          const presets = deps.presets.loadAll();
          const list = Object.entries(presets).map(([presetName, p]) => ({
            name: presetName,
            description: p.description,
            template_count: p.templates.length,
            currency_alias_count: Object.keys(p.currency_aliases).length,
          }));
          return { content: [{ type: 'text' as const, text: JSON.stringify(list, null, 2) }] };
        } catch (err) {
          return { content: [{ type: 'text' as const, text: `Failed to list presets: ${(err as Error).message}` }], isError: true };
        }
      }

      if (action === 'apply_preset') {
        if (!preset_name) {
          return { content: [{ type: 'text' as const, text: 'preset_name is required for action: apply_preset' }], isError: true };
        }
        try {
          const preset = deps.presets.get(preset_name);
          if (!preset) {
            const available = Object.keys(deps.presets.loadAll()).join(', ') || 'none';
            return { content: [{ type: 'text' as const, text: `Preset '${preset_name}' not found. Available presets: ${available}` }], isError: true };
          }
          for (const tmpl of preset.templates) {
            await deps.regex.validate(
              tmpl.pattern,
              's',
              `preset "${preset_name}" template "${tmpl.name}"`,
            );
          }
          for (const tmpl of preset.templates) {
            deps.templates.upsert(chatMid, tmpl);
          }
          for (const [aliasKey, canonicalValue] of Object.entries(preset.currency_aliases)) {
            deps.templates.upsertAlias(chatMid, aliasKey, canonicalValue);
          }
          const aliasCount = Object.keys(preset.currency_aliases).length;
          return {
            content: [{
              type: 'text' as const,
              text: `Applied preset '${preset_name}': ${preset.templates.length} templates and ${aliasCount} aliases added/updated for chat ${chatMid}.${inactiveNote(preset.templates.map((t) => t.name))}`,
            }],
          };
        } catch (err) {
          return { content: [{ type: 'text' as const, text: `Failed to apply preset: ${(err as Error).message}` }], isError: true };
        }
      }

      // action === 'list'
      try {
        const templates = deps.templates.list(chatMid);
        const text = templates.length === 0
          ? `No templates saved for chat ${chatMid}.`
          : JSON.stringify(templates, null, 2);
        return { content: [{ type: 'text' as const, text }] };
      } catch (err) {
        return { content: [{ type: 'text' as const, text: `Failed to list templates: ${(err as Error).message}` }], isError: true };
      }
    },
  );
}
