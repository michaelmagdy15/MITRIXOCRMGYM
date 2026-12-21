import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  __resetMetaPixelForTests,
  disableMetaPixel,
  getActiveMetaPixelId,
  initMetaPixel,
  isMetaPixelLoaded,
  isValidMetaPixelId,
  sendMetaPixelTestEvent,
  trackMetaPixelEvent,
} from '../metaPixelService';

describe('metaPixelService', () => {
  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;

  beforeEach(() => {
    __resetMetaPixelForTests();
    const fakeScriptParent = { insertBefore: vi.fn() };
    const fakeEl = { id: '', async: false, src: '' };
    const fakeDoc = {
      getElementById: vi.fn(() => null),
      createElement: vi.fn(() => fakeEl),
      getElementsByTagName: vi.fn(() => [{ parentNode: fakeScriptParent }]),
      head: { appendChild: vi.fn() },
    };
    (globalThis as any).window = {};
    (globalThis as any).document = fakeDoc;
  });

  afterEach(() => {
    __resetMetaPixelForTests();
    (globalThis as any).window = originalWindow;
    (globalThis as any).document = originalDocument;
  });

  it('validates Meta Pixel IDs strictly as 8-20 numeric digits', () => {
    expect(isValidMetaPixelId('123456789012345')).toBe(true);
    expect(isValidMetaPixelId(' 9876543210 ')).toBe(true);
    expect(isValidMetaPixelId('1234')).toBe(false);
    expect(isValidMetaPixelId('abc12345678')).toBe(false);
    expect(isValidMetaPixelId('')).toBe(false);
  });

  it('initializes idempotently and injects fbevents.js only once', () => {
    const first = initMetaPixel('123456789012345');
    expect(first).toBe(true);
    expect(getActiveMetaPixelId()).toBe('123456789012345');
    expect(isMetaPixelLoaded()).toBe(true);
    expect((globalThis as any).window.fbq.queue).toHaveLength(2); // init + PageView

    const second = initMetaPixel('123456789012345');
    expect(second).toBe(true);
    expect((globalThis as any).window.fbq.queue).toHaveLength(2); // no duplicate init/PageView
  });

  it('no-ops cleanly when pixel is disabled', () => {
    initMetaPixel('123456789012345');
    disableMetaPixel();
    expect(getActiveMetaPixelId()).toBeNull();
    expect(isMetaPixelLoaded()).toBe(false);
    expect(trackMetaPixelEvent('Lead', { content_name: 'Boxing' })).toBe(false);
  });

  it('tracks Lead event with eventID and test_event_code', () => {
    initMetaPixel('123456789012345', { testEventCode: 'TEST42' });
    const sent = trackMetaPixelEvent(
      'Lead',
      { content_name: 'Adults Boxing', value: 1500, currency: 'EGP' },
      'lead_abc'
    );
    expect(sent).toBe(true);
    const lastCall = (globalThis as any).window.fbq.queue.at(-1);
    expect(lastCall[0]).toBe('track');
    expect(lastCall[1]).toBe('Lead');
    expect(lastCall[2]).toEqual({
      content_name: 'Adults Boxing',
      value: 1500,
      currency: 'EGP',
      test_event_code: 'TEST42',
    });
    expect(lastCall[3]).toEqual({ eventID: 'lead_abc' });
  });

  it('dispatches diagnostic Lead test event with unique eventId', () => {
    const res = sendMetaPixelTestEvent('123456789012345', 'TEST999');
    expect(res.sent).toBe(true);
    expect(res.eventId).toMatch(/^test_lead_\d+$/);
    const bad = sendMetaPixelTestEvent('invalid');
    expect(bad.sent).toBe(false);
  });
});
