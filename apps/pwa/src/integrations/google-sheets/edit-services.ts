// SPDX-License-Identifier: AGPL-3.0-or-later
import type { StudioServices } from '@makersbrain/studio-editor';
import type { BrowserSdk, TemplateHosts } from '@makersbrain/studio-editor/engine';

/**
 * The services `EditLabels` gives its editor: the printer SDK once it loaded, which also materialises records, the
 * engine's hosts that evaluate its templates (story E3-22), and no browser storage for the Sheets rows. `sdk` and
 * `templates` are read each time, so the editor follows the SDK as it loads.
 */
export function editLabelServices(sdk: () => BrowserSdk | undefined, templates?: () => TemplateHosts | undefined) {
  return {
    printing: {
      get sdk() {
        return sdk();
      },
      get materializer() {
        return sdk();
      },
      get templates() {
        return templates?.();
      },
    },
    host: { persistData: false },
  } satisfies StudioServices;
}
