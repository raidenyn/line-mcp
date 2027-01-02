import { describe, it, expect } from 'vitest';

import { LineClient } from './client';
import { baseAuth } from '../../../tests/support/line-client-fixtures';

describe('LineClient — initial state', () => {
  it('isAuthenticated() returns false with no auth', () => {
    const client = new LineClient();
    expect(client.isAuthenticated()).toBe(false);
  });

  it('isAuthenticated() returns true when auth is passed to constructor', () => {
    const client = new LineClient(baseAuth);
    expect(client.isAuthenticated()).toBe(true);
  });

  it('getCompletedAuth() returns null before login', () => {
    const client = new LineClient(baseAuth);
    expect(client.getCompletedAuth()).toBeNull();
  });

  it('waitForPin() resolves to null when no login is in progress', async () => {
    // No pending login promise — waitForPin returns the stored null promise
    const client = new LineClient(baseAuth);
    // PendingLogin.pin is null → waitForPin() returns it; await null resolves to null
    const result = await client.waitForPin();
    expect(result).toBeNull();
  });

  it('waitForCompletion() resolves immediately when no pending login', async () => {
    const client = new LineClient(baseAuth);
    await expect(client.waitForCompletion()).resolves.toBeUndefined();
  });
});
