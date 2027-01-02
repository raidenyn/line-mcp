import * as crypto from 'crypto';
import { LineHttpError, isCertificateRejection } from './errors';
import type { LineSession } from './session';
import { initStorageKey } from './signer';
import type { AuthData } from './types';

/**
 * How far a login has come. LineLogin writes it. LineSession reads it before a request, marks the PIN as shown and
 * clears the error after the login it waited for has ended.
 */
export class PendingLogin {
  /** Waits for the running login; null when none runs. */
  completion: (() => Promise<void>) | null = null;
  error: Error | null = null;
  /** Resolves with the PIN code once createPinCode is called, or null if no PIN needed. */
  pin: Promise<string | null> | null = null;
  pinAcknowledged = false;
}

// Internal: one login() call. `generation` tells whether a newer call replaced it.
interface LoginAttempt {
  generation: number;
  authSessionId: string;
  signal: AbortSignal;
}

/** The QR code login, from the code to the tokens and identity keys of the session. */
export class LineLogin {
  private completed = false;
  private resolvePin: ((v: string | null) => void) | null = null;
  // Aborts all in-flight fetch calls when a new login() cancels the previous session
  private abortController: AbortController | null = null;
  private generation = 0;

  constructor(private readonly session: LineSession, private readonly pending: PendingLogin) {}

  /** The login that the last QR login brought, with the tokens of a later renewal. */
  get completedAuth(): AuthData | null {
    return this.completed ? this.session.auth : null;
  }

  async waitForPin(): Promise<string | null> {
    return this.pending.pin;
  }

  async waitForCompletion(): Promise<void> {
    if (this.pending.completion) await this.pending.completion();
    if (this.pending.error) throw this.pending.error;
  }

  async login(certificate?: string): Promise<{ qrUrl: string }> {
    const generation = ++this.generation;
    // Cancel any in-flight HTTP requests from a previous login session
    if (this.abortController) {
      this.abortController.abort();
    }
    const abortController = new AbortController();
    this.abortController = abortController;
    // QR bootstrap must not reuse an existing account credential.
    this.session.startLogin();
    this.completed = false;
    this.pending.completion = null;
    this.pending.error = null;

    const { authSessionId } = await this.session.requestBeforeLogin<{ authSessionId: string }>(
      '/api/talk/thrift/LoginQrCode/SecondaryQrCodeLoginService/createSession',
      [{}],
    );

    const { callbackUrl, longPollingMaxCount } = await this.session.requestBeforeLogin<{
      callbackUrl: string;
      longPollingMaxCount: number;
      longPollingIntervalSec: number;
    }>(
      '/api/talk/thrift/LoginQrCode/SecondaryQrCodeLoginService/createQrCode',
      [{ authSessionId }],
    );

    if (generation !== this.generation) return { qrUrl: callbackUrl };

    // Generate a valid X25519 (Curve25519) keypair — LINE mobile app performs
    // ECDH with the public key, so it must be a valid curve point.
    const { publicKey: pubKeyObj } = crypto.generateKeyPairSync('x25519', {
      publicKeyEncoding: { type: 'spki', format: 'der' },
    });
    // SPKI DER wraps the 32-byte raw key with a 12-byte header; strip the header.
    const rawPublicKey = Buffer.from(pubKeyObj).slice(-32);
    // Chrome extension uses window.btoa (standard base64) and adds e2eeVersion=1
    const qrUrlObj = new URL(callbackUrl);
    qrUrlObj.searchParams.set('secret', rawPublicKey.toString('base64'));
    qrUrlObj.searchParams.set('e2eeVersion', '1');
    const qrUrl = qrUrlObj.toString();

    // Set up PIN signal promise before starting background task
    this.pending.pinAcknowledged = false;
    this.pending.pin = new Promise<string | null>(resolve => {
      this.resolvePin = resolve;
    });

    // Start the long-poll immediately so it's active while the user scans.
    // completeLogin() blocks on checkQrCodeVerified — must be running before scan.
    this.pending.error = null;
    const completionPromise = this.completeLogin(
      { generation, authSessionId, signal: abortController.signal },
      certificate?.trim() ? certificate : null,
      longPollingMaxCount ?? 2,
    ).catch((err: Error) => {
      if (generation !== this.generation) return;
      this.pending.error = err;
      if (this.pending.completion === loginCompletion) {
        this.pending.completion = null;
      }
      this.resolvePin?.(null);
      this.resolvePin = null;
      process.stderr.write('[LINE] Login completion failed\n');
    });
    const loginCompletion = () => completionPromise;
    this.pending.completion = loginCompletion;

    return { qrUrl };
  }

  // Runs the login to its end. A newer login() supersedes this one: after every
  // await the attempt is checked again, right before the next request or change of state.
  private async completeLogin(attempt: LoginAttempt, certificate: string | null, longPollingMaxCount: number): Promise<void> {
    await this.waitForQrScan(attempt, longPollingMaxCount);
    if (this.isSuperseded(attempt)) return;

    const certificateAccepted = await this.verifyCertificate(attempt, certificate);
    if (this.isSuperseded(attempt)) return;

    if (certificateAccepted) {
      this.resolvePin?.(null);
      this.resolvePin = null;
    } else {
      await this.confirmPin(attempt);
      if (this.isSuperseded(attempt)) return;
    }

    await this.establishSession(attempt);
  }

  private isSuperseded(attempt: LoginAttempt): boolean {
    return attempt.generation !== this.generation;
  }

