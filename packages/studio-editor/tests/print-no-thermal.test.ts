// SPDX-License-Identifier: AGPL-3.0-or-later
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DirectPrintRoute,
  EditorDatabase,
  JobJournal,
  LocalApiPrintRoute,
  defaultDocument,
  type DirectTransport,
  type LabelDocument,
  type PrinterDefinition,
  type PrinterSdk,
} from '../src/index.js';
import { CloudPrintClient } from '../src/output/cloud-print/client.js';
import { CloudPrintJobController, CloudPrintRoute } from '../src/output/print/cloud.js';
import { printLock } from '../src/output/print/print-lock.js';
import { emptyCarry } from '../src/core/v5-carry.js';
import { NO_THERMAL_OUTPUT, assertThermalOutput, hasThermalOutput } from '../src/formats/studio-file.js';

/**
 * Story E3-23, question 21: every print route refuses a design without a thermal output with the story's sentence,
 * before it records a job in the journal or sends anything, so that a control that misses such a design fails plainly
 * rather than putting its page on a label printer.
 */

afterEach(() => {
  vi.unstubAllGlobals();
});

const printer: PrinterDefinition = {
  id: 'm110',
  displayName: 'M110',
  dpi: 203,
  protocols: ['m110'],
  media: { minWidth: 1, maxWidth: 100, minHeight: 1, maxHeight: 100 },
};

/** The default design with its thermal output taken away, as `sticker-print-and-cut.json` opens. */
function withoutThermal(): LabelDocument {
  const document = defaultDocument();
  return { ...document, outputs: document.outputs.filter((output) => output.kind !== 'thermal') };
}

/** A journal whose `begin` is watched: a refused print records nothing. */
function watchedJournal() {
  const journal = new JobJournal(new EditorDatabase());
  return { journal, begin: vi.spyOn(journal, 'begin') };
}

const refusal = (promise: Promise<unknown>) =>
  promise.then(
    (value) => ({ resolved: value }),
    (error: unknown) => (error instanceof Error ? error.message : error),
  );

it('tells a design without a thermal output apart', () => {
  expect(hasThermalOutput(defaultDocument())).toBe(true);
  expect(hasThermalOutput(withoutThermal())).toBe(false);
  expect(() => assertThermalOutput(defaultDocument())).not.toThrow();
  expect(() => assertThermalOutput(withoutThermal())).toThrow(NO_THERMAL_OUTPUT);
});

describe('each print route refuses a design without a thermal output before it records or sends anything', () => {
  it('direct printing: print, printLocked, printBatch and batchJobs', async () => {
    const planPrint = vi.fn();
    const plan = vi.fn();
    const sdk = { printerDefinitions: async () => [printer], plan, planPrint } as unknown as PrinterSdk;
    const write = vi.fn(async () => {});
    const transport: DirectTransport = {
      kind: 'usb',
      physicalWriteLimit: 64,
      connect: async () => {},
      disconnect: async () => {},
      write,
      subscribe: async () => {},
      waitResponse: async () => new Uint8Array(),
    };
    const { journal, begin } = watchedJournal();
    const route = new DirectPrintRoute(
      sdk,
      async () => transport,
      'usb',
      () => true,
      journal,
    );
    await route.connect();
    const request = { carry: emptyCarry(), document: withoutThermal(), printer, copies: 1 };
    const batch = { carry: emptyCarry(), documents: [defaultDocument(), withoutThermal()], printer, copies: 1 };
    expect(await refusal(route.print(request))).toBe(NO_THERMAL_OUTPUT);
    expect(await refusal(route.printBatch(batch))).toBe(NO_THERMAL_OUTPUT);
    expect(() => route.batchJobs(batch)).toThrow(NO_THERMAL_OUTPUT);
    // printLocked: the reviewed path of a route without a journal, already connected.
    const locked = new DirectPrintRoute(sdk, async () => transport, 'usb');
    await locked.connect();
    const lock = { name: printLock, mode: 'exclusive' } as Lock;
    expect(await refusal(locked.printLocked(request, lock))).toBe(NO_THERMAL_OUTPUT);
    expect(begin).not.toHaveBeenCalled();
    expect(planPrint).not.toHaveBeenCalled();
    expect(plan).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });

  it('the local service: print, submit and printBatch', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const { journal, begin } = watchedJournal();
    const connection = {
      id: 'desk',
      model: 'm110',
      status: 'ready',
      transport: { kind: 'tcp' as const, address: 'printer.local:9100' },
    };
    const route = new LocalApiPrintRoute({ token: () => 'token', connection: () => connection, journal });
    // The batch path once the service negotiated native batches.
    Object.defineProperty(route, 'supportsNativeBatch', { value: true });
    const request = { carry: emptyCarry(), document: withoutThermal(), printer, copies: 1 };
    expect(await refusal(route.print(request))).toBe(NO_THERMAL_OUTPUT);
    expect(await refusal(route.submit(request))).toBe(NO_THERMAL_OUTPUT);
    expect(
      await refusal(route.printBatch({ carry: emptyCarry(), documents: [withoutThermal()], printer, copies: 1 })),
    ).toBe(NO_THERMAL_OUTPUT);
    expect(begin).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('cloud printing: print and printBatch', async () => {
    const fetch = vi.fn();
    const client = new CloudPrintClient({
      baseUrl: 'https://print.example.test',
      tenantId: 'tenant-1',
      getAccessToken: () => 'token',
      fetch,
    });
    const { journal, begin } = watchedJournal();
    const route = new CloudPrintRoute({
      client,
      printer: () => ({
        id: 'printer',
        agentId: 'agent',
        displayName: 'Desk',
        model: 'm110',
        enabled: true,
        online: true,
      }),
      journal,
      controller: new CloudPrintJobController(client, 0),
    });
    Object.defineProperty(route, 'supportsNativeBatch', { value: true });
    const request = { carry: emptyCarry(), document: withoutThermal(), printer, copies: 1 };
    expect(await refusal(route.print(request))).toBe(NO_THERMAL_OUTPUT);
    expect(
      await refusal(route.printBatch({ carry: emptyCarry(), documents: [withoutThermal()], printer, copies: 1 })),
    ).toBe(NO_THERMAL_OUTPUT);
    expect(begin).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
});
