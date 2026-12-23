// src/ui/components/Modal/AboutDialog.ts
// Entry helpers for MS Code's About modal, Release Notes tab, and Third-Party Notices tab.
import { APP_VERSION } from '@/core/constants/paths';
import { useTabStore } from '@/store/tabStore';
import { t } from '@/core/l10n';
import { useAboutModalStore } from '@/features/about/aboutModalStore';
import { APP_INFO } from '@/features/about/aboutLinks';

export function openAboutModal(): void {
  useAboutModalStore.getState().open();
}

export function openChangelogTab(): void {
  useTabStore.getState().addTab({
    id: APP_INFO.CHANGELOG_TAB_ID,
    type: 'changelog',
    title: `${t('Release Notes')} v${APP_VERSION}`,
    icon: 'book',
    readOnly: true,
    showQuickBar: false,
    showBreadcrumb: false,
  });
}

export function openThirdPartyNoticesTab(): void {
  useTabStore.getState().addTab({
    id: APP_INFO.NOTICES_TAB_ID,
    type: 'thirdPartyNotices',
    title: t('Third-Party Notices'),
    icon: 'law',
    readOnly: true,
    showQuickBar: false,
    showBreadcrumb: false,
  });
}

/** @deprecated Kept for compatibility; opens THIRD_PARTY_NOTICES.md in a dedicated tab. */
export function openThirdPartyNoticesModal(): void {
  openThirdPartyNoticesTab();
}
