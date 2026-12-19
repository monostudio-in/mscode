// src/ui/components/Modal/AboutDialog.ts
// Opens the About dialog and the Open Source Licenses / Third-Party Notices modal
// using MS Code's existing GlobalModal store (no extra eager root modal weight).
import { APP_VERSION } from '@/core/constants/paths';
import { useModalStore } from '@/store/modalStore';
import { t } from '@/core/l10n';

export const THIRD_PARTY_NOTICES_TEXT = [
  'Visual Studio Code Codicons (@vscode/codicons)',
  'Copyright (c) Microsoft Corporation',
  'Licensed under the Creative Commons Attribution 4.0 International Public License (CC BY 4.0).',
  'https://github.com/microsoft/vscode-codicons',
  '',
  'Capacitor (@capacitor/core, @capacitor/android, @capacitor/app, @capacitor/browser, @capacitor/clipboard, @capacitor/filesystem, @capacitor/haptics, @capacitor/keyboard)',
  'Copyright (c) Drifty Co.',
  'Licensed under the MIT License.',
  '',
  'React & React DOM',
  'Copyright (c) Meta Platforms, Inc. and affiliates.',
  'Licensed under the MIT License.',
  '',
  'xterm.js (@xterm/xterm & addons)',
  'Copyright (c) The xterm.js authors.',
  'Licensed under the MIT License.',
  '',
  'Zustand',
  'Copyright (c) Poimandres.',
  'Licensed under the MIT License.',
  '',
  'Framer Motion',
  'Copyright (c) Framer B.V.',
  'Licensed under the MIT License.',
  '',
  'JSZip',
  'Copyright (c) Stuart Knightley, David Duponchel, Franz Buchinger, António Afonso.',
  'Licensed under the MIT License.',
].join('\n');

export function openThirdPartyNoticesModal(): void {
  void useModalStore.getState().showModal({
    title: t('Open Source Licenses / Third-Party Notices'),
    message: THIRD_PARTY_NOTICES_TEXT,
    buttons: [t('Close')],
  });
}

export function openAboutModal(): void {
  const noticesLabel = t('Open Source Licenses / Third-Party Notices');
  void useModalStore
    .getState()
    .showModal({
      title: t('About MS Code'),
      message: [
        'MS Code (Mono Studio)',
        `${t('Version')}: v${APP_VERSION}`,
        `${t('Developer')}: Mono Studio`,
      ].join('\n'),
      buttons: [noticesLabel, t('Close')],
    })
    .then((clicked) => {
      if (clicked === noticesLabel) {
        // Allow GlobalModal to finish closing before presenting the notices dialog
        setTimeout(() => openThirdPartyNoticesModal(), 0);
      }
    });
}
