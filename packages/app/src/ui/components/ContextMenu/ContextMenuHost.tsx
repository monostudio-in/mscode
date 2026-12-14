// src/ui/components/ContextMenu/ContextMenuHost.tsx
// Mount once at app root. Keeps the menu DOM alive during exit animation.

import React from 'react';
import { createPortal } from 'react-dom';
import { useMenuStore } from '@/store/menuStore';
import { ContextMenu } from './ContextMenu';

export const ContextMenuHost: React.FC = () => {
  const isOpen = useMenuStore((s) => s.isOpen);
  const isClosing = useMenuStore((s) => s.isClosing);
  const items = useMenuStore((s) => s.items);
  const position = useMenuStore((s) => s.position);
  const anchorRect = useMenuStore((s) => s.anchorRect);
  const origin = useMenuStore((s) => s.origin);
  const keepFocus = useMenuStore((s) => s.keepFocus);

  if (!isOpen && !isClosing) return null;
  if (!items?.length) return null;

  const node = (
    <ContextMenu
      items={items}
      isClosing={isClosing}
      origin={origin}
      anchorRect={anchorRect}
      keepFocus={keepFocus}
      style={{
        position: 'fixed',
        left: position.x,
        top: position.y,
      }}
    />
  );

  if (typeof document !== 'undefined' && document.body) {
    return createPortal(node, document.body);
  }
  return node;
};
