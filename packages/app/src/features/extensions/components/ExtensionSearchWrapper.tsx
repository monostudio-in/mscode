// src/features/extensions/components/ExtensionSearchWrapper.tsx

import React, { useEffect } from 'react';
import { useExtensionStore } from '../store/extensionStore';
import { ExtensionSearch } from './ExtensionSearch';

export const ExtensionSearchWrapper: React.FC = () => {
  const filter = useExtensionStore((s) => s.filter);
  const setFilter = useExtensionStore((s) => s.setFilter);
  const initExtensions = useExtensionStore((s) => s.initExtensions);
  const searchMarketplace = useExtensionStore((s) => s.searchMarketplace);

  useEffect(() => {
    void initExtensions();
  }, [initExtensions]);

  useEffect(() => {
    const trimmed = filter.query.trim();
    if (!trimmed) return;
    const timer = setTimeout(() => {
      void searchMarketplace(trimmed);
    }, 240);
    return () => clearTimeout(timer);
  }, [filter.query, searchMarketplace]);

  return <ExtensionSearch filter={filter} setFilter={setFilter} />;
};
