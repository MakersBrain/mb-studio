// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it, vi } from 'vitest';
import { defaultDocument } from '../src/model/model.js';
import { describeLayout } from '../../../apps/pwa/src/integrations/google-sheets/templates.js';
import { tr } from '../../../apps/pwa/src/locale.js';

// The Sheets picker lists a template's fields with the engine (story E3-22): what it says where the engine refuses or
// fails, with a host whose `fields` throws what each test gives it.
const hosts = vi.hoisted(() => ({ thrown: undefined as unknown }));
vi.mock('../../../apps/pwa/src/app/printer-sdk.js', () => ({
  loadPrinterSdk: () => Promise.reject(new Error('The test lists fields only.')),
  loadTemplateHosts: async () => ({
    inline: {
      fields: () => {
        throw hosts.thrown;
      },
    },
  }),
}));

const layout = () => defaultDocument('2026-12-29T00:00:00Z');
const engineError = (code: string, message: string) => ({ version: 1, code, message });

describe("the Sheets picker's errors of the engine", () => {
  it('refuses a template the engine cannot read as an invalid label', async () => {
    hosts.thrown = engineError('document.invalid', 'The label document is invalid.');
    await expect(describeLayout(layout())).rejects.toThrow(
      tr('Choose a valid Studio label.', 'Choisissez une étiquette Studio valide.'),
    );
  });

  it("gives any other engine error with the engine's message, which the picker shows in place of its Drive one", async () => {
    hosts.thrown = engineError('engine.crashed', 'The label engine stopped. Try again.');
    const refused = describeLayout(layout());
    await expect(refused).rejects.toBeInstanceOf(Error);
    await expect(refused).rejects.toThrow('The label engine stopped. Try again.');
  });

  it('gives an error that is no engine error as it is', async () => {
    const error = new TypeError('broken');
    hosts.thrown = error;
    await expect(describeLayout(layout())).rejects.toBe(error);
  });
});
