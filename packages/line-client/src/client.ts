import { LineContacts } from './contacts';
import { LineHistory } from './history';
import { LineLogin, PendingLogin } from './login';
import { getImageBuffer } from './media';
import { LineSession, type LineAccountLink } from './session';
import { DEFAULT_LINE_API_BASE_URL, LineTransport } from './transport';
import type { AuthData, Chat, LineReadResult, Message, MessageRangeOptions } from './types';

/** One client of LINE. It builds the parts and passes each call on. */
export class LineClient {
  private readonly session: LineSession;
  private readonly qrLogin: LineLogin;
  private readonly contacts: LineContacts;
  private readonly history: LineHistory;

  constructor(
    auth?: AuthData | null,
    private readonly fetchFn: typeof globalThis.fetch = globalThis.fetch,
    onTokenRefreshed?: (snapshot: Readonly<AuthData>) => void | Promise<void>,
    lineApiBaseUrl = DEFAULT_LINE_API_BASE_URL,
    link?: LineAccountLink,
  ) {
    const pending = new PendingLogin();
    this.session = new LineSession(auth, new LineTransport(fetchFn, lineApiBaseUrl), pending, onTokenRefreshed, link);
    this.qrLogin = new LineLogin(this.session, pending);
    this.contacts = new LineContacts(this.session);
    this.history = new LineHistory(this.session, this.contacts);
  }

  isAuthenticated(): boolean {
    return this.session.isAuthenticated();
  }

  getCompletedAuth(): AuthData | null {
    return this.qrLogin.completedAuth;
  }

  getProfileDisplayName(): Promise<string> {
    return this.contacts.getProfileDisplayName();
  }

  waitForPin(): Promise<string | null> {
    return this.qrLogin.waitForPin();
  }

  waitForCompletion(): Promise<void> {
    return this.qrLogin.waitForCompletion();
  }

  login(certificate?: string): Promise<{ qrUrl: string }> {
    return this.qrLogin.login(certificate);
  }

  listChats(): Promise<Chat[]> {
    return this.contacts.listChats();
  }

  getMessages(chatMid: string, count = 50, resolveNames = true): Promise<Message[]> {
    return this.history.getMessages(chatMid, count, resolveNames);
  }

  getMessagesInRange(chatMid: string, sinceMs: number, resolveNames = true, pageSize = 200): Promise<Message[]> {
    return this.history.getMessagesInRange(chatMid, sinceMs, resolveNames, pageSize);
  }

  /**
   * Fetches every message created within [sinceMs, untilMs] (inclusive) and
   * reports how far back the walk reached. LINE, authentication, network and
   * abort failures resolve to `{ ok: false, error }`; invalid bounds reject
   * with a RangeError before any request.
   */
  getMessagesBetween(
    chatMid: string,
    sinceMs: number,
    untilMs: number,
    options: MessageRangeOptions = {},
  ): Promise<LineReadResult> {
    return this.history.getMessagesBetween(chatMid, sinceMs, untilMs, options);
  }

  getImageBuffer(url: string): Promise<{ buffer: Buffer; mimeType: string }> {
    return getImageBuffer(this.fetchFn, url);
  }
}
