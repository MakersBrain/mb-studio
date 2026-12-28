// SPDX-License-Identifier: AGPL-3.0-or-later
import 'fake-indexeddb/auto';
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DirectPrintRoute,
  EditorDatabase,
  JobJournal,
  LocalApiPrintRoute,
  ResourceDataMissingError,
  defaultDocument,
  exportSvg,
  outputDocument,
  prepareDocumentForOutput,
  sdkPlanExecutor,
  type DirectTransport,
  type LabelDocument,
  type PrinterDefinition,
  type PrinterSdk,
  type ResourceFile,
} from '../src/index.js';
import * as printerNode from '@makersbrain/printer-sdk/node';
import { CloudPrintClient, type CloudPrintJob } from '../src/output/cloud-print/client.js';
import { materializeBatchPages } from '../src/output/print/batch-documents.js';
import type { DocumentMaterializer } from '../src/engine/materialization.js';
import { CloudPrintJobController, CloudPrintRoute } from '../src/output/print/cloud.js';
import { ResourceData, adoptResource, resourceData } from '../src/core/resource-data.js';
import { emptyCarry } from '../src/core/v5-carry.js';
import { checkEmbedded } from '../../../apps/pwa/src/integrations/google-drive/assets.js';

/**
 * Story E3-20: every output reads the bytes the document no longer holds from the page's index, and refuses alike a
 * design whose bytes the browser could not read back (`outputDocument`). Each print route's request carries the index's
 * bytes, the SVG export draws them, and Drive checks them before it stores a design.
 */

