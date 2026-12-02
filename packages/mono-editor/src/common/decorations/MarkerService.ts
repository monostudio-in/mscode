import type { IMarker, IMarkerData, MarkerSeverity } from './types';
import { MarkerSeverity as Sev } from './types';
import type { DecorationRenderItem } from './types';

/**
 * Monaco MarkerService subset: setModelMarkers / getModelMarkers by owner.
 */
export class MarkerService {
  /** owner → markers */
  private byOwner = new Map<string, IMarker[]>();
  private cachedAllMarkers: IMarker[] | null = null;
  private cachedRenderItems: DecorationRenderItem[] | null = null;

  private invalidateCache(): void {
    this.cachedAllMarkers = null;
    this.cachedRenderItems = null;
  }

  setModelMarkers(owner: string, markers: IMarkerData[]): void {
    const list: IMarker[] = markers.map((m) => ({
      ...m,
      owner,
    }));
    if (list.length === 0) this.byOwner.delete(owner);
    else this.byOwner.set(owner, list);
    this.invalidateCache();
  }

  getModelMarkers(filter?: {
    owner?: string;
    take?: number;
  }): IMarker[] {
    if (!filter?.owner && filter?.take == null) {
      if (!this.cachedAllMarkers) {
        const all: IMarker[] = [];
        for (const list of this.byOwner.values()) {
          for (let i = 0; i < list.length; i++) all.push(list[i]!);
        }
        this.cachedAllMarkers = all;
      }
      return this.cachedAllMarkers;
    }
    let out: IMarker[] = [];
    if (filter?.owner) {
      out = [...(this.byOwner.get(filter.owner) ?? [])];
    } else {
      out = [...this.getModelMarkers()];
    }
    if (filter?.take != null) out = out.slice(0, filter.take);
    return out;
  }

  clear(owner?: string): void {
    if (owner) this.byOwner.delete(owner);
    else this.byOwner.clear();
    this.invalidateCache();
  }

  toRenderItems(): DecorationRenderItem[] {
    if (this.cachedRenderItems) return this.cachedRenderItems;
    const markers = this.getModelMarkers();
    if (markers.length === 0) {
      this.cachedRenderItems = [];
      return this.cachedRenderItems;
    }
    const items: DecorationRenderItem[] = new Array(markers.length);
    for (let i = 0; i < markers.length; i++) {
      const m = markers[i]!;
      const color =
        m.severity >= Sev.Error
          ? '#f14c4c'
          : m.severity >= Sev.Warning
            ? '#cca700'
            : m.severity >= Sev.Info
              ? '#3794ff'
              : '#b0b0b0';
      items[i] = {
        range: {
          startLineNumber: m.startLineNumber,
          startColumn: m.startColumn,
          endLineNumber: m.endLineNumber,
          endColumn: m.endColumn,
        },
        underline: m.severity >= Sev.Hint && m.severity < Sev.Info ? 'dots' : 'squiggle',
        color,
        background: m.severity >= Sev.Error
          ? 'rgba(241,76,76,0.18)'
          : m.severity >= Sev.Warning
            ? 'rgba(204,167,0,0.15)'
            : 'rgba(55,148,255,0.12)',
        isDiagnostic: true,
        severity: m.severity,
        tags: m.tags,
      };
    }
    this.cachedRenderItems = items;
    return items;
  }
}
