// packages/app/src/features/explorerVisualizer/ExplorerVisualizerModal.tsx
// Full-screen sheet host reusing the existing mscode Modal component.
// Closing preserves camera and branch state in useVisualizerStore.

import React from 'react';
import { Modal } from '@/ui/components/Modal/Modal';
import { t } from '@/core/l10n';
import { useVisualizerStore } from './useVisualizerStore';
import { ExplorerVisualizer } from './ExplorerVisualizer';

export const ExplorerVisualizerModal: React.FC = () => {
  const isOpen = useVisualizerStore((s) => s.modalOpen);
  const setModalOpen = useVisualizerStore((s) => s.setModalOpen);

  return (
    <Modal
      isOpen={isOpen}
      title={t('Explorer Visualizer')}
      iconName="type-hierarchy"
      type="page"
      onClose={() => setModalOpen(false)}
      bodyClassName="ms-viz-modal-body"
    >
      <ExplorerVisualizer host="modal" />
    </Modal>
  );
};
