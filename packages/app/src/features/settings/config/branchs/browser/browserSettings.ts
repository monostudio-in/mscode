// src/features/settings/config/branchs/browser/browserSettings.ts

import type { IConfigurationSection } from '@/core/extensionAPI/registry/configurationRegistry';
import { browserGeneralAndPreviewProperties } from './parts/generalAndPreviewSettings';
import { browserUiAndBehaviorProperties } from './parts/uiAndBehaviorSettings';
import { browserDevtoolsPrivacySecurityProperties } from './parts/devtoolsPrivacySecuritySettings';

export const browserSection: IConfigurationSection = {
  id: 'browser',
  title: 'Browser',
  order: 65,
  properties: {
    ...browserGeneralAndPreviewProperties,
    ...browserUiAndBehaviorProperties,
    ...browserDevtoolsPrivacySecurityProperties,
  },
};
