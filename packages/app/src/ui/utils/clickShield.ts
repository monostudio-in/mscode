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
  const swallow = (ev: Event) => {
    ev.preventDefault();
    ev.stopPropagation();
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
