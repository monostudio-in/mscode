import {
  ContentWidgetPositionPreference,
  type IContentWidget,
  type IContentWidgetPosition,
  type IGutterDiffHunk,
} from '@monostudio/editor';
import { t } from '@/core/l10n';
import './GitGutterPeekWidget.css';

export interface GitGutterPeekCallbacks {
  onPrevHunk: () => void;
  onNextHunk: () => void;
  onStageHunk: (hunk: IGutterDiffHunk) => void | Promise<void>;
  onRevertHunk: (hunk: IGutterDiffHunk) => void;
  onOpenDiff: () => void;
  onClose: () => void;
}

/**
 * Floating Mono ContentWidget displaying an interactive hunk diff preview
 * when the user taps a Git gutter change bar.
 * Anchors ABOVE or BELOW the target line so canvas row geometry never shifts.
 */
export class GitGutterPeekWidget implements IContentWidget {
  readonly allowEditorOverflow = true;
  readonly suppressMouseDown = true;

  private readonly dom: HTMLDivElement;
  private readonly badgeEl: HTMLSpanElement;
  private readonly counterEl: HTMLSpanElement;
  private readonly prevBtn: HTMLButtonElement;
  private readonly nextBtn: HTMLButtonElement;
  private readonly stageBtn: HTMLButtonElement;
  private readonly revertBtn: HTMLButtonElement;
  private readonly diffBtn: HTMLButtonElement;
  private readonly closeBtn: HTMLButtonElement;
  private readonly bodyEl: HTMLDivElement;

  private currentHunk: IGutterDiffHunk | null = null;
  private callbacks: GitGutterPeekCallbacks;

  constructor(callbacks: GitGutterPeekCallbacks) {
    this.callbacks = callbacks;

    this.dom = document.createElement('div');
    this.dom.className = 'ms-git-peek';

    // Isolate widget pointer/wheel events from MonoEditor canvas PointerController
    const stop = (e: Event) => e.stopPropagation();
    this.dom.addEventListener('pointerdown', stop);
    this.dom.addEventListener('pointerup', stop);
    this.dom.addEventListener('click', stop);
    this.dom.addEventListener('wheel', stop, { passive: true });

    const header = document.createElement('div');
    header.className = 'ms-git-peek-header';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'ms-git-peek-title';

    this.badgeEl = document.createElement('span');
    this.badgeEl.className = 'ms-git-peek-badge';

    this.counterEl = document.createElement('span');

    titleWrap.appendChild(this.badgeEl);
    titleWrap.appendChild(this.counterEl);

    const actions = document.createElement('div');
    actions.className = 'ms-git-peek-actions';

    this.prevBtn = this.makeBtn('↑', t('Previous Change'), '', () => this.callbacks.onPrevHunk());
    this.nextBtn = this.makeBtn('↓', t('Next Change'), '', () => this.callbacks.onNextHunk());
    this.stageBtn = this.makeBtn(`+ ${t('Stage')}`, t('Stage Hunk'), 'ms-git-peek-btn--accent', () => {
      if (this.currentHunk) void this.callbacks.onStageHunk(this.currentHunk);
    });
    this.revertBtn = this.makeBtn(`↺ ${t('Revert')}`, t('Revert Hunk'), 'ms-git-peek-btn--danger', () => {
      if (this.currentHunk) this.callbacks.onRevertHunk(this.currentHunk);
    });
    this.diffBtn = this.makeBtn('⇄', t('Open Diff'), '', () => this.callbacks.onOpenDiff());
    this.closeBtn = this.makeBtn('×', t('Close'), '', () => this.callbacks.onClose());

    actions.append(
      this.prevBtn,
      this.nextBtn,
      this.stageBtn,
      this.revertBtn,
      this.diffBtn,
      this.closeBtn,
    );

    header.append(titleWrap, actions);

    this.bodyEl = document.createElement('div');
    this.bodyEl.className = 'ms-git-peek-body';

    this.dom.append(header, this.bodyEl);
  }

  private makeBtn(
    label: string,
    title: string,
    extraClass: string,
    onClick: () => void,
  ): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = extraClass ? `ms-git-peek-btn ${extraClass}` : 'ms-git-peek-btn';
    btn.textContent = label;
    btn.title = title;
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      onClick();
    });
    return btn;
  }

  getId(): string {
    return 'ms.git.gutterPeek';
  }

  getDomNode(): HTMLElement {
    return this.dom;
  }

  getPosition(): IContentWidgetPosition | null {
    if (!this.currentHunk) return null;
    return {
      position: {
        lineNumber: this.currentHunk.anchorLineNumber,
        column: 1,
      },
      preference: [
        ContentWidgetPositionPreference.BELOW,
        ContentWidgetPositionPreference.ABOVE,
      ],
    };
  }

  containsTarget(target: EventTarget | null): boolean {
    return target instanceof Node && this.dom.contains(target);
  }

  getHunk(): IGutterDiffHunk | null {
    return this.currentHunk;
  }

  update(params: {
    hunk: IGutterDiffHunk | null;
    totalHunks: number;
    canStage: boolean;
    canRevert: boolean;
  }): void {
    this.currentHunk = params.hunk;
    if (!params.hunk) {
      this.bodyEl.textContent = '';
      return;
    }

    const h = params.hunk;
    this.badgeEl.className = `ms-git-peek-badge ms-git-peek-badge--${h.kind}`;
    this.badgeEl.textContent =
      h.kind === 'added'
        ? t('Added')
        : h.kind === 'deleted'
          ? t('Deleted')
          : t('Modified');

    this.counterEl.textContent = `${h.index + 1} / ${params.totalHunks}`;

    const navDisabled = params.totalHunks <= 1;
    this.prevBtn.disabled = navDisabled;
    this.nextBtn.disabled = navDisabled;
    this.stageBtn.style.display = params.canStage ? '' : 'none';
    this.revertBtn.style.display = params.canRevert ? '' : 'none';

    this.bodyEl.textContent = '';

    if (h.originalLines.length === 0 && h.modifiedLines.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'ms-git-peek-empty';
      empty.textContent = t('Empty change');
      this.bodyEl.appendChild(empty);
      return;
    }

    for (const line of h.originalLines) {
      this.bodyEl.appendChild(this.createDiffRow('-', line, 'ms-git-peek-line--del'));
    }
    for (const line of h.modifiedLines) {
      this.bodyEl.appendChild(this.createDiffRow('+', line, 'ms-git-peek-line--add'));
    }
  }

  private createDiffRow(sign: string, text: string, modifierClass: string): HTMLDivElement {
    const row = document.createElement('div');
    row.className = `ms-git-peek-line ${modifierClass}`;
    const signEl = document.createElement('span');
    signEl.className = 'ms-git-peek-sign';
    signEl.textContent = sign;
    const textEl = document.createElement('span');
    textEl.textContent = text;
    row.append(signEl, textEl);
    return row;
  }
}
