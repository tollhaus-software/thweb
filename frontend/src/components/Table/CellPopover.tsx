import React, { useEffect, useLayoutEffect, useRef, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { MOBILE_BREAKPOINT } from '../../constants/breakpoints';
import { useIsMobile } from '../../hooks/useIsMobile';

export interface CellPopoverProps {
  isOpen: boolean;
  onClose: () => void;
  anchorEl: HTMLElement | React.RefObject<HTMLElement | null> | string | (() => HTMLElement | null) | null;
  children: React.ReactNode;
  width?: number;
  minWidth?: number | string;
  className?: string;
  style?: React.CSSProperties;
  closeOnScrollOutOfView?: boolean;
  disableMobileBottomSheet?: boolean;
  align?: 'left' | 'right';
}

/**
 * Reusable cell popover that positions itself fixed in viewport space
 * adjacent to a table cell or trigger element (above or below, clamped to viewport).
 * Matches the exact positioning logic of Notes popover.
 * Handles window scroll/resize, outside clicks, and esc key.
 */
export const CellPopover: React.FC<CellPopoverProps> = ({
  isOpen,
  onClose,
  anchorEl,
  children,
  width = 360,
  minWidth = 300,
  className = 'glass-popup',
  style,
  closeOnScrollOutOfView = true,
  disableMobileBottomSheet = false,
  align = 'left',
}) => {
  const popupRef = useRef<HTMLDivElement>(null);

  const getTargetEl = useCallback((): HTMLElement | null => {
    if (!anchorEl) return null;
    if (typeof anchorEl === 'function') {
      return anchorEl();
    }
    if (typeof anchorEl === 'string') {
      const cleanId = anchorEl.startsWith('#') ? anchorEl.slice(1) : anchorEl;
      return document.getElementById(cleanId) || document.querySelector(anchorEl);
    }
    if ('current' in anchorEl) {
      return anchorEl.current;
    }
    if (anchorEl instanceof HTMLElement) {
      if (!anchorEl.isConnected && anchorEl.id) {
        return document.getElementById(anchorEl.id);
      }
      return anchorEl;
    }
    return null;
  }, [anchorEl]);

  const isMobileViewport = useIsMobile();
  const isBottomSheet = isMobileViewport && !disableMobileBottomSheet;

  const getPositionStyle = useCallback((): React.CSSProperties | null => {
    if (!disableMobileBottomSheet && typeof window !== 'undefined' && window.innerWidth <= MOBILE_BREAKPOINT) {
      return {
        position: 'fixed',
        left: 0,
        right: 0,
        bottom: 0,
        top: 'auto',
        width: '100%',
        maxWidth: '100%',
        maxHeight: '85vh',
        zIndex: 10000,
      };
    }

    const el = getTargetEl();
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0 && rect.top === 0 && rect.left === 0) {
      return null;
    }

    const POPUP_WIDTH = width;
    const PADDING = 8;
    const GAP = 4;

    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;

    const actualWidth = Math.min(POPUP_WIDTH, viewportWidth - 2 * PADDING);
    let left = align === 'right' ? rect.right - actualWidth : rect.left;
    if (left + actualWidth > viewportWidth - PADDING) {
      left = viewportWidth - actualWidth - PADDING;
    }
    if (left < PADDING) {
      left = PADDING;
    }

    const popupHeight = popupRef.current?.offsetHeight || 240;
    const spaceBelow = viewportHeight - rect.bottom - GAP - PADDING;
    const spaceAbove = rect.top - GAP - PADDING;

    const openBelow = spaceBelow >= popupHeight || spaceBelow >= spaceAbove;
    const maxHeight = Math.max(160, openBelow ? spaceBelow : spaceAbove);

    return {
      position: 'fixed',
      left: `${left}px`,
      width: `${actualWidth}px`,
      zIndex: 9999,
      maxHeight: `${maxHeight}px`,
      ...(openBelow
        ? { top: `${rect.bottom + GAP}px`, bottom: 'auto' }
        : { bottom: `${viewportHeight - rect.top + GAP}px`, top: 'auto' }),
    };
  }, [getTargetEl, width, disableMobileBottomSheet, align]);

  const [positionStyle, setPositionStyle] = useState<React.CSSProperties>(() => {
    return getPositionStyle() || { position: 'fixed', visibility: 'hidden' };
  });

  // Position updates on scroll / resize / open
  useLayoutEffect(() => {
    if (!isOpen) return;

    const updatePosition = () => {
      if (!disableMobileBottomSheet && typeof window !== 'undefined' && window.innerWidth <= MOBILE_BREAKPOINT) {
        const pos = getPositionStyle();
        if (pos) setPositionStyle(pos);
        return;
      }
      const el = getTargetEl();
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return;
      if (
        closeOnScrollOutOfView &&
        (rect.bottom < 0 || rect.top > window.innerHeight || rect.right < 0 || rect.left > window.innerWidth)
      ) {
        onClose();
        return;
      }
      const pos = getPositionStyle();
      if (pos) {
        setPositionStyle(pos);
      }
    };

    updatePosition();

    window.addEventListener('scroll', updatePosition, true);
    window.addEventListener('resize', updatePosition);

    return () => {
      window.removeEventListener('scroll', updatePosition, true);
      window.removeEventListener('resize', updatePosition);
    };
  }, [isOpen, getTargetEl, getPositionStyle, onClose, closeOnScrollOutOfView, disableMobileBottomSheet]);

  // Handle outside click & escape key
  useEffect(() => {
    if (!isOpen) return;

    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      // If the target element was removed/unmounted from the DOM during this event (e.g. Save button unmounting add row), ignore
      if (!target || !document.contains(target)) {
        return;
      }
      // Do not close CellPopover if the user clicked inside an easy-edit dropdown or a sibling popover on top
      if ((target as Element)?.closest?.('.easy-edit-calendar-dropdown, .easy-edit-select-dropdown, .event-detail-popover')) {
        return;
      }
      const el = getTargetEl();
      if (popupRef.current && !popupRef.current.contains(target) && (!el || !el.contains(target))) {
        onClose();
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose, getTargetEl]);

  if (!isOpen) return null;

  return createPortal(
    <>
      {isBottomSheet && (
        <div
          className="cell-popover-mobile-backdrop"
          onClick={onClose}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0, 0, 0, 0.45)',
            zIndex: 9999,
            animation: 'fadeIn 0.2s ease-out',
          }}
        />
      )}
      <div
        ref={popupRef}
        className={`${className} ${isBottomSheet ? 'cell-popover-bottom-sheet' : ''}`}
        style={{
          ...positionStyle,
          minWidth: isBottomSheet ? '100%' : minWidth,
          background: 'var(--bg-surface)',
          border: isBottomSheet ? 'none' : '1px solid var(--border)',
          borderTop: isBottomSheet ? '1px solid var(--border)' : undefined,
          borderRadius: isBottomSheet ? '16px 16px 0 0' : '8px',
          boxShadow: isBottomSheet ? '0 -8px 30px rgba(0, 0, 0, 0.25)' : 'var(--shadow)',
          boxSizing: 'border-box',
          animation: isBottomSheet ? 'slideUp 0.25s cubic-bezier(0.16, 1, 0.3, 1)' : 'fadeIn 0.15s ease-out',
          overflowY: 'auto',
          ...style,
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {isBottomSheet && (
          <div
            style={{
              width: '36px',
              height: '4px',
              borderRadius: '2px',
              backgroundColor: 'var(--border-strong, #cbd5e1)',
              margin: '8px auto 6px auto',
              flexShrink: 0,
            }}
          />
        )}
        {children}
      </div>
    </>,
    document.body
  );
};
