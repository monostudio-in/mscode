// Crisp inline SVG icon set for Mono AI (16px grid, 1.25 stroke, currentColor, tiny 10px chevrons).

import React from 'react';

interface IconProps {
  size?: number;
  className?: string;
}

const Base: React.FC<IconProps & { children: React.ReactNode }> = ({ size = 14, className, children }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.25"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    aria-hidden="true"
    style={{ flexShrink: 0 }}
  >
    {children}
  </svg>
);

export const AiIcon = {
  chevronRight: (p: IconProps) => <Base {...p} size={p.size ?? 10}><path d="M6 4l4 4-4 4" /></Base>,
  chevronDown: (p: IconProps) => <Base {...p} size={p.size ?? 10}><path d="M4 6l4 4 4-4" /></Base>,
  sparkle: (p: IconProps) => <Base {...p}><path d="M8 1.5l1.4 3.9L13.3 7l-3.9 1.4L8 12.3 6.6 8.4 2.7 7l3.9-1.6L8 1.5z" /></Base>,
  send: (p: IconProps) => <Base {...p}><path d="M13.5 2.5L7 9" /><path d="M13.5 2.5l-4.2 11L7 9 2.5 6.7l11-4.2z" /></Base>,
  stop: (p: IconProps) => <Base {...p}><rect x="4" y="4" width="8" height="8" rx="1" fill="currentColor" stroke="none" /></Base>,
  plus: (p: IconProps) => <Base {...p}><path d="M8 3v10M3 8h10" /></Base>,
  history: (p: IconProps) => <Base {...p}><path d="M3 8a5 5 0 1 0 1.4-3.5L3 6" /><path d="M3 3v3h3M8 5.5V8l2 1.2" /></Base>,
  settings: (p: IconProps) => <Base {...p}><circle cx="8" cy="8" r="2.2" /><path d="M8 1.8v1.6M8 12.6v1.6M1.8 8h1.6M12.6 8h1.6M3.6 3.6l1.1 1.1M11.3 11.3l1.1 1.1M12.4 3.6l-1.1 1.1M4.7 11.3l-1.1 1.1" /></Base>,
  ellipsis: (p: IconProps) => <Base {...p}><circle cx="3.5" cy="8" r="1" fill="currentColor" stroke="none" /><circle cx="8" cy="8" r="1" fill="currentColor" stroke="none" /><circle cx="12.5" cy="8" r="1" fill="currentColor" stroke="none" /></Base>,
  check: (p: IconProps) => <Base {...p}><path d="M3 8.2l3.1 3.1L13 4.5" /></Base>,
  x: (p: IconProps) => <Base {...p}><path d="M4 4l8 8M12 4l-8 8" /></Base>,
  alert: (p: IconProps) => <Base {...p}><path d="M8 2.2L14 13H2L8 2.2z" /><path d="M8 6.5v3M8 11.3h.01" /></Base>,
  terminal: (p: IconProps) => <Base {...p}><path d="M3 5l3 3-3 3M7.5 11H13" /></Base>,
  file: (p: IconProps) => <Base {...p}><path d="M4 2h5.2L12 4.8V14H4V2z" /><path d="M9 2v3h3" /></Base>,
  search: (p: IconProps) => <Base {...p}><circle cx="7" cy="7" r="4" /><path d="M10.2 10.2L13.5 13.5" /></Base>,
  edit: (p: IconProps) => <Base {...p}><path d="M10.8 2.6l2.6 2.6L5.5 13H3v-2.5l7.8-7.9z" /></Base>,
  brain: (p: IconProps) => <Base {...p}><path d="M6 3.5a2 2 0 0 0-2 2v.4a2 2 0 0 0-.8 3.6A2 2 0 0 0 5 12.5h1V3.5z" /><path d="M10 3.5a2 2 0 0 1 2 2v.4a2 2 0 0 1 .8 3.6 2 2 0 0 1-1.8 3h-1V3.5z" /></Base>,
  globe: (p: IconProps) => <Base {...p}><circle cx="8" cy="8" r="5.5" /><path d="M2.8 8h10.4M8 2.5c1.8 1.6 1.8 9.4 0 11M8 2.5c-1.8 1.6-1.8 9.4 0 11" /></Base>,
  git: (p: IconProps) => <Base {...p}><circle cx="5" cy="4" r="1.4" /><circle cx="5" cy="12" r="1.4" /><circle cx="11" cy="6" r="1.4" /><path d="M5 5.4v5.2M11 7.4c0 2.1-3.5 1.9-5.2 3.2" /></Base>,
  key: (p: IconProps) => <Base {...p}><circle cx="5.5" cy="8" r="2.5" /><path d="M8 8h5.5M11.5 8v2.2M13.5 8v1.5" /></Base>,
  undo: (p: IconProps) => <Base {...p}><path d="M5 4L2.5 6.5 5 9" /><path d="M2.5 6.5h6.5a3.5 3.5 0 1 1 0 7H7" /></Base>,
  copy: (p: IconProps) => <Base {...p}><rect x="5" y="5" width="8" height="8" rx="1" /><path d="M3 10.5V3.5A1 1 0 0 1 4 2.5h7" /></Base>,
  trash: (p: IconProps) => <Base {...p}><path d="M3 4.5h10M6 4.5V3h4v1.5M4.5 4.5l.6 9h5.8l.6-9" /></Base>,
  tool: (p: IconProps) => <Base {...p}><path d="M10.5 3.2a3 3 0 0 0-3.7 3.8l-4 4 1.8 1.8 4-4a3 3 0 0 0 3.8-3.7l-1.9 1.9-1.9-1.9 1.9-1.9z" /></Base>,
  listTodo: (p: IconProps) => <Base {...p}><path d="M7 4.5h6M7 8h6M7 11.5h6" /><path d="M3 4.5l1 1 1.5-1.5M3 8l1 1 1.5-1.5M3 11.5l1 1 1.5-1.5" /></Base>,
  info: (p: IconProps) => <Base {...p}><circle cx="8" cy="8" r="5.5" /><path d="M8 7.2v3.6M8 5.2h.01" /></Base>,
  dockLeft: (p: IconProps) => <Base {...p}><rect x="2" y="3" width="12" height="10" rx="1" /><path d="M6 3v10" /></Base>,
  dockRight: (p: IconProps) => <Base {...p}><rect x="2" y="3" width="12" height="10" rx="1" /><path d="M10 3v10" /></Base>,
  spinner: (p: IconProps) => (
    <Base {...p} className={`mono-ai-spin ${p.className || ''}`}>
      <circle cx="8" cy="8" r="5.5" strokeOpacity="0.22" />
      <path d="M13.5 8A5.5 5.5 0 0 0 8 2.5" />
    </Base>
  ),
};

export function ToolKindIcon({ name }: { name: string }) {
  const n = name.toLowerCase();
  if (n.includes('terminal') || n === 'run_command') return <AiIcon.terminal size={12} />;
  if (n.includes('search')) return <AiIcon.search size={12} />;
  if (n.includes('read') || n.includes('list_dir')) return <AiIcon.file size={12} />;
  if (n.includes('patch') || n.includes('edit') || n.includes('write')) return <AiIcon.edit size={12} />;
  if (n.includes('web')) return <AiIcon.globe size={12} />;
  if (n.includes('git')) return <AiIcon.git size={12} />;
  if (n.includes('plan') || n.includes('todo')) return <AiIcon.listTodo size={12} />;
  return <AiIcon.tool size={12} />;
}
