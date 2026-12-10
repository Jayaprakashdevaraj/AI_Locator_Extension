import { normaliseRect, type Rect } from './area-selection';
import { deepElementFromPoint, describeForLabel, elementsInArea } from './deep-dom';
import { Overlay } from './overlay';

export interface PickerCallbacks {
  onCapture: (elements: Element[], mode: 'replace' | 'append') => string[];
  onStop: (reason: 'escape' | 'page-hide') => void;
}

const SUPPRESSED_EVENTS = [
  'pointerdown',
  'mousedown',
  'pointerup',
  'mouseup',
  'click',
  'dblclick',
  'auxclick',
  'contextmenu',
] as const;
const MIN_AREA_PX = 6;

/**
 * Visual element picker. While active it captures pointer events in the capture phase so the page
 * does not react to selection clicks. stop() removes every listener and the overlay.
 */
export class Picker {
  private overlay: Overlay | null = null;
  private readonly marked = new Map<string, Element>();
  private drag: { x0: number; y0: number; rect: Rect } | null = null;
  private suppressNextClick = false;
  private frame = 0;
  private readonly listenerOptions: AddEventListenerOptions = { capture: true, passive: false };

  constructor(private readonly callbacks: PickerCallbacks) {}

  get active(): boolean {
    return this.overlay !== null;
  }

  start(): void {
    if (this.overlay) return;
    this.overlay = new Overlay();
    window.addEventListener('pointermove', this.onPointerMove, this.listenerOptions);
    for (const type of SUPPRESSED_EVENTS)
      window.addEventListener(type, this.onPointerEvent, this.listenerOptions);
    window.addEventListener('keydown', this.onKeyDown, this.listenerOptions);
    window.addEventListener('scroll', this.scheduleMarkerUpdate, { capture: true, passive: true });
    window.addEventListener('resize', this.scheduleMarkerUpdate, { passive: true });
    window.addEventListener('pagehide', this.onPageHide);
    this.scheduleMarkerUpdate();
  }

  stop(): void {
    if (!this.overlay) return;
    window.removeEventListener('pointermove', this.onPointerMove, this.listenerOptions);
    for (const type of SUPPRESSED_EVENTS)
      window.removeEventListener(type, this.onPointerEvent, this.listenerOptions);
    window.removeEventListener('keydown', this.onKeyDown, this.listenerOptions);
    window.removeEventListener('scroll', this.scheduleMarkerUpdate, { capture: true });
    window.removeEventListener('resize', this.scheduleMarkerUpdate);
    window.removeEventListener('pagehide', this.onPageHide);
    cancelAnimationFrame(this.frame);
    this.overlay.destroy();
    this.overlay = null;
    this.marked.clear();
    this.drag = null;
  }

  unmark(captureId: string): void {
    this.marked.delete(captureId);
    this.overlay?.removeMarker(captureId);
  }

  clearMarks(): void {
    this.marked.clear();
    this.overlay?.clearMarkers();
  }

  private readonly onPageHide = (): void => {
    this.stop();
    this.callbacks.onStop('page-hide');
  };

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopImmediatePropagation();
    this.stop();
    this.callbacks.onStop('escape');
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    if (!this.overlay) return;
    if (this.drag) {
      this.drag.rect = normaliseRect(this.drag.x0, this.drag.y0, event.clientX, event.clientY);
      this.overlay.showArea(this.drag.rect);
      this.overlay.hideHover();
      return;
    }
    const target = deepElementFromPoint(event.clientX, event.clientY, this.overlay.host);
    if (!target || target === document.documentElement || target === document.body) {
      this.overlay.hideHover();
      return;
    }
    this.overlay.showHover(target.getBoundingClientRect(), describeForLabel(target));
  };

  private readonly onPointerEvent = (event: Event): void => {
    if (!this.overlay || !(event instanceof MouseEvent)) return;
    // Keep the page from reacting to selection gestures.
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.button !== 0) return;

    if (event.type === 'pointerdown' && event.altKey) {
      this.drag = {
        x0: event.clientX,
        y0: event.clientY,
        rect: normaliseRect(event.clientX, event.clientY, event.clientX, event.clientY),
      };
      return;
    }
    if (event.type === 'pointerup' && this.drag) {
      const { rect } = this.drag;
      this.drag = null;
      this.overlay.hideArea();
      this.suppressNextClick = true;
      if (rect.right - rect.left >= MIN_AREA_PX && rect.bottom - rect.top >= MIN_AREA_PX) {
        const elements = elementsInArea(rect, this.overlay.host);
        if (elements.length > 0) this.capture(elements, event.shiftKey ? 'append' : 'replace');
      }
      return;
    }
    if (event.type === 'click') {
      if (this.suppressNextClick) {
        this.suppressNextClick = false;
        return;
      }
      const target = deepElementFromPoint(event.clientX, event.clientY, this.overlay.host);
      if (target && target !== document.documentElement && target !== document.body) {
        this.capture([target], event.shiftKey ? 'append' : 'replace');
      }
    }
  };

  private capture(elements: Element[], mode: 'replace' | 'append'): void {
    if (mode === 'replace') this.clearMarks();
    const ids = this.callbacks.onCapture(elements, mode);
    ids.forEach((id, i) => {
      const el = elements[i];
      if (el) this.marked.set(id, el);
    });
    this.scheduleMarkerUpdate();
  }

  private readonly scheduleMarkerUpdate = (): void => {
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => {
      if (!this.overlay) return;
      for (const [id, el] of this.marked) {
        if (el.isConnected) this.overlay.setMarker(id, el.getBoundingClientRect());
        else this.unmark(id);
      }
    });
  };
}
