export interface AuthData {
  accessToken: string;
  refreshToken: string;
  certificate: string;
  mid: string;
  wrappedNonce: string;
  kdfParameter1: string;
  kdfParameter2: string;
}

export interface Chat {
  mid: string;
  name: string;
  type: 'group' | 'user';
  memberCount?: number;
  pictureUrl?: string;
}

export interface Message {
  id: string;
  from: string;
  senderName?: string;
  to: string;
  toType: number;
  createdTime: string;
  contentType: number;
  text?: string;
  hasContent: boolean;
  contentMetadata?: Record<string, string>;
  previewUrl?: string;
  downloadUrl?: string;
}

export interface RawMessage {
  id: string;
  from: string;
  to: string;
  toType: number;
  createdTime: string;
  deliveredTime?: string;
  contentType: number;
  text?: string;
  hasContent: boolean;
  contentMetadata?: Record<string, string>;
}

export type LineReadErrorKind = 'session_expired' | 'unavailable';
export interface LineReadError {
  kind: LineReadErrorKind;
  message: string;
  cause?: unknown;
}
/**
 * What a check of a session found. `renewal_due`: LINE wants the access token
 * renewed first, so the check, which never renews it, cannot tell more.
 */
export type LineSessionState = 'alive' | 'session_expired' | 'renewal_due' | 'unavailable';
export type RangeCoverage = 'complete' | 'history_end' | 'truncated';
export interface MessageRange {
  messages: Message[];
  coverage: RangeCoverage;
  oldestReachedMs: number | null;
}
export type LineReadResult =
  | { ok: true; value: MessageRange }
  | { ok: false; error: LineReadError };
export interface MessageRangeOptions {
  signal?: AbortSignal;
}