afterEach(() => {
  resourceData.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const svgText = '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="8" viewBox="0 0 12 8"/>';
/** An SVG image whose bytes a file hands over. */
function svgFile(text = svgText): ResourceFile {
  const bytes = Buffer.from(text);
  return {
    sha256: createHash('sha256').update(bytes).digest('hex'),
    name: 'mark.svg',
    mediaType: 'image/svg+xml',
    byteLength: bytes.length,
    dataBase64: bytes.toString('base64'),
  };
}
/** A design showing `file`, whose bytes only `data`, the page's index unless given, holds. */
function design(file = svgFile(), data: ResourceData = resourceData): LabelDocument {
  const document = defaultDocument('2030-01-01T00:00:00.000Z');
  return {
    ...document,
    title: 'Index bytes',
    resources: [adoptResource(file, data)],
    elements: [
      {
        id: 'mark',
        name: 'Mark',
        type: 'svg',
        visible: true,
        locked: false,
        transform: { x: 1000, y: 1000, width: 12_000, height: 8_000, rotation: 0 },
        resource: file.sha256,
      } as LabelDocument['elements'][number],
    ],
  };
}
/** `design` without its element: the resource is in the document, and nothing uses it. */
const unused = (document: LabelDocument): LabelDocument => ({ ...document, elements: [] });
/** The design, its bytes missing from the index, as when its blob could not be read back. */
function missing(): LabelDocument {
  return design(svgFile(), new ResourceData());
}

describe('the document an output takes (outputDocument)', () => {
  it('is the document itself when the index holds every resource', () => {
    const document = design();
    expect(outputDocument(document)).toBe(document);
  });

  it('refuses a document that uses a resource whose bytes the index lacks', () => {
    expect(() => outputDocument(missing())).toThrow(ResourceDataMissingError);
    expect(() => outputDocument(missing())).toThrow(
      'Some images or fonts of this design could not be read from this browser. Replace or delete them first.',
    );
  });

  it('leaves out such a resource once nothing uses it, with the font faces made from it', () => {
    const document = unused(missing());
    const face = { id: 'face', family: 'Face', weight: 400, style: 'normal' as const };
    const withFont = { ...document, fonts: [{ ...face, source: { resource: document.resources[0].sha256 } }] };
    const output = outputDocument(withFont);
    expect(output.resources).toEqual([]);
    expect(output.fonts).toEqual([]);
    expect(withFont.resources).toHaveLength(1);
  });

  it('keeps a resource that carries its bytes itself', () => {
    const file = svgFile();
    const document = { ...design(file, new ResourceData()), resources: [file] };
    expect(outputDocument(document)).toBe(document);
  });

  it('is where the output preparation and the batches start', async () => {
    await expect(prepareDocumentForOutput(missing())).rejects.toThrow(ResourceDataMissingError);
    const materializer = { materializeRecord: vi.fn() } as unknown as DocumentMaterializer;
    await expect(materializeBatchPages(missing(), materializer, [])).rejects.toThrow(ResourceDataMissingError);
    expect(materializer.materializeRecord).not.toHaveBeenCalled();
    const prepared = await prepareDocumentForOutput(unused(missing()));
    expect(prepared.document.resources).toEqual([]);
  });
});

describe('the SVG export', () => {
  it("draws an image with the bytes of the page's index", async () => {
    const file = svgFile();
    const svg = new TextDecoder().decode(await exportSvg(design(file)));
    expect(svg).toContain(`href="data:image/svg+xml;base64,${file.dataBase64}"`);
  });

  it('refuses a design whose image has no bytes', async () => {
    await expect(exportSvg(missing())).rejects.toThrow(ResourceDataMissingError);
  });
});

const connection = {
  id: 'desk',
  model: 'm110',
  status: 'ready',
  transport: { kind: 'tcp' as const, address: 'printer.local:9100' },
};
const printer: PrinterDefinition = {
  id: 'm110',
  displayName: 'M110',
  dpi: 203,
  protocols: ['m110'],
  media: { minWidth: 1, maxWidth: 100, minHeight: 1, maxHeight: 100 },
};

describe("each print route sends the page's index's bytes", () => {
  it('direct printing keeps them in the job it journals', async () => {
    const file = svgFile();
    const sdk = {
      printerDefinitions: async () => [printer],
      plan: async () => ({
        protocol: 'm-series',
        totalBytes: 1,
        actions: [
          {
            type: 'write',
            data: new Uint8Array(1),
            chunkable: true,
            atomic: false,
            logicalChunkSize: 8,
            delayAfterMs: 0,
          },
        ],
      }),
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
    const database = new EditorDatabase();
    const route = new DirectPrintRoute(
      sdk,
      async () => transport,
      'usb',
      () => true,
      new JobJournal(database),
    );
    const result = await route.print({ carry: emptyCarry(), document: design(file), printer, copies: 1 });
    expect(result.outcome).toBe('completed');
    const [job] = await new JobJournal(database).recent('web-usb');
    const snapshot = (job.details as { snapshot: { request: { document: { resources: { dataBase64: string }[] } } } })
      .snapshot;
    expect(snapshot.request.document.resources.map((resource) => resource.dataBase64)).toEqual([file.dataBase64]);
  });

  it('the local agent receives them in the document it prints', async () => {
    const file = svgFile();
    const bodies: { document: { resources: { dataBase64?: string; data?: string }[] } }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.method === 'POST') {
          bodies.push(JSON.parse(String(init.body)));
          return new Response(JSON.stringify({ id: 'job-1', state: 'queued', terminal: false }), { status: 202 });
        }
        return new Response(
          JSON.stringify({ id: 'job-1', state: 'completed', terminal: true, outcome: 'completed', bytesSent: 1 }),
          { status: 200 },
        );
      }),
    );
    await new LocalApiPrintRoute({ token: () => 'token', connection: () => connection }).print({
      carry: emptyCarry(),
      document: design(file),
      printer,
      copies: 1,
    });
    expect(bodies).toHaveLength(1);
    expect(JSON.stringify(bodies[0].document)).toContain(file.dataBase64);
  });

  it('the cloud receives them in the job it forwards', async () => {
    const file = svgFile();
    const bodies: string[] = [];
    const job = (state: string): CloudPrintJob => ({
      id: 'b5e352b9-bab4-436f-bf81-da069cc164c0',
      printerId: 'printer',
      agentId: 'agent',
      state,
      terminalOutcome: null,
      progress: null,
      action: state,
      bytesSent: 0,
      totalBytes: 1,
      lastCompletedAction: state === 'completed' ? 0 : -1,
      actionCount: 1,
      item: 0,
      items: 1,
      copy: 0,
      copies: 1,
      writeMayHaveOccurred: state === 'completed',
      cancellationRequestedAt: null,
      errorCode: null,
      createdAt: 1,
      deliveredAt: null,
      startedAt: null,
      terminalAt: state === 'completed' ? 2 : null,
    });
    const reply = (value: unknown, status = 200) =>
      new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
    const client = new CloudPrintClient({
      baseUrl: 'https://print.example.test',
      tenantId: 'tenant-1',
      getAccessToken: () => 'token',
      fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = input instanceof Request ? input : new Request(input, init);
        if (request.method === 'POST') {
          bodies.push(await request.text());
          return reply(job('queued'), 202);
        }
        return reply(job('completed'));
      },
    });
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
      journal: new JobJournal(new EditorDatabase()),
      controller: new CloudPrintJobController(client, 0),
    });
    await route.print({ carry: emptyCarry(), document: design(file), printer, copies: 1 });
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toContain(file.dataBase64);
  });

  it('each refuses a design whose bytes are missing before sending anything', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const result = await new LocalApiPrintRoute({ token: () => 'token', connection: () => connection })
      .print({ carry: emptyCarry(), document: missing(), printer, copies: 1 })
      .catch((error: unknown) => error);
    expect(String((result as { error?: string }).error ?? result)).toContain('could not be read from this browser');
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('Drive', () => {
  /** A font file: Node has no `FontFace`, so the face loads whatever bytes it gets; the check reads the bytes. */
  function fontFile(tail: string): ResourceFile {
    const bytes = Buffer.concat([Buffer.from([0, 1, 0, 0]), Buffer.from(tail)]);
    return {
      sha256: createHash('sha256').update(bytes).digest('hex'),
      name: 'Face.ttf',
      mediaType: 'font/ttf',
      byteLength: bytes.length,
      dataBase64: bytes.toString('base64'),
    };
  }
  const withFont = (file: ResourceFile, data: ResourceData = resourceData): LabelDocument => ({
    ...defaultDocument('2030-01-01T00:00:00.000Z'),
    resources: [adoptResource(file, data)],
  });

  it("checks a design's embedded resources against the bytes of the page's index", async () => {
    vi.stubGlobal(
      'FontFace',
      class {
        load() {
          return Promise.resolve(this);
        }
      },
    );
    const good = fontFile('face');
    await expect(checkEmbedded(withFont(good))).resolves.toBeUndefined();
    resourceData.clear();
    // Other bytes under the hash, or none: refused.
    const other = withFont(good, new ResourceData());
    resourceData.putText(good.sha256, fontFile('other').dataBase64, 'font/ttf');
    await expect(checkEmbedded(other)).rejects.toThrow();
    resourceData.clear();
    await expect(checkEmbedded(withFont(good, new ResourceData()))).rejects.toThrow();
  });
});
