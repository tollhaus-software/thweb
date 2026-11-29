import { useState, useEffect, useRef } from 'react';

export interface DelayedLoadingOptions {
  /**
   * How long (in ms) to wait after `isLoading` becomes true before returning `true`.
   * If loading finishes before `delayMs`, the skeleton never flashes.
   * Default: 150ms.
   */
  delayMs?: number;
  /**
   * Once the skeleton becomes visible, how long (in ms) to keep it visible at minimum
   * unless `allowImmediateExit` is true (default is true so once data arrives it renders immediately
   * without delaying content).
   * Default: 0ms.
   */
  minDisplayMs?: number;
}

/**
 * Prevents "flash of loading state" on fast network/cache responses (< 150ms).
 * When `isLoading` is true, waits `delayMs` before flipping to true.
 * When `isLoading` becomes false (data is ready), flips back to false immediately so real content
 * is never artificially delayed.
 */
export function useDelayedLoading(
  isLoading: boolean,
  options?: DelayedLoadingOptions
): boolean {
  const delayMs = options?.delayMs ?? 150;
  const minDisplayMs = options?.minDisplayMs ?? 0;

  const [showLoading, setShowLoading] = useState<boolean>(false);
  const shownAtRef = useRef<number | null>(null);

  useEffect(() => {
    if (isLoading) {
      if (delayMs <= 0) {
        shownAtRef.current = Date.now();
        setShowLoading(true);
        return;
      }
      const timer = window.setTimeout(() => {
        shownAtRef.current = Date.now();
        setShowLoading(true);
      }, delayMs);
      return () => window.clearTimeout(timer);
    } else {
      if (!showLoading) {
        return;
      }
      if (minDisplayMs > 0 && shownAtRef.current !== null) {
        const elapsed = Date.now() - shownAtRef.current;
        if (elapsed < minDisplayMs) {
          const timer = window.setTimeout(() => {
            shownAtRef.current = null;
            setShowLoading(false);
          }, minDisplayMs - elapsed);
          return () => window.clearTimeout(timer);
        }
      }
      shownAtRef.current = null;
      setShowLoading(false);
    }
  }, [isLoading, delayMs, minDisplayMs, showLoading]);

  // If loading finished and minDisplayMs is 0, immediately return false on this render pass
  if (!isLoading && minDisplayMs <= 0) {
    return false;
  }

  return showLoading;
}
