// packages/app/src/core/extensionAPI/modules/l10nModule.ts

import { createExtensionRuntimeL10n } from '@/features/extensions/services/extensionNls';

export type {
  ExtensionL10nMessage,
  ExtensionL10nObjectDescriptor,
} from '@/features/extensions/services/extensionNls';

/**
 * Generates the `mscode.l10n` localization namespace for a specific extension.
 */
export const createL10nModule = (extId: string) => createExtensionRuntimeL10n(extId);
