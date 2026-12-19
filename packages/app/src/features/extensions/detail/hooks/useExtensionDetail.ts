// src/features/extensions/detail/hooks/useExtensionDetail.ts
import { useEffect, useState } from 'react';
import type { ExtensionDetail } from '../../types';
import { fetchExtensionDetail } from '../../api/extensionApi';
import { useExtensionStore } from '../../store/extensionStore';

interface DetailState {
  data:      ExtensionDetail | null;
  isLoading: boolean;
  error:     string | null;
}

export function useExtensionDetail(extensionId: string): DetailState {
  const [state, setState] = useState<DetailState>({
    data: null, isLoading: true, error: null,
  });

  const record = useExtensionStore((s) => s.records[extensionId]);
  const ext = useExtensionStore((s) => s.allExtensions.find((e) => e.id === extensionId));
  const refreshKey = [
    extensionId,
    record?.state ?? '',
    record?.version ?? '',
    record?.installedAt ?? '',
    record?.installedFrom ?? '',
    ext?.storeDir ?? '',
    ext?.icon ?? '',
    ext?.version ?? '',
  ].join('|');

  useEffect(() => {
    if (!extensionId) return;
    let alive = true;

    setState((prev) => ({ data: prev.data && prev.data.manifest.id === extensionId ? prev.data : null, isLoading: true, error: null }));

    fetchExtensionDetail(extensionId)
      .then(data => {
        if (alive) setState({ data, isLoading: false, error: null });
      })
      .catch(err => {
        if (alive) setState({ data: null, isLoading: false, error: err.message });
      });

    return () => { alive = false; };
  }, [extensionId, refreshKey]);

  return state;
}