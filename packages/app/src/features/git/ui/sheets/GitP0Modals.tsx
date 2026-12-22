// src/features/git/ui/sheets/GitP0Modals.tsx
// Combined mount host for Git P0–P4 modals & sheets.

import React from 'react';
import { ResetSheet } from './ResetSheet';
import { ForcePushSheet } from './ForcePushSheet';
import { CommitOptionsSheet } from './CommitOptionsSheet';
import { CommitEditorSheet } from './CommitEditorSheet';
import { RemotesSheet } from './RemotesSheet';
import { WorktreesSheet } from './WorktreesSheet';
import { ReflogSheet } from './ReflogSheet';
import { SshKeysSheet } from './SshKeysSheet';
import { MultiFileDiffReviewModal } from './MultiFileDiffReviewModal';

export const GitP0Modals: React.FC = () => (
  <>
    <ResetSheet />
    <ForcePushSheet />
    <CommitOptionsSheet />
    <CommitEditorSheet />
    <RemotesSheet />
    <WorktreesSheet />
    <ReflogSheet />
    <SshKeysSheet />
    <MultiFileDiffReviewModal />
  </>
);
