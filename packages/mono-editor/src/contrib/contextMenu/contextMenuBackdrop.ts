export function spawnClickShield(durationMs = 260): void {
  if (typeof document === 'undefined' || !document.body) return;
  const shield = document.createElement('div');
  Object.assign(shield.style, {
    position: 'fixed',
    inset: '0',
    zIndex: '2147483647',
    background: 'transparent',
    pointerEvents: 'auto',
    touchAction: 'none',
  });
  const swallow = (e: Event) => {
    e.preventDefault();
    e.stopPropagation();
  };
  shield.addEventListener('pointerdown', swallow, true);
  shield.addEventListener('pointerup', swallow, true);
  shield.addEventListener('mousedown', swallow, true);
  shield.addEventListener('mouseup', swallow, true);
  shield.addEventListener('touchstart', swallow, { capture: true, passive: false });
  shield.addEventListener('touchend', swallow, { capture: true, passive: false });
  shield.addEventListener('click', swallow, true);
  shield.addEventListener('contextmenu', swallow, true);
  document.body.appendChild(shield);
  setTimeout(() => shield.remove(), durationMs);
}

export function createMenuBackdrop(zIndex: number, onDismiss: () => void): HTMLDivElement {
  const backdrop = document.createElement('div');
  backdrop.className = 'mono-ctx-backdrop';
  Object.assign(backdrop.style, {
    position: 'fixed',
    inset: '0',
    zIndex: String(Math.max(1, zIndex)),
    background: 'transparent',
    pointerEvents: 'auto',
    touchAction: 'none',
  });
  const dismissOutside = (e: Event) => {
    e.preventDefault();
    e.stopPropagation();
    onDismiss();
    spawnClickShield();
  };
  backdrop.addEventListener('pointerdown', dismissOutside);
  backdrop.addEventListener('mousedown', dismissOutside);
  backdrop.addEventListener('touchstart', dismissOutside, { passive: false });
  backdrop.addEventListener('contextmenu', dismissOutside);
  backdrop.addEventListener('click', dismissOutside);
  return backdrop;
}
