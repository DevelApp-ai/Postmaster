import { toNotification } from './signalrConnection';

/**
 * Unit tests for the hub-message mapping of the realtime wiring (M11
 * app-shell part, TDS v2.0 §4.4/§4.5). @microsoft/signalr is a CommonJS
 * registry package, so importing this module in the jest node environment
 * is safe (only the jsf packages are ESM-only).
 */

describe('toNotification', () => {
  it('maps a hub message to a direct user notification', () => {
    const notification = toNotification('user', {
      id: 'm-1',
      content: 'invoice approved',
      senderId: 'erp-host',
    });
    expect(notification).toMatchObject({
      id: 'm-1',
      kind: 'user',
      group: null,
      senderId: 'erp-host',
      content: 'invoice approved',
    });
    expect(notification.receivedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
  });

  it('carries the group name for group fan-out', () => {
    const notification = toNotification('group', { id: 'm-2' }, 'finance-controllers');
    expect(notification.kind).toBe('group');
    expect(notification.group).toBe('finance-controllers');
  });

  it('falls back for hub messages without id, sender or content', () => {
    const notification = toNotification('broadcast', {});
    expect(notification.id).toMatch(/^rt-/);
    expect(notification.kind).toBe('broadcast');
    expect(notification.senderId).toBeNull();
    expect(notification.content).toBe('');
    expect(notification.group).toBeNull();
  });
});
