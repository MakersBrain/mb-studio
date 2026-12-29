// SPDX-License-Identifier: AGPL-3.0-or-later
/// <reference types="vite/client" />
import 'fake-indexeddb/auto';
import * as printerNode from '@makersbrain/printer-sdk/node';
import { expect, it, vi } from 'vitest';
import {
  activePage,
  defaultDocument,
  DirectPrintRoute,
  sdkPlanExecutor,
  type DirectTransport,
  type JobJournal,
  type LabelDocument,
  type PrinterDefinition,
  type PrinterSdk,
} from '../src/index.js';
import { emptyCarry, type V5Carry } from '../src/core/v5-carry.js';
import { serializeV5Document } from '../src/formats/v5-file.js';

/**
 * Story E3-07: the carry kept beside the document reaches what the editor writes in v5. The carry is empty until E3-10
 * fills it, so these tests give it a marker no model field holds, which only the carry can put in the editor state.
 * Since story E3-23 files and Drive saves are v6, which keep no carry; the print journal still does until E3-25.
 */

const MARKER = 'carry-sentinel';
/** A label with one element, and a carry whose entry for it writes `MARKER` into the editor state. */
function marked(): { document: LabelDocument; carry: V5Carry } {
  const document = defaultDocument('2030-01-01T00:00:00.000Z');
  activePage(document).elements = [
    {
      id: 'box',
      name: 'Box',
      type: 'rectangle',
      visible: true,
      locked: false,
      transform: { x: 2_000, y: 2_000, width: 20_000, height: 10_000, rotation: 0 },
      stroke: { paint: { type: 'solid', color: '#000000' }, width: 0 },
      fill: { type: 'solid', color: '#000000' },
    },
  ];
  const carry = { ...emptyCarry(), elements: { box: { exact: { marker: { value: undefined, exact: MARKER } } } } };
  return { document, carry };
}
/** The marker in the editor state of a v5 file's value, if the carry put it there. */
const markerOf = (value: unknown) =>
  (value as { extensions: Record<string, { elements: Record<string, { marker?: unknown }> }> }).extensions[
    'makersbrain.editor:state'
  ].elements.box.marker;

it('writes the carry into the file saved and into nothing written without it', async () => {
  const { document, carry } = marked();
  expect(markerOf(JSON.parse(await serializeV5Document(document, carry)))).toBe(MARKER);
  expect(markerOf(JSON.parse(await serializeV5Document(document, emptyCarry())))).toBeUndefined();
});

it('writes the carry into the print journal of a direct print', async () => {
  const { document, carry } = marked();
  const printer: PrinterDefinition = {
    id: 'p',
    displayName: 'P',
    dpi: 203,
    protocols: ['test'],
    media: { minWidth: 1, maxWidth: 100, minHeight: 1, maxHeight: 100 },
  };
  const write = { type: 'write', data: new Uint8Array(4), chunkable: false, atomic: true, logicalChunkSize: 64 };
  const sdk = {
    printerDefinitions: async () => [printer],
    plan: async () => ({ protocol: 'm-series', totalBytes: 4, actions: [{ ...write, delayAfterMs: 0 }] }),
    executePlan: sdkPlanExecutor(printerNode.executePlan),
  } as unknown as PrinterSdk;
  const transport: DirectTransport = {
    kind: 'usb',
    physicalWriteLimit: 64,
    connect: async () => {},
    disconnect: async () => {},
    write: async () => {},
    subscribe: async () => {},
    waitResponse: async () => new Uint8Array(),
  };
  const snapshots: unknown[] = [];
  const journal = {
    begin: vi.fn(async (_document: LabelDocument, _route: string, _id: string | undefined, snapshot: unknown) => {
      snapshots.push(snapshot);
      return { id: 'job' };
    }),
    progress: vi.fn(async (job: unknown) => job),
    finish: vi.fn(async (job: unknown) => job),
  } as unknown as JobJournal;
  const route = new DirectPrintRoute(
    sdk,
    async () => transport,
    'usb',
    () => true,
    journal,
  );
  const result = await route.print({ document, carry, printer, copies: 1 });
  expect(result.outcome).toBe('completed');
  const [snapshot] = snapshots as { kind: string; request: { document: unknown } }[];
  expect(snapshot.kind).toBe('direct-print');
  expect(markerOf(snapshot.request.document)).toBe(MARKER);
});
