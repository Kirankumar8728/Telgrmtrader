export class GestureManager {
  private static instance: GestureManager;

  private constructor() {}

  public static getInstance(): GestureManager {
    if (!GestureManager.instance) {
      GestureManager.instance = new GestureManager();
    }
    return GestureManager.instance;
  }

  private findScrollableAncestor(target: EventTarget | null, boundary: HTMLElement): HTMLElement | null {
    let node: HTMLElement | null =
      target instanceof HTMLElement
        ? target
        : target instanceof Node
          ? target.parentElement
          : null;

    while (node && node !== boundary) {
      if (node.scrollHeight > node.clientHeight + 1) {
        const style = window.getComputedStyle(node);
        const overflowY = style.overflowY;
        if (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') {
          return node;
        }
      }
      node = node.parentElement;
    }

    return null;
  }

  private isInteractiveFormControl(target: EventTarget | null): boolean {
    const el =
      target instanceof HTMLElement
        ? target
        : target instanceof Node
          ? target.parentElement
          : null;
    if (!el) return false;
    return Boolean(el.closest('input, textarea, select, option, [contenteditable="true"]'));
  }

  /**
   * Tracks a vertical swipe-down gesture on an element to trigger a callback
   */
  public registerSwipeDown(element: HTMLElement, onSwipeDown: () => void, threshold = 80): () => void {
    let startX = 0;
    let startY = 0;
    let currentY = 0;
    let active = false;
    let hasMoved = false;
    let intent: 'undecided' | 'drag' | 'scroll' = 'undecided';
    let scrollableTarget: HTMLElement | null = null;
    let startScrollTop = 0;
    let isHandleTouch = false;

    const handleTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) {
        active = false;
        return;
      }
      const touch = e.touches[0];
      startX = touch.clientX;
      startY = touch.clientY;
      currentY = startY;
      active = true;
      hasMoved = false;

      const targetEl =
        e.target instanceof HTMLElement
          ? e.target
          : e.target instanceof Node
            ? e.target.parentElement
            : null;
      isHandleTouch = Boolean(targetEl?.closest('[data-sheet-drag-handle="true"]'));

      if (!isHandleTouch && this.isInteractiveFormControl(e.target)) {
        intent = 'scroll';
        scrollableTarget = null;
        startScrollTop = 0;
        return;
      }

      scrollableTarget = isHandleTouch ? null : this.findScrollableAncestor(e.target, element);
      startScrollTop = scrollableTarget ? scrollableTarget.scrollTop : 0;

      // If the touch starts inside a scrolled list, lock to scroll for the entire gesture
      intent = !isHandleTouch && scrollableTarget && startScrollTop > 1 ? 'scroll' : 'undecided';
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (!active || e.touches.length !== 1) return;

      const touch = e.touches[0];
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;

      if (intent === 'undecided') {
        if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;

        // Horizontal swipe (e.g. category pills or sliders) should never dismiss the sheet
        if (Math.abs(dx) > Math.abs(dy)) {
          intent = 'scroll';
          return;
        }

        if (isHandleTouch) {
          intent = dy > 0 ? 'drag' : 'scroll';
        } else if (scrollableTarget) {
          // Only allow dragging the sheet from the top of a scrollable container when pulling down
          if (dy < 0 || scrollableTarget.scrollTop > 1 || startScrollTop > 1) {
            intent = 'scroll';
            return;
          }
          intent = 'drag';
        } else {
          intent = dy > 0 ? 'drag' : 'scroll';
        }
      }

      if (intent !== 'drag') return;

      currentY = touch.clientY;
      const diffY = Math.max(0, currentY - startY);
      if (diffY > 0) {
        hasMoved = true;
      }
      if (e.cancelable) {
        e.preventDefault();
      }

      element.style.transform = `translateY(${diffY}px)`;
      element.style.transition = 'none';
    };

    const handleTouchEnd = (e: TouchEvent) => {
      if (!active) return;

      const diffY = hasMoved && intent === 'drag' ? Math.max(0, currentY - startY) : 0;
      const wasDrag = intent === 'drag';
      const isCancelled = e.type === 'touchcancel';

      active = false;
      hasMoved = false;
      intent = 'undecided';
      scrollableTarget = null;
      startX = 0;
      startY = 0;
      currentY = 0;
      startScrollTop = 0;
      isHandleTouch = false;

      if (!isCancelled && wasDrag && diffY > threshold) {
        element.style.transform = '';
        element.style.transition = '';
        onSwipeDown();
      } else if (wasDrag) {
        element.style.transform = '';
        element.style.transition = 'transform 0.3s cubic-bezier(0.16, 1, 0.3, 1)';
      }
    };

    element.addEventListener('touchstart', handleTouchStart, { passive: true });
    element.addEventListener('touchmove', handleTouchMove, { passive: false });
    element.addEventListener('touchend', handleTouchEnd, { passive: true });
    element.addEventListener('touchcancel', handleTouchEnd, { passive: true });

    return () => {
      element.removeEventListener('touchstart', handleTouchStart);
      element.removeEventListener('touchmove', handleTouchMove);
      element.removeEventListener('touchend', handleTouchEnd);
      element.removeEventListener('touchcancel', handleTouchEnd);
    };
  }
}
