import { computed, ref } from 'vue';
import type { SwipeDirection } from '@/types/card';

interface UseSwipeGestureOptions {
  thresholdPx?: number | (() => number);
  velocityThreshold?: number;
  exitDurationMs?: number;
  onCommit: (direction: SwipeDirection) => void;
  onTap?: () => void;
}

export interface ExternalDragStartOptions {
  clientX: number;
  clientY: number;
  pointerId?: number | null;
  onFinish?: () => void;
}

export function useSwipeGesture(options: UseSwipeGestureOptions) {
  const getThresholdPx = () =>
    typeof options.thresholdPx === 'function'
      ? options.thresholdPx()
      : (options.thresholdPx ?? 92);
  const velocityThreshold = options.velocityThreshold ?? 0.55;
  const exitDurationMs = options.exitDurationMs ?? 220;

  const offsetX = ref(0);
  const offsetY = ref(0);
  const isDragging = ref(false);
  const isFlyingOut = ref(false);
  const committedDirection = ref<SwipeDirection | null>(null);

  let pointerId: number | null = null;
  let startX = 0;
  let startY = 0;
  let startTime = 0;
  let exitTimer: number | null = null;

  let isExternalDrag = false;
  let externalReceivedHostMove = false;
  let externalFinishCallback: (() => void) | null = null;

  const activeDirection = computed<SwipeDirection | null>(() => {
    if (committedDirection.value) {
      return committedDirection.value;
    }
    const absX = Math.abs(offsetX.value);
    const absY = Math.abs(offsetY.value);
    if (Math.max(absX, absY) < 16) {
      return null;
    }
    if (absX >= absY) {
      return offsetX.value > 0 ? 'right' : 'left';
    }
    return offsetY.value < 0 ? 'up' : 'down';
  });

  const intentProgress = computed(() => {
    if (committedDirection.value) return 1;
    const distance = Math.max(Math.abs(offsetX.value), Math.abs(offsetY.value));
    return Math.min(1, distance / getThresholdPx());
  });

  const cardStyle = computed(() => {
    const rotate = offsetX.value * 0.042;
    const opacity = isFlyingOut.value ? 0 : 1;
    const transition = isDragging.value
      ? 'none'
      : isFlyingOut.value
        ? `transform ${exitDurationMs}ms cubic-bezier(0.22, 1, 0.36, 1), opacity ${exitDurationMs}ms ease-out`
        : 'transform 220ms cubic-bezier(0.16, 1, 0.3, 1), opacity 180ms ease-out';

    return {
      transform: `translate3d(${offsetX.value}px, ${offsetY.value}px, 0) rotate(${rotate}deg)`,
      opacity,
      transition,
    };
  });

  function clearExitTimer() {
    if (exitTimer !== null) {
      window.clearTimeout(exitTimer);
      exitTimer = null;
    }
  }

  function detachExternalWindowListeners() {
    if (typeof window === 'undefined') return;
    window.removeEventListener('pointermove', onWindowPointerMove);
    window.removeEventListener('pointerup', onWindowPointerUp);
    window.removeEventListener('pointercancel', onWindowPointerCancel);
    window.removeEventListener('blur', onWindowBlur);
  }

  function invokeExternalFinishCallback() {
    const cb = externalFinishCallback;
    externalFinishCallback = null;
    cb?.();
  }

  function resetPosition() {
    offsetX.value = 0;
    offsetY.value = 0;
    isDragging.value = false;
    isFlyingOut.value = false;
    committedDirection.value = null;
    pointerId = null;
    isExternalDrag = false;
    externalReceivedHostMove = false;
  }

  function flyOut(direction: SwipeDirection) {
    if (isFlyingOut.value) return;

    clearExitTimer();
    detachExternalWindowListeners();
    invokeExternalFinishCallback();

    isDragging.value = false;
    isExternalDrag = false;
    externalReceivedHostMove = false;
    pointerId = null;
    isFlyingOut.value = true;
    committedDirection.value = direction;

    const travelX = Math.max(window.innerWidth * 0.72, 420);
    const travelY = Math.max(window.innerHeight * 0.65, 420);

    if (direction === 'left') {
      offsetX.value = -travelX;
      offsetY.value = offsetY.value * 0.35;
    } else if (direction === 'right') {
      offsetX.value = travelX;
      offsetY.value = offsetY.value * 0.35;
    } else if (direction === 'up') {
      offsetY.value = -travelY;
      offsetX.value = offsetX.value * 0.35;
    } else {
      offsetY.value = travelY;
      offsetX.value = offsetX.value * 0.35;
    }

    exitTimer = window.setTimeout(() => {
      options.onCommit(direction);
      resetPosition();
    }, exitDurationMs);
  }

  function commitOrSnapBack(cancelled: boolean, tapTarget?: HTMLElement | null) {
    if (cancelled) {
      offsetX.value = 0;
      offsetY.value = 0;
      return;
    }

    const dx = offsetX.value;
    const dy = offsetY.value;
    const elapsed = Math.max(16, performance.now() - startTime);
    const absX = Math.abs(dx);
    const absY = Math.abs(dy);
    const dominantDistance = Math.max(absX, absY);
    const velocity = dominantDistance / elapsed;

    if (
      dominantDistance >= getThresholdPx() ||
      (dominantDistance >= 36 && velocity >= velocityThreshold)
    ) {
      const direction: SwipeDirection =
        absX >= absY ? (dx > 0 ? 'right' : 'left') : dy < 0 ? 'up' : 'down';
      flyOut(direction);
    } else {
      offsetX.value = 0;
      offsetY.value = 0;

      if (tapTarget && dominantDistance < 10 && elapsed < 380 && options.onTap) {
        if (!tapTarget.closest?.('button, a, input, textarea, select, [data-no-flip]')) {
          options.onTap();
        }
      }
    }
  }

  function finishExternalDrag(cancelled: boolean) {
    if (!isDragging.value || !isExternalDrag) return;
    detachExternalWindowListeners();
    isDragging.value = false;
    isExternalDrag = false;
    externalReceivedHostMove = false;
    pointerId = null;
    invokeExternalFinishCallback();
    commitOrSnapBack(cancelled);
  }

  function onWindowPointerMove(event: PointerEvent) {
    if (!isDragging.value || !isExternalDrag) return;
    if (pointerId !== null && event.pointerId !== pointerId) return;
    externalReceivedHostMove = true;
    offsetX.value = event.clientX - startX;
    offsetY.value = event.clientY - startY;
  }

  function onWindowPointerUp(event: PointerEvent) {
    if (!isDragging.value || !isExternalDrag) return;
    if (pointerId !== null && event.pointerId !== pointerId) return;
    finishExternalDrag(false);
  }

  function onWindowPointerCancel(event: PointerEvent) {
    if (!isDragging.value || !isExternalDrag) return;
    if (pointerId !== null && event.pointerId !== pointerId) return;
    finishExternalDrag(true);
  }

  function onWindowBlur() {
    if (!isDragging.value || !isExternalDrag) return;
    finishExternalDrag(true);
  }

  function startExternalDrag(startOpts: ExternalDragStartOptions): boolean {
    if (isFlyingOut.value) return false;

    if (isExternalDrag) {
      detachExternalWindowListeners();
      invokeExternalFinishCallback();
    }

    pointerId = typeof startOpts.pointerId === 'number' ? startOpts.pointerId : null;
    startX = startOpts.clientX;
    startY = startOpts.clientY;
    startTime = performance.now();
    offsetX.value = 0;
    offsetY.value = 0;
    isDragging.value = true;
    isExternalDrag = true;
    externalReceivedHostMove = false;
    externalFinishCallback = startOpts.onFinish ?? null;

    if (typeof window !== 'undefined') {
      window.addEventListener('pointermove', onWindowPointerMove, { passive: true });
      window.addEventListener('pointerup', onWindowPointerUp);
      window.addEventListener('pointercancel', onWindowPointerCancel);
      window.addEventListener('blur', onWindowBlur);
    }

    return true;
  }

  function moveExternalDragDelta(dx: number, dy: number, eventPointerId?: number | null) {
    if (!isDragging.value || !isExternalDrag || externalReceivedHostMove) return;
    if (pointerId !== null && typeof eventPointerId === 'number' && eventPointerId !== pointerId) {
      return;
    }
    offsetX.value = dx;
    offsetY.value = dy;
  }

  function endExternalDrag(cancelled = false, eventPointerId?: number | null) {
    if (!isDragging.value || !isExternalDrag) return;
    if (pointerId !== null && typeof eventPointerId === 'number' && eventPointerId !== pointerId) {
      return;
    }
    finishExternalDrag(cancelled);
  }

  function onPointerDown(event: PointerEvent) {
    if (isFlyingOut.value) return;
    if (event.button !== 0 && event.pointerType === 'mouse') return;

    if (isExternalDrag) {
      detachExternalWindowListeners();
      invokeExternalFinishCallback();
      isExternalDrag = false;
      externalReceivedHostMove = false;
    }

    const target = event.currentTarget as HTMLElement | null;
    if (target && target.setPointerCapture) {
      try {
        target.setPointerCapture(event.pointerId);
      } catch {
        // Ignore capture errors on synthetic pointer events.
      }
    }

    pointerId = event.pointerId;
    startX = event.clientX;
    startY = event.clientY;
    startTime = performance.now();
    isDragging.value = true;
  }

  function onPointerMove(event: PointerEvent) {
    if (!isDragging.value || isExternalDrag || event.pointerId !== pointerId) return;
    offsetX.value = event.clientX - startX;
    offsetY.value = event.clientY - startY;
  }

  function finishDrag(event: PointerEvent, cancelled = false) {
    if (!isDragging.value || isExternalDrag || event.pointerId !== pointerId) return;

    const target = event.currentTarget as HTMLElement | null;
    if (target && target.releasePointerCapture) {
      try {
        target.releasePointerCapture(event.pointerId);
      } catch {
        // Ignore release errors.
      }
    }

    isDragging.value = false;
    pointerId = null;

    commitOrSnapBack(cancelled, (event.target as HTMLElement | null) ?? null);
  }

  function onPointerUp(event: PointerEvent) {
    finishDrag(event, false);
  }

  function onPointerCancel(event: PointerEvent) {
    finishDrag(event, true);
  }

  function triggerSwipe(direction: SwipeDirection) {
    flyOut(direction);
  }

  function cleanup() {
    clearExitTimer();
    detachExternalWindowListeners();
    invokeExternalFinishCallback();
    isExternalDrag = false;
    externalReceivedHostMove = false;
  }

  return {
    offsetX,
    offsetY,
    isDragging,
    isFlyingOut,
    activeDirection,
    intentProgress,
    cardStyle,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    startExternalDrag,
    moveExternalDragDelta,
    endExternalDrag,
    triggerSwipe,
    cleanup,
  };
}
