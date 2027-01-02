import type { LineSession } from './session';
import type { Operation } from './transport';
import type { Chat } from './types';

/** The chats and contacts of the account, its own name, and the names of senders. */
export class LineContacts {
  private readonly names = new Map<string, string>();

  constructor(private readonly session: LineSession) {}

  async getProfileDisplayName(): Promise<string> {
    if (!this.session.auth) throw new Error('Not authenticated');
    const profile = await this.session.request<{ mid: string; displayName: string }>(
      '/api/talk/thrift/Talk/TalkService/getProfile',
      [2],
    );
    if (profile.mid !== this.session.auth.mid) throw new Error('LINE profile MID mismatch');
    const displayName = profile.displayName?.trim();
    if (!displayName) throw new Error('LINE profile missing display name');
    return displayName;
  }

  async listChats(): Promise<Chat[]> {
    const operation = await this.session.ensureAuthenticated();

    const [chatMidsData, contactIds] = await Promise.all([
      this.session.request<{ memberChatMids: string[]; invitedChatMids: string[] }>(
        '/api/talk/thrift/Talk/TalkService/getAllChatMids',
        [{ withMemberChats: true, withInvitedChats: true }, 2],
        { operation },
      ),
      this.session.request<string[]>('/api/talk/thrift/Talk/TalkService/getAllContactIds', [2], { operation }),
    ]);

    const groupMids = chatMidsData.memberChatMids ?? [];

    const [groupChatsData, contactsData] = await Promise.all([
      groupMids.length > 0
        ? this.session.request<{ chats: Array<{ chatMid: string; chatName: string; memberCount: number; picturePath?: string }> }>(
            '/api/talk/thrift/Talk/TalkService/getChats',
            [{ chatMids: groupMids }, 2],
            { operation },
          )
        : Promise.resolve({ chats: [] }),
      contactIds.length > 0
        ? this.fetchContactsV2(contactIds, operation)
        : Promise.resolve([] as Array<{ mid: string; displayName: string; pictureStatus?: string }>),
    ]);

    const groups: Chat[] = (groupChatsData.chats ?? []).map((c) => ({
      mid: c.chatMid,
      name: c.chatName,
      type: 'group' as const,
      memberCount: c.memberCount,
      pictureUrl: c.picturePath ? `https://profile.line-scdn.net${c.picturePath}/preview` : undefined,
    }));

    const contacts: Chat[] = contactsData.map((c) => ({
      mid: c.mid,
      name: c.displayName,
      type: 'user' as const,
      pictureUrl: c.pictureStatus ? `https://profile.line-scdn.net/${c.pictureStatus}/preview` : undefined,
    }));

    for (const c of contactsData) {
      this.names.set(c.mid, c.displayName);
    }

    return [...groups, ...contacts];
  }

  private async fetchContactsV2(
    mids: string[],
    operation: Operation,
  ): Promise<Array<{ mid: string; displayName: string; pictureStatus?: string }>> {
    const batches: string[][] = [];
    for (let i = 0; i < mids.length; i += 50) {
      batches.push(mids.slice(i, i + 50));
    }
    const batchResults = await Promise.all(
      batches.map(async (batch) => {
        const data = await this.session.request<{
          contacts: Record<string, { contact: { mid: string; displayName: string; pictureStatus?: string } }>;
        }>('/api/talk/thrift/Talk/TalkService/getContactsV2', [{ targetUserMids: batch }], { operation });
        return Object.values(data.contacts ?? {})
          .filter((entry) => entry?.contact != null)
          .map((entry) => ({
            mid: entry.contact.mid,
            displayName: entry.contact.displayName,
            pictureStatus: entry.contact.pictureStatus,
          }));
      }),
    );
    return batchResults.flat();
  }

  async resolveContactNames(mids: string[], operation: Operation): Promise<void> {
    const unknownMids = [...new Set(mids)].filter(mid => !this.names.has(mid));
    if (unknownMids.length > 0) {
      const resolved = await this.fetchContactsV2(unknownMids, operation);
      for (const c of resolved) this.names.set(c.mid, c.displayName);
    }
  }

  /** The name of a contact that an earlier call has read. */
  nameOf(mid: string): string | undefined {
    return this.names.get(mid);
  }
}