  // Long-poll until QR is scanned. A 400 means the session may already be confirmed
  // (race: mobile confirmed before our poll registered) — treat as success and proceed.
  private async waitForQrScan(attempt: LoginAttempt, longPollingMaxCount: number): Promise<void> {
    const { authSessionId, signal } = attempt;
    for (let i = 0; i < longPollingMaxCount; i++) {
      try {
        process.stderr.write(`[LINE] checkQrCodeVerified attempt ${i + 1}/${longPollingMaxCount}\n`);
        await this.session.requestBeforeLogin(
          '/api/talk/thrift/LoginQrCode/SecondaryQrCodeLoginPermitNoticeService/checkQrCodeVerified',
          [{ authSessionId }],
          { longPoll: true, sessionId: authSessionId, signal },
        );
        return;
      } catch (err) {
        process.stderr.write('[LINE] checkQrCodeVerified failed\n');
        if (this.isSuperseded(attempt)) return;
        // 400/403 may mean the scan already completed before our poll arrived — proceed anyway
        if (err instanceof LineHttpError && (err.status === 400 || err.status === 403)) return;
        if (i === longPollingMaxCount - 1) throw err;
      }
    }
  }

  // verifyCertificate is always required as a state-machine transition on the server.
  // With a valid saved certificate it skips PIN; with no/invalid certificate the server
  // returns an error and we proceed to PIN flow. Returns whether the certificate was accepted.
  private async verifyCertificate(attempt: LoginAttempt, certificate: string | null): Promise<boolean> {
    try {
      await this.session.requestBeforeLogin(
        '/api/talk/thrift/LoginQrCode/SecondaryQrCodeLoginService/verifyCertificate',
        [{ authSessionId: attempt.authSessionId, certificate: certificate ?? '' }],
      );
      return true;
    } catch (err) {
      if (this.isSuperseded(attempt)) return false;
      if (!isCertificateRejection(err)) throw err; // Transient network or 5xx — don't silently swallow
      process.stderr.write('[LINE] verifyCertificate: certificate rejected, proceeding with PIN\n');
      return false;
    }
  }

  // Gets a PIN from the server, signals it to any waiting list_chats call and
  // waits until the user entered it.
  private async confirmPin(attempt: LoginAttempt): Promise<void> {
    const { pinCode } = await this.session.requestBeforeLogin<{ pinCode: string }>(
      '/api/talk/thrift/LoginQrCode/SecondaryQrCodeLoginService/createPinCode',
      [{ authSessionId: attempt.authSessionId }],
    );
    if (this.isSuperseded(attempt)) return;
    this.resolvePin?.(pinCode);
    this.resolvePin = null;

    process.stderr.write(`[LINE] Waiting for PIN entry...\n`);
    await this.waitForPinEntry(attempt);
    if (this.isSuperseded(attempt)) return;
    process.stderr.write(`[LINE] PIN confirmed\n`);
  }

  // Long-poll until user enters PIN in LINE mobile app. LINE may return 410
  // when the long-poll window expires without a response — retry in that case.
  private async waitForPinEntry(attempt: LoginAttempt): Promise<void> {
    const { authSessionId, signal } = attempt;
    for (let poll = 1; poll <= 10; poll++) {
      try {
        await this.session.requestBeforeLogin(
          '/api/talk/thrift/LoginQrCode/SecondaryQrCodeLoginPermitNoticeService/checkPinCodeVerified',
          [{ authSessionId }],
          { longPoll: true, sessionId: authSessionId, signal },
        );
        return; // confirmed
      } catch (err) {
        if (this.isSuperseded(attempt)) return;
        // 410 = long-poll window expired but session is still alive — retry
        const expired = err instanceof LineHttpError && err.status === 400 && err.apiStatus === 410;
        if (!expired) throw err;
        process.stderr.write(`[LINE] checkPinCodeVerified poll expired (attempt ${poll}), retrying...\n`);
      }
    }
  }

  // Exchanges the confirmed QR session for tokens and the account's identity keys.
  private async establishSession(attempt: LoginAttempt): Promise<void> {
    const loginData = await this.session.requestBeforeLogin<{
      certificate: string;
      tokenV3IssueResult: { accessToken: string; refreshToken: string };
      mid: string;
    }>(
      '/api/talk/thrift/LoginQrCode/SecondaryQrCodeLoginService/qrCodeLoginV2',
      [{ systemName: 'CHROMEOS', modelName: 'CHROME', autoLoginIsRequired: false, authSessionId: attempt.authSessionId }],
    );

    const { accessToken, refreshToken } = loginData.tokenV3IssueResult;

    if (this.isSuperseded(attempt)) return;

    // The identity fetch below signs with these tokens, in the queue of the account
    this.session.receiveLogin({
      accessToken,
      refreshToken,
      certificate: loginData.certificate,
      mid: loginData.mid,
      wrappedNonce: '',
      kdfParameter1: '',
      kdfParameter2: '',
    });

    const identityData = await this.session.request<{
      wrappedNonce: string;
      kdfParameter1: string;
      kdfParameter2: string;
    }>('/api/talk/thrift/Talk/TalkService/getEncryptedIdentityV3', [], { signal: attempt.signal });

    if (this.isSuperseded(attempt)) return;

    await initStorageKey({
      mid: loginData.mid,
      wrappedNonce: identityData.wrappedNonce,
      kdfParameter1: identityData.kdfParameter1,
      kdfParameter2: identityData.kdfParameter2,
    });

    if (this.isSuperseded(attempt)) return;

    this.session.completeLogin({
      accessToken,
      refreshToken,
      certificate: loginData.certificate,
      mid: loginData.mid,
      wrappedNonce: identityData.wrappedNonce,
      kdfParameter1: identityData.kdfParameter1,
      kdfParameter2: identityData.kdfParameter2,
    });
    this.completed = true;

    this.pending.completion = null;
  }
}
