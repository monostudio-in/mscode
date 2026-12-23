// src/features/extensions/components/ExtensionSkeleton.tsx
import React from 'react';

interface ExtensionSkeletonListProps {
  count?: number;
}

export const ExtensionSkeletonCard: React.FC = () => (
  <div className="ms-ext-card ms-ext-skeleton-card" aria-hidden="true">
    <div className="ms-ext-skeleton ms-ext-skeleton--icon" />
    <div className="ms-ext-card__body ms-ext-skeleton-body">
      <div className="ms-ext-skeleton ms-ext-skeleton--title" />
      <div className="ms-ext-skeleton ms-ext-skeleton--desc" />
      <div className="ms-ext-skeleton ms-ext-skeleton--meta" />
    </div>
    <div className="ms-ext-card__actions">
      <div className="ms-ext-skeleton ms-ext-skeleton--btn" />
    </div>
  </div>
);

export const ExtensionSkeletonList: React.FC<ExtensionSkeletonListProps> = ({ count = 6 }) => (
  <>
    {Array.from({ length: count }).map((_, idx) => (
      <ExtensionSkeletonCard key={`ext-skel-${idx}`} />
    ))}
  </>
);
