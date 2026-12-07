import { computed, ref } from 'vue';
import type { SwipeDirection } from '@/types/card';

interface UseSwipeGestureOptions {
  thresholdPx?: number | (() => number);
  velocityThreshold?: number;
  exitDurationMs?: number;
  onCommit: (direction: SwipeDirection) => void;
  onTap?: () => void;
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

  function resetPosition() {
    offsetX.value = 0;
    offsetY.value = 0;
    isDragging.value = false;
    isFlyingOut.value = false;
    committedDirection.value = null;
    pointerId = null;
  }

  function flyOut(direction: SwipeDirection) {
    if (isFlyingOut.value) return;

    clearExitTimer();
    isDragging.value = false;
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

  function onPointerDown(event: PointerEvent) {
    if (isFlyingOut.value) return;
    if (event.button !== 0 && event.pointerType === 'mouse') return;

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
    if (!isDragging.value || event.pointerId !== pointerId) return;
    offsetX.value = event.clientX - startX;
    offsetY.value = event.clientY - startY;
  }

  function finishDrag(event: PointerEvent, cancelled = false) {
    if (!isDragging.value || event.pointerId !== pointerId) return;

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

    if (dominantDistance >= getThresholdPx() || (dominantDistance >= 36 && velocity >= velocityThreshold)) {
      const direction: SwipeDirection =
        absX >= absY ? (dx > 0 ? 'right' : 'left') : dy < 0 ? 'up' : 'down';
      flyOut(direction);
    } else {
      offsetX.value = 0;
      offsetY.value = 0;

      if (dominantDistance < 10 && elapsed < 380 && options.onTap) {
        const el = event.target as HTMLElement | null;
        if (!el?.closest?.('button, a, input, textarea, select, [data-no-flip]')) {
          options.onTap();
        }
      }
    }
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
    triggerSwipe,
    cleanup: clearExitTimer,
  };
}
