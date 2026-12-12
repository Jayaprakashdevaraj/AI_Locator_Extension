import type { Rect } from './area-selection';

const STYLE = `
  :host { all: initial; }
  .layer { position: fixed; inset: 0; pointer-events: none; z-index: 2147483647; }
  .box { position: fixed; box-sizing: border-box; pointer-events: none; }
  .hover { border: 2px solid #1a73e8; background: rgba(26, 115, 232, 0.12); }
  .marker { border: 2px dashed #188038; background: rgba(24, 128, 56, 0.10); }
  .test { border: 2px solid #e37400; background: rgba(227, 116, 0, 0.18); }
  .area { border: 1px dashed #e37400; background: rgba(227, 116, 0, 0.10); }
  .label {
    position: fixed; pointer-events: none; max-width: 60vw; overflow: hidden; white-space: nowrap;
    text-overflow: ellipsis; font: 12px/1.4 system-ui, sans-serif; color: #fff;
    background: #1a73e8; padding: 2px 6px; border-radius: 3px;
  }
  .banner {
    position: fixed; top: 8px; left: 50%; transform: translateX(-50%); pointer-events: none;
    font: 12px/1.4 system-ui, sans-serif; color: #fff; background: rgba(32, 33, 36, 0.92);
    padding: 4px 10px; border-radius: 12px;
  }
  [hidden] { display: none !important; }
`;

/**
 * Highlight overlay rendered inside a CLOSED shadow root so page CSS cannot restyle it and page
 * scripts cannot reach its internals. pointer-events: none keeps it out of hit testing.
 * All text is set via textContent (never innerHTML).
 */
export class Overlay {
  readonly host: HTMLElement;
  private readonly layer: HTMLDivElement;
  private readonly hover: HTMLDivElement;
  private readonly label: HTMLDivElement;
  private readonly area: HTMLDivElement;
  private readonly markers = new Map<string, HTMLDivElement>();

  constructor(options: { banner?: string | null } = {}) {
    this.host = document.createElement('div');
    this.host.setAttribute('data-ai-locator-overlay', '');
    const shadow = this.host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = STYLE;
    this.layer = this.div('layer');
    this.hover = this.div('box hover');
    this.label = this.div('label');
    this.area = this.div('box area');
    this.hover.hidden = true;
    this.label.hidden = true;
    this.area.hidden = true;
    this.layer.append(this.hover, this.label, this.area);
    const bannerText =
      options.banner === undefined
        ? 'AI Locator: click to select · Shift+click to add · Alt+drag for area · Esc to stop'
        : options.banner;
    if (bannerText) {
      const banner = this.div('banner');
      banner.textContent = bannerText;
      this.layer.append(banner);
    }
    shadow.append(style, this.layer);
    document.documentElement.append(this.host);
  }

  private div(className: string): HTMLDivElement {
    const el = document.createElement('div');
    el.className = className;
    return el;
  }

  private place(el: HTMLElement, r: DOMRect | Rect): void {
    const left = 'left' in r ? r.left : 0;
    const top = 'top' in r ? r.top : 0;
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    el.style.width = `${Math.max(0, r.right - left)}px`;
    el.style.height = `${Math.max(0, r.bottom - top)}px`;
  }

  showHover(rect: DOMRect, text: string): void {
    this.place(this.hover, rect);
    this.hover.hidden = false;
    this.label.textContent = text;
    this.label.style.left = `${Math.max(0, rect.left)}px`;
    this.label.style.top = `${rect.top > 24 ? rect.top - 22 : rect.bottom + 4}px`;
    this.label.hidden = false;
  }

  hideHover(): void {
    this.hover.hidden = true;
    this.label.hidden = true;
  }

  showArea(rect: Rect): void {
    this.place(this.area, rect);
    this.area.hidden = false;
  }

  hideArea(): void {
    this.area.hidden = true;
  }

  setMarker(id: string, rect: DOMRect, kind: 'marker' | 'test' = 'marker'): void {
    let marker = this.markers.get(id);
    if (!marker) {
      marker = this.div(`box ${kind}`);
      this.markers.set(id, marker);
      this.layer.append(marker);
    }
    this.place(marker, rect);
  }

  removeMarker(id: string): void {
    this.markers.get(id)?.remove();
    this.markers.delete(id);
  }

  clearMarkers(): void {
    for (const marker of this.markers.values()) marker.remove();
    this.markers.clear();
  }

  destroy(): void {
    this.host.remove();
    this.markers.clear();
  }
}
