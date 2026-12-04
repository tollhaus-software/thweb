import React, { useState, useMemo, useRef, useEffect, useLayoutEffect, useCallback } from 'react';
import { Stage, Layer, Group, Text, Line, Circle, Rect } from 'react-konva';
import type Konva from 'konva';
import { RotateCcw, Minus, Plus, Pencil, User } from 'lucide-react';
import type { Family, Child } from '../../types/family';
import { useIsMobile } from '../../hooks/useIsMobile';
import { t, formatDisplayDate } from '../../utils/i18n';
import './OccupancyVisualTab.css';
import {
  getDefaultOccupancyTimespan,
  computeOccupancyChildren,
  computeOccupancyChartLayout,
  computeVisibleInlineLabels,
  getOccupancyGroupLabel,
  CORE_MONTH_AREA_WIDTH,
  TRANSITION_AREA_WIDTH,
  CHILD_LINE_DISTANCE,
  GROUP_PADDING_Y,
  GROUP_VERTICAL_GAP,
  CHART_START_X,
  CHART_START_Y,
  START_END_INDICATOR_RADIUS,
  INLINE_LABEL_FONT_SIZE,
  MIN_ZOOM,
  MAX_ZOOM,
  DEFAULT_ZOOM,
  BASE_VISUAL_SCALE,
  ZOOM_PRESETS,
  AXIS_LEFT_WIDTH,
  AXIS_TOP_HEIGHT,
  CONTENT_PADDING_X,
  CONTENT_PADDING_Y,
  SCROLLBAR_SIZE,
  SCROLLBAR_TRACK_PADDING,
  KEYBOARD_SCROLL_STEP,
  clampZoom,
  getNextZoomLevel,
  clampPan,
  computeZoomAroundPoint,
  computeTwoFingerTransform,
  computeScrollbarMetrics,
  computePanFromThumbOffset,
  computeKeyboardScrollPan,
  formatChildHoverTitle,
  subtractHorizontalCutouts,
  findClosestMonthKey,
  type Point2D,
  type ContentBounds,
  type ViewportTransform,
  type VisibleWorldRect,
  type OccupancyVisualPinnedState,
  type OccupancyVisualSnapshot,
} from '../../utils/occupancy';

export interface OccupancyVisualTabProps {
  families: Family[];
  loading?: boolean;
  canWriteChildren?: boolean;
  onOpenManageGroupChanges?: (
    child: Child,
    anchor: HTMLElement | string,
    defaultNewDate?: string
  ) => void;
  onOpenChildMasterData?: (child: Child, snapshot: OccupancyVisualSnapshot) => void;
  initialState?: OccupancyVisualSnapshot | null;
  isGroupEditorOpen?: boolean;
}

type HoveredInfo = OccupancyVisualPinnedState;

interface CanvasPalette {
  surfaceBg: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  bandBg: string;
  bandBorder: string;
  coreColHighlight: string;
  hoveredColHighlight: string;
  hoveredHeaderBg: string;
  hoveredHeaderText: string;
  headerDivider: string;
  yearDivider: string;
}

function readCanvasPalette(): CanvasPalette {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return {
      surfaceBg: '#ffffff',
      textPrimary: '#0f172a',
      textSecondary: '#475569',
      textMuted: '#64748b',
      bandBg: '#f8fafc',
      bandBorder: '#e2e8f0',
      coreColHighlight: 'rgba(148, 163, 184, 0.08)',
      hoveredColHighlight: 'rgba(37, 99, 235, 0.12)',
      hoveredHeaderBg: 'rgba(37, 99, 235, 0.14)',
      hoveredHeaderText: '#2563eb',
      headerDivider: '#cbd5e1',
      yearDivider: '#cbd5e1',
    };
  }
  const styles = getComputedStyle(document.documentElement);
  const isDark =
    document.documentElement.getAttribute('data-theme') === 'dark' ||
    (document.documentElement.getAttribute('data-theme') !== 'light' &&
      window.matchMedia &&
      window.matchMedia('(prefers-color-scheme: dark)').matches);

  const getVar = (name: string, fallback: string) =>
    styles.getPropertyValue(name).trim() || fallback;

  return {
    surfaceBg: getVar('--bg-surface', isDark ? '#0f172a' : '#ffffff'),
    textPrimary: getVar('--text-h', isDark ? '#f1f5f9' : '#0f172a'),
    textSecondary: getVar('--text-secondary', isDark ? '#cbd5e1' : '#475569'),
    textMuted: getVar('--text-muted', isDark ? '#94a3b8' : '#64748b'),
    bandBg: isDark ? 'rgba(30, 41, 59, 0.65)' : '#f8fafc',
    bandBorder: getVar('--border', isDark ? '#334155' : '#e2e8f0'),
    coreColHighlight: isDark ? 'rgba(148, 163, 184, 0.09)' : 'rgba(148, 163, 184, 0.08)',
    hoveredColHighlight: isDark ? 'rgba(138, 180, 248, 0.16)' : 'rgba(37, 99, 235, 0.12)',
    hoveredHeaderBg: isDark ? 'rgba(138, 180, 248, 0.18)' : 'rgba(37, 99, 235, 0.14)',
    hoveredHeaderText: getVar('--primary', isDark ? '#8ab4f8' : '#2563eb'),
    headerDivider: getVar('--border', isDark ? '#334155' : '#cbd5e1'),
    yearDivider: getVar('--border-strong', isDark ? '#475569' : '#cbd5e1'),
  };
}

export const OccupancyVisualTab: React.FC<OccupancyVisualTabProps> = ({
  families,
  loading = false,
  canWriteChildren = false,
  onOpenManageGroupChanges,
  onOpenChildMasterData,
  initialState = null,
  isGroupEditorOpen = false,
}) => {
  const isMobile = useIsMobile();
  const defaultSpan = useMemo(() => getDefaultOccupancyTimespan(), []);

  const [startYear, setStartYear] = useState<number>(
    () => initialState?.startYear ?? defaultSpan.startYear
  );
  const [startMonth, setStartMonth] = useState<string>(
    () => initialState?.startMonth ?? defaultSpan.startMonth
  );
  const [endYear, setEndYear] = useState<number>(
    () => initialState?.endYear ?? defaultSpan.endYear
  );
  const [endMonth, setEndMonth] = useState<string>(
    () => initialState?.endMonth ?? defaultSpan.endMonth
  );

  const canvasContainerRef = useRef<HTMLDivElement>(null);
  const layerRef = useRef<Konva.Layer>(null);
  const hitGraphNeedsSyncRef = useRef<boolean>(false);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const [containerSize, setContainerSize] = useState<{ width: number; height: number }>({
    width: 900,
    height: 460,
  });
  const [hovered, setHovered] = useState<HoveredInfo | null>(null);
  const [pinned, setPinned] = useState<HoveredInfo | null>(() => initialState?.pinned ?? null);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [isHoveringShape, setIsHoveringShape] = useState<boolean>(false);
  const [palette, setPalette] = useState<CanvasPalette>(() => readCanvasPalette());

  const [viewport, setViewport] = useState<ViewportTransform>(
    () =>
      initialState?.viewport ?? {
        zoom: DEFAULT_ZOOM,
        pan: { x: 0, y: 0 },
      }
  );
  const viewportRef = useRef<ViewportTransform>(viewport);
  useLayoutEffect(() => {
    viewportRef.current = viewport;
  }, [viewport]);

  const appliedInitialStateRef = useRef<OccupancyVisualSnapshot | null>(initialState);
  useEffect(() => {
    if (initialState && initialState !== appliedInitialStateRef.current) {
      appliedInitialStateRef.current = initialState;
      setStartYear(initialState.startYear);
      setStartMonth(initialState.startMonth);
      setEndYear(initialState.endYear);
      setEndMonth(initialState.endMonth);
      setViewport(initialState.viewport);
      setPinned(initialState.pinned);
      setHovered(null);
    }
  }, [initialState]);

  useEffect(() => {
    const updatePalette = () => setPalette(readCanvasPalette());
    updatePalette();

    const observer =
      typeof MutationObserver !== 'undefined'
        ? new MutationObserver(updatePalette)
        : null;
    if (observer && typeof document !== 'undefined') {
      observer.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-theme'],
      });
    }
    return () => observer?.disconnect();
  }, []);

  useEffect(() => {
    const el = canvasContainerRef.current;
    if (!el) return;

    const updateSize = () => {
      const nextWidth = el.clientWidth;
      const nextHeight = el.clientHeight;
      if (nextWidth > 0 || nextHeight > 0) {
        setContainerSize((prev) => {
          const w = nextWidth > 0 ? nextWidth : prev.width;
          const h = nextHeight > 0 ? nextHeight : prev.height;
          if (w === prev.width && h === prev.height) return prev;
          return { width: w, height: h };
        });
      }
    };
    updateSize();

    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(() => {
        updateSize();
      });
      observer.observe(el);
      return () => observer.disconnect();
    } else {
      window.addEventListener('resize', updateSize);
      return () => window.removeEventListener('resize', updateSize);
    }
  }, []);

  const isGroupEditorOpenRef = useRef<boolean>(isGroupEditorOpen);
  useEffect(() => {
    isGroupEditorOpenRef.current = isGroupEditorOpen;
  }, [isGroupEditorOpen]);

  const childById = useMemo(() => {
    const map = new Map<string, Child>();
    for (const fam of families) {
      for (const ch of fam.children || []) {
        map.set(ch.id, ch);
      }
    }
    return map;
  }, [families]);

  const selectableYears = useMemo(() => {
    const currentYear = new Date().getFullYear();
    let minYear = Math.min(currentYear - 5, startYear, endYear);
    let maxYear = Math.max(2030, currentYear + 5, startYear, endYear);

    for (const fam of families) {
      for (const ch of fam.children || []) {
        for (const gc of ch.group_changes || []) {
          const y = parseInt((gc.change_date || '').slice(0, 4), 10);
          if (!isNaN(y) && y > 1990 && y < 2100) {
            if (y < minYear) minYear = y;
            if (y > maxYear) maxYear = y;
          }
        }
      }
    }

    const years: number[] = [];
    for (let y = minYear; y <= maxYear; y++) {
      years.push(y);
    }
    return years;
  }, [families, startYear, endYear]);

  const startMonthStr = `${startYear}-${startMonth}`;
  const endMonthStr = `${endYear}-${endMonth}`;
  const isRangeInvalid = startMonthStr > endMonthStr;

  const entries = useMemo(
    () => computeOccupancyChildren(families, startMonthStr, endMonthStr),
    [families, startMonthStr, endMonthStr]
  );

  const layout = useMemo(
    () => computeOccupancyChartLayout(families, startMonthStr, endMonthStr),
    [families, startMonthStr, endMonthStr]
  );

  const viewportWidth = Math.max(240, containerSize.width);
  const viewportHeight = Math.max(260, containerSize.height);
  const hasChartContent = !loading && !isRangeInvalid && layout.months.length > 0;
  const showDesktopScrollbars = !isMobile && hasChartContent;
  const scrollbarRight = showDesktopScrollbars ? SCROLLBAR_SIZE : 0;
  const scrollbarBottom = showDesktopScrollbars ? SCROLLBAR_SIZE : 0;
  const stageWidth = Math.max(160, viewportWidth - scrollbarRight);
  const stageHeight = Math.max(160, viewportHeight - scrollbarBottom);
  const contentViewportWidth = Math.max(80, stageWidth - AXIS_LEFT_WIDTH);
  const contentViewportHeight = Math.max(80, stageHeight - AXIS_TOP_HEIGHT);

  const effectiveScale = viewport.zoom * BASE_VISUAL_SCALE;

  // Content origin in layout world coordinates (with small padding before first month / top band)
  const chartLeftX = layout.months.length > 0 ? layout.months[0].coreStartX : CHART_START_X;
  const chartRightX =
    layout.months.length > 0
      ? layout.months[layout.months.length - 1].coreEndX
      : CHART_START_X;
  const firstBandTopY =
    layout.groupBands.length > 0 ? layout.groupBands[0].topY : CHART_START_Y;
  const lastBandBottomY =
    layout.groupBands.length > 0
      ? layout.groupBands[layout.groupBands.length - 1].bottomY
      : CHART_START_Y;

  const contentOriginX = chartLeftX - CONTENT_PADDING_X;
  const contentOriginY = firstBandTopY - CONTENT_PADDING_Y;

  const contentBounds: ContentBounds = useMemo(
    () => ({
      relLeft: chartLeftX - contentOriginX,
      relRight: Math.max(chartLeftX, chartRightX) - contentOriginX,
      relTop: firstBandTopY - contentOriginY,
      relBottom: Math.max(firstBandTopY, lastBandBottomY) - contentOriginY,
    }),
    [chartLeftX, chartRightX, firstBandTopY, lastBandBottomY, contentOriginX, contentOriginY]
  );

  const metricsRef = useRef({
    contentBounds,
    contentViewportWidth,
    contentViewportHeight,
    hasChartContent,
  });
  useLayoutEffect(() => {
    metricsRef.current = {
      contentBounds,
      contentViewportWidth,
      contentViewportHeight,
      hasChartContent,
    };
  }, [contentBounds, contentViewportWidth, contentViewportHeight, hasChartContent]);

  const totalContentWidth = (contentBounds.relRight + CONTENT_PADDING_X) * effectiveScale;
  const totalContentHeight = (contentBounds.relBottom + CONTENT_PADDING_Y) * effectiveScale;
  const horizontalTrackInnerLength = Math.max(
    0,
    contentViewportWidth - SCROLLBAR_TRACK_PADDING * 2
  );
  const verticalTrackInnerLength = Math.max(
    0,
    contentViewportHeight - SCROLLBAR_TRACK_PADDING * 2
  );

  const hScrollbar = useMemo(
    () =>
      computeScrollbarMetrics(
        viewport.pan.x,
        contentViewportWidth,
        totalContentWidth,
        horizontalTrackInnerLength
      ),
    [viewport.pan.x, contentViewportWidth, totalContentWidth, horizontalTrackInnerLength]
  );

  const vScrollbar = useMemo(
    () =>
      computeScrollbarMetrics(
        viewport.pan.y,
        contentViewportHeight,
        totalContentHeight,
        verticalTrackInnerLength
      ),
    [viewport.pan.y, contentViewportHeight, totalContentHeight, verticalTrackInnerLength]
  );

  const [draggingScrollbarAxis, setDraggingScrollbarAxis] = useState<'x' | 'y' | null>(null);
  const scrollbarDragCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      scrollbarDragCleanupRef.current?.();
      scrollbarDragCleanupRef.current = null;
    };
  }, []);

  const startScrollbarDrag = useCallback(
    (
      axis: 'x' | 'y',
      startClientPos: number,
      startThumbOffset: number,
      maxThumbOffset: number,
      maxScroll: number
    ) => {
      scrollbarDragCleanupRef.current?.();
      setDraggingScrollbarAxis(axis);
      setHovered(null);

      const applyThumbOffset = (nextThumbOffset: number) => {
        const nextAxisPan = computePanFromThumbOffset(nextThumbOffset, maxThumbOffset, maxScroll);
        setViewport((prev) => {
          const m = metricsRef.current;
          const candidatePan =
            axis === 'x'
              ? { x: nextAxisPan, y: prev.pan.y }
              : { x: prev.pan.x, y: nextAxisPan };
          return {
            zoom: prev.zoom,
            pan: clampPan(
              candidatePan,
              prev.zoom * BASE_VISUAL_SCALE,
              m.contentBounds,
              m.contentViewportWidth,
              m.contentViewportHeight
            ),
          };
        });
      };

      const handleMouseMove = (ev: MouseEvent) => {
        const currClientPos = axis === 'x' ? ev.clientX : ev.clientY;
        const delta = currClientPos - startClientPos;
        applyThumbOffset(startThumbOffset + delta);
      };

      const cleanup = () => {
        window.removeEventListener('mousemove', handleMouseMove);
        window.removeEventListener('mouseup', handleMouseUp);
        window.removeEventListener('blur', handleMouseUp);
        scrollbarDragCleanupRef.current = null;
      };

      const handleMouseUp = () => {
        setDraggingScrollbarAxis(null);
        cleanup();
      };

      window.addEventListener('mousemove', handleMouseMove);
      window.addEventListener('mouseup', handleMouseUp);
      window.addEventListener('blur', handleMouseUp);
      scrollbarDragCleanupRef.current = cleanup;
    },
    []
  );

  const handleScrollbarThumbMouseDown = useCallback(
    (axis: 'x' | 'y') => (e: React.MouseEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      canvasContainerRef.current?.focus({ preventScroll: true });
      const sb = axis === 'x' ? hScrollbar : vScrollbar;
      if (!sb.canScroll) return;
      const startClientPos = axis === 'x' ? e.clientX : e.clientY;
      startScrollbarDrag(axis, startClientPos, sb.thumbOffset, sb.maxThumbOffset, sb.maxScroll);
    },
    [hScrollbar, vScrollbar, startScrollbarDrag]
  );

  const handleScrollbarTrackMouseDown = useCallback(
    (axis: 'x' | 'y') => (e: React.MouseEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      if (e.target !== e.currentTarget) return;
      e.preventDefault();
      e.stopPropagation();
      canvasContainerRef.current?.focus({ preventScroll: true });
      const sb = axis === 'x' ? hScrollbar : vScrollbar;
      if (!sb.canScroll) return;

      const rect = e.currentTarget.getBoundingClientRect();
      const clickPosInTrack =
        (axis === 'x' ? e.clientX - rect.left : e.clientY - rect.top) - SCROLLBAR_TRACK_PADDING;
      const targetThumbOffset = Math.min(
        sb.maxThumbOffset,
        Math.max(0, clickPosInTrack - sb.thumbSize / 2)
      );
      const nextAxisPan = computePanFromThumbOffset(
        targetThumbOffset,
        sb.maxThumbOffset,
        sb.maxScroll
      );
      setViewport((prev) => {
        const m = metricsRef.current;
        const candidatePan =
          axis === 'x'
            ? { x: nextAxisPan, y: prev.pan.y }
            : { x: prev.pan.x, y: nextAxisPan };
        return {
          zoom: prev.zoom,
          pan: clampPan(
            candidatePan,
            prev.zoom * BASE_VISUAL_SCALE,
            m.contentBounds,
            m.contentViewportWidth,
            m.contentViewportHeight
          ),
        };
      });
      setHovered(null);

      const startClientPos = axis === 'x' ? e.clientX : e.clientY;
      startScrollbarDrag(axis, startClientPos, targetThumbOffset, sb.maxThumbOffset, sb.maxScroll);
    },
    [hScrollbar, vScrollbar, startScrollbarDrag]
  );

  // Apply zoom via toolbar controls (keeps content cleanly anchored when it fits, or zooms around content viewport center)
  const applyZoomTo = useCallback((targetZoom: number, focalPoint?: Point2D) => {
    const m = metricsRef.current;
    setViewport((prev) => {
      const nextZoom = clampZoom(targetZoom);
      const prevScale = prev.zoom * BASE_VISUAL_SCALE;
      const nextScale = nextZoom * BASE_VISUAL_SCALE;

      const scaledContentW = (m.contentBounds.relRight - m.contentBounds.relLeft) * prevScale;
      const scaledContentH = (m.contentBounds.relBottom - m.contentBounds.relTop) * prevScale;
      const nextScaledRight = m.contentBounds.relRight * nextScale;
      const nextScaledBottom = m.contentBounds.relBottom * nextScale;

      const focal = focalPoint ?? {
        x: Math.min(m.contentViewportWidth / 2, scaledContentW / 2 + m.contentBounds.relLeft * prevScale),
        y: Math.min(m.contentViewportHeight / 2, scaledContentH / 2 + m.contentBounds.relTop * prevScale),
      };
      const next = computeZoomAroundPoint(prev.zoom, nextZoom, prev.pan, focal);

      let panX = next.pan.x;
      let panY = next.pan.y;
      if (!focalPoint) {
        if (nextScaledRight <= m.contentViewportWidth && Math.abs(prev.pan.x) < 1) {
          panX = 0;
        }
        if (nextScaledBottom <= m.contentViewportHeight && Math.abs(prev.pan.y) < 1) {
          panY = 0;
        }
      }

      const clampedPan = clampPan(
        { x: panX, y: panY },
        nextScale,
        m.contentBounds,
        m.contentViewportWidth,
        m.contentViewportHeight
      );
      return {
        zoom: next.zoom,
        pan: {
          x: Math.abs(clampedPan.x) < 0.5 ? 0 : clampedPan.x,
          y: Math.abs(clampedPan.y) < 0.5 ? 0 : clampedPan.y,
        },
      };
    });
    setHovered(null);
  }, []);

  const handleZoomIn = useCallback(() => {
    applyZoomTo(getNextZoomLevel(viewportRef.current.zoom, 'in'));
  }, [applyZoomTo]);

  const handleZoomOut = useCallback(() => {
    applyZoomTo(getNextZoomLevel(viewportRef.current.zoom, 'out'));
  }, [applyZoomTo]);

  const handleZoomSelect = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      const pct = parseFloat(e.target.value);
      if (!isNaN(pct) && pct > 0) {
        applyZoomTo(clampZoom(pct / 100));
      }
    },
    [applyZoomTo]
  );

  const handleResetView = useCallback(() => {
    setViewport({ zoom: DEFAULT_ZOOM, pan: { x: 0, y: 0 } });
    setHovered(null);
  }, []);

  // Native wheel (Ctrl/Meta + wheel zoom; mouse wheel & touchpad two-finger vertical/horizontal pan),
  // one-finger touch pan on blank space, and two-finger touch (pinch zoom + swipe pan)
  const lastTwoTouchesRef = useRef<[Point2D, Point2D] | null>(null);
  const singleTouchPanRef = useRef<{
    touchId: number;
    startClientX: number;
    startClientY: number;
    startPan: Point2D;
  } | null>(null);

  useEffect(() => {
    const el = canvasContainerRef.current;
    if (!el) return;

    const toContentLocalPoint = (clientX: number, clientY: number): Point2D => {
      const rect = el.getBoundingClientRect();
      return {
        x: clientX - rect.left - AXIS_LEFT_WIDTH,
        y: clientY - rect.top - AXIS_TOP_HEIGHT,
      };
    };

    const handleWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const focal = toContentLocalPoint(e.clientX, e.clientY);
        const clampedDeltaY = Math.max(-150, Math.min(150, e.deltaY));
        const factor = Math.exp(-clampedDeltaY * 0.0025);
        setViewport((prev) => {
          const next = computeZoomAroundPoint(prev.zoom, prev.zoom * factor, prev.pan, focal);
          const m = metricsRef.current;
          return {
            zoom: next.zoom,
            pan: clampPan(
              next.pan,
              next.zoom * BASE_VISUAL_SCALE,
              m.contentBounds,
              m.contentViewportWidth,
              m.contentViewportHeight
            ),
          };
        });
        setHovered(null);
        return;
      }

      // Mouse scroll wheel & laptop touchpad two-finger pan (vertical & horizontal; Shift+wheel pans horizontally)
      const m = metricsRef.current;
      let scaleX = 1;
      let scaleY = 1;
      if (e.deltaMode === WheelEvent.DOM_DELTA_LINE) {
        scaleX = 20;
        scaleY = 20;
      } else if (e.deltaMode === WheelEvent.DOM_DELTA_PAGE) {
        scaleX = m.contentViewportWidth;
        scaleY = m.contentViewportHeight;
      }

      let rawDx = e.deltaX * scaleX;
      let rawDy = e.deltaY * scaleY;
      if (e.shiftKey && rawDx === 0 && rawDy !== 0) {
        rawDx = rawDy;
        rawDy = 0;
      }

      if (rawDx === 0 && rawDy === 0) return;

      e.preventDefault();
      setViewport((prev) => {
        const currM = metricsRef.current;
        return {
          zoom: prev.zoom,
          pan: clampPan(
            { x: prev.pan.x - rawDx, y: prev.pan.y - rawDy },
            prev.zoom * BASE_VISUAL_SCALE,
            currM.contentBounds,
            currM.contentViewportWidth,
            currM.contentViewportHeight
          ),
        };
      });
      setHovered(null);
    };

    const handleTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        e.preventDefault();
        singleTouchPanRef.current = null;
        lastTwoTouchesRef.current = [
          toContentLocalPoint(e.touches[0].clientX, e.touches[0].clientY),
          toContentLocalPoint(e.touches[1].clientX, e.touches[1].clientY),
        ];
        setHovered(null);
      } else {
        lastTwoTouchesRef.current = null;
        if (
          e.touches.length !== 1 ||
          (e.target instanceof Node && tooltipRef.current?.contains(e.target))
        ) {
          singleTouchPanRef.current = null;
        }
      }
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        e.preventDefault();
        singleTouchPanRef.current = null;
        const curr0 = toContentLocalPoint(e.touches[0].clientX, e.touches[0].clientY);
        const curr1 = toContentLocalPoint(e.touches[1].clientX, e.touches[1].clientY);
        const prevTouches = lastTwoTouchesRef.current;
        lastTwoTouchesRef.current = [curr0, curr1];
        if (!prevTouches) return;

        setViewport((prev) => {
          const next = computeTwoFingerTransform(
            prevTouches[0],
            prevTouches[1],
            curr0,
            curr1,
            prev.zoom,
            prev.pan
          );
          const m = metricsRef.current;
          return {
            zoom: next.zoom,
            pan: clampPan(
              next.pan,
              next.zoom * BASE_VISUAL_SCALE,
              m.contentBounds,
              m.contentViewportWidth,
              m.contentViewportHeight
            ),
          };
        });
        setHovered(null);
      } else if (e.touches.length === 1 && singleTouchPanRef.current) {
        const pan = singleTouchPanRef.current;
        const touch =
          Array.from(e.touches).find((t) => t.identifier === pan.touchId) ?? e.touches[0];
        if (!touch) return;
        e.preventDefault();
        const dx = touch.clientX - pan.startClientX;
        const dy = touch.clientY - pan.startClientY;
        setViewport((prev) => {
          const m = metricsRef.current;
          return {
            zoom: prev.zoom,
            pan: clampPan(
              { x: pan.startPan.x + dx, y: pan.startPan.y + dy },
              prev.zoom * BASE_VISUAL_SCALE,
              m.contentBounds,
              m.contentViewportWidth,
              m.contentViewportHeight
            ),
          };
        });
        setHovered(null);
      }
    };

    const handleTouchEnd = (e: TouchEvent) => {
      if (e.type === 'touchcancel' || e.touches.length < 2) {
        lastTwoTouchesRef.current = null;
      }
      if (singleTouchPanRef.current) {
        const stillActive =
          e.type !== 'touchcancel' &&
          e.touches.length === 1 &&
          Array.from(e.touches).some(
            (t) => t.identifier === singleTouchPanRef.current?.touchId
          );
        if (!stillActive) {
          singleTouchPanRef.current = null;
        }
      }
    };

    // Ensure Konva's hit canvas reflects the latest committed React viewport/layout
    // before Konva performs hit-testing on pointerdown/mousedown/touchstart (Konva's
    // batchDraw defers drawHit to requestAnimationFrame, leaving the hit canvas stale
    // if an interaction arrives within the same frame as a pan/zoom/reset).
    const syncHitGraphBeforePointerDown = () => {
      if (hitGraphNeedsSyncRef.current && layerRef.current) {
        hitGraphNeedsSyncRef.current = false;
        layerRef.current.drawHit();
      }
    };

    el.addEventListener('pointerdown', syncHitGraphBeforePointerDown, true);
    el.addEventListener('mousedown', syncHitGraphBeforePointerDown, true);
    el.addEventListener('touchstart', syncHitGraphBeforePointerDown, true);
    el.addEventListener('wheel', handleWheel, { passive: false });
    el.addEventListener('touchstart', handleTouchStart, { passive: false });
    el.addEventListener('touchmove', handleTouchMove, { passive: false });
    el.addEventListener('touchend', handleTouchEnd);
    el.addEventListener('touchcancel', handleTouchEnd);

    return () => {
      el.removeEventListener('pointerdown', syncHitGraphBeforePointerDown, true);
      el.removeEventListener('mousedown', syncHitGraphBeforePointerDown, true);
      el.removeEventListener('touchstart', syncHitGraphBeforePointerDown, true);
      el.removeEventListener('wheel', handleWheel);
      el.removeEventListener('touchstart', handleTouchStart);
      el.removeEventListener('touchmove', handleTouchMove);
      el.removeEventListener('touchend', handleTouchEnd);
      el.removeEventListener('touchcancel', handleTouchEnd);
    };
  }, []);

  // Mouse pan when clicking on a blank area of the Konva stage and dragging
  const dragStateRef = useRef<{
    startClientX: number;
    startClientY: number;
    startPan: Point2D;
  } | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
    };
  }, []);

  const handleStageMouseDown = useCallback((e: Konva.KonvaEventObject<MouseEvent>) => {
    canvasContainerRef.current?.focus({ preventScroll: true });
    // Only pan with primary mouse button on blank canvas area (not on interactive child lines)
    if (e.evt.button !== 0) return;
    if (e.target !== e.target.getStage()) return;

    dragCleanupRef.current?.();

    dragStateRef.current = {
      startClientX: e.evt.clientX,
      startClientY: e.evt.clientY,
      startPan: viewportRef.current.pan,
    };
    setHovered(null);
    setPinned(null);
    setIsDragging(true);

    const handleMouseMove = (ev: MouseEvent) => {
      const drag = dragStateRef.current;
      if (!drag) return;
      const dx = ev.clientX - drag.startClientX;
      const dy = ev.clientY - drag.startClientY;
      setViewport((prev) => {
        const m = metricsRef.current;
        return {
          zoom: prev.zoom,
          pan: clampPan(
            { x: drag.startPan.x + dx, y: drag.startPan.y + dy },
            prev.zoom * BASE_VISUAL_SCALE,
            m.contentBounds,
            m.contentViewportWidth,
            m.contentViewportHeight
          ),
        };
      });
    };

    const cleanup = () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
      window.removeEventListener('blur', handleMouseUp);
      dragCleanupRef.current = null;
    };

    const handleMouseUp = () => {
      dragStateRef.current = null;
      setIsDragging(false);
      cleanup();
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    window.addEventListener('blur', handleMouseUp);
    dragCleanupRef.current = cleanup;
  }, []);

  const handleStageTouchStart = useCallback((e: Konva.KonvaEventObject<TouchEvent>) => {
    // Only pan with one finger on blank canvas area (not on interactive child lines)
    if (e.evt.touches.length !== 1 || e.target !== e.target.getStage()) {
      singleTouchPanRef.current = null;
      return;
    }

    const touch = e.evt.touches[0];
    singleTouchPanRef.current = {
      touchId: touch.identifier,
      startClientX: touch.clientX,
      startClientY: touch.clientY,
      startPan: viewportRef.current.pan,
    };
    setHovered(null);
    setPinned(null);
  }, []);

  const handleStageTap = useCallback((e: Konva.KonvaEventObject<TouchEvent>) => {
    if (e.target === e.target.getStage()) {
      setPinned(null);
    }
  }, []);

  // Dismiss pinned tooltip when clicking/tapping outside both the tooltip and the canvas, or pressing Escape
  useEffect(() => {
    if (!pinned) return;

    const handleOutsidePointerDown = (ev: MouseEvent | TouchEvent) => {
      const target = ev.target as Node | null;
      if (!target) return;
      if (tooltipRef.current?.contains(target)) return;
      // Keep pinned tooltip mounted while interacting with the GroupChangesPopover or its dropdowns
      const targetEl = target instanceof Element ? target : target.parentElement;
      if (
        targetEl?.closest(
          '.glass-popup, .cell-popover-bottom-sheet, .easy-edit-calendar-dropdown, .easy-edit-select-dropdown'
        )
      ) {
        return;
      }
      // Inside the canvas container, Stage/shape handlers decide whether to switch or dismiss pinned tooltip
      if (canvasContainerRef.current?.contains(target)) return;
      setPinned(null);
    };

    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape' && !isGroupEditorOpenRef.current) {
        setPinned(null);
      }
    };

    document.addEventListener('mousedown', handleOutsidePointerDown);
    document.addEventListener('touchstart', handleOutsidePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutsidePointerDown);
      document.removeEventListener('touchstart', handleOutsidePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [pinned]);

  // Keyboard arrow scrolling (ArrowLeft, ArrowRight, ArrowUp, ArrowDown; Shift+Arrow for faster step)
  useEffect(() => {
    const isEditableOrModalTarget = (target: EventTarget | null): boolean => {
      const el =
        target instanceof HTMLElement
          ? target
          : target instanceof Node
            ? target.parentElement
            : null;
      if (!el) return false;
      const tag = el.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable) {
        return true;
      }
      return Boolean(
        el.closest(
          'input, textarea, select, [contenteditable="true"], .glass-popup, .cell-popover-bottom-sheet, .modal-overlay, [role="dialog"], [role="listbox"], [role="menu"], .easy-edit-calendar-dropdown, .easy-edit-select-dropdown'
        )
      );
    };

    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.defaultPrevented) return;
      if (ev.ctrlKey || ev.altKey || ev.metaKey) return;
      if (
        ev.key !== 'ArrowLeft' &&
        ev.key !== 'ArrowRight' &&
        ev.key !== 'ArrowUp' &&
        ev.key !== 'ArrowDown'
      ) {
        return;
      }
      if (isGroupEditorOpenRef.current) return;
      if (
        document.querySelector(
          '.modal-overlay, [role="dialog"], .glass-popup, .cell-popover-bottom-sheet, .easy-edit-calendar-dropdown, .easy-edit-select-dropdown'
        )
      ) {
        return;
      }
      if (
        isEditableOrModalTarget(ev.target) ||
        isEditableOrModalTarget(document.activeElement)
      ) {
        return;
      }
      if (!metricsRef.current.hasChartContent) return;

      const step = ev.shiftKey ? KEYBOARD_SCROLL_STEP * 3 : KEYBOARD_SCROLL_STEP;
      let deltaPanX = 0;
      let deltaPanY = 0;
      if (ev.key === 'ArrowLeft') deltaPanX = step;
      else if (ev.key === 'ArrowRight') deltaPanX = -step;
      else if (ev.key === 'ArrowUp') deltaPanY = step;
      else if (ev.key === 'ArrowDown') deltaPanY = -step;

      ev.preventDefault();
      setViewport((prev) => {
        const currM = metricsRef.current;
        const nextPan = computeKeyboardScrollPan(
          prev.pan,
          { x: deltaPanX, y: deltaPanY },
          prev.zoom * BASE_VISUAL_SCALE,
          currM.contentBounds,
          currM.contentViewportWidth,
          currM.contentViewportHeight
        );
        if (
          Math.abs(nextPan.x - prev.pan.x) < 1e-6 &&
          Math.abs(nextPan.y - prev.pan.y) < 1e-6
        ) {
          return prev;
        }
        return {
          zoom: prev.zoom,
          pan: nextPan,
        };
      });
      setHovered(null);
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const resolvedPinned = useMemo<HoveredInfo | null>(() => {
    if (!pinned) return null;
    const child = childById.get(pinned.childId);
    if (!child) {
      return !loading && families.length > 0 ? null : pinned;
    }
    const matchedCore = layout.coreMonthSegments.find(
      (s) => s.childId === pinned.childId && (!pinned.monthKey || s.monthKey === pinned.monthKey)
    );
    const matchedAny =
      matchedCore || layout.coreMonthSegments.find((s) => s.childId === pinned.childId);
    const displayName = matchedAny?.displayName || (child.first_name || '').trim() || '-';
    const color = matchedAny?.color || pinned.color;
    const birthDate = child.birth_date || '';

    if (pinned.isGroupChangeTransition && pinned.fromMonthKey && pinned.toMonthKey) {
      const matchedTrans = layout.transitionSegments.find(
        (s) =>
          s.childId === pinned.childId &&
          s.fromMonthKey === pinned.fromMonthKey &&
          s.toMonthKey === pinned.toMonthKey
      );
      const title = formatChildHoverTitle(displayName, birthDate, pinned.toMonthKey);
      const lines: string[] = [];
      if (matchedTrans && matchedTrans.fromGroupId !== matchedTrans.toGroupId) {
        lines.push(`Wechsel in ${getOccupancyGroupLabel(matchedTrans.toGroupId)}`);
        if (matchedTrans.groupChangeDate) {
          lines.push(`Zum ${formatDisplayDate(matchedTrans.groupChangeDate)}`);
        }
      }
      return {
        ...pinned,
        title,
        lines,
        color: matchedTrans?.color || color,
      };
    }

    const title = pinned.monthKey
      ? formatChildHoverTitle(displayName, birthDate, pinned.monthKey)
      : displayName;
    return {
      ...pinned,
      title,
      color,
    };
  }, [pinned, childById, loading, families.length, layout.coreMonthSegments, layout.transitionSegments]);

  const activeTooltip = resolvedPinned ?? (isDragging ? null : hovered);
  const hoveredChildId = activeTooltip?.childId ?? null;
  const hoveredMonthKey = activeTooltip?.monthKey ?? null;

  const startIndicatorCount = useMemo(
    () => layout.indicators.filter((i) => i.kind === 'start').length,
    [layout.indicators]
  );
  const endIndicatorCount = useMemo(
    () => layout.indicators.filter((i) => i.kind === 'end').length,
    [layout.indicators]
  );

  const handleMouseLeaveStage = () => {
    setHovered(null);
    setIsHoveringShape(false);
  };

  // Render hovered child on top of non-hovered children for visual clarity
  const orderedTransitionSegments = useMemo(() => {
    if (!hoveredChildId) return layout.transitionSegments;
    const rest = layout.transitionSegments.filter((s) => s.childId !== hoveredChildId);
    const active = layout.transitionSegments.filter((s) => s.childId === hoveredChildId);
    return [...rest, ...active];
  }, [layout.transitionSegments, hoveredChildId]);

  const orderedCoreMonthSegments = useMemo(() => {
    if (!hoveredChildId) return layout.coreMonthSegments;
    const rest = layout.coreMonthSegments.filter((s) => s.childId !== hoveredChildId);
    const active = layout.coreMonthSegments.filter((s) => s.childId === hoveredChildId);
    return [...rest, ...active];
  }, [layout.coreMonthSegments, hoveredChildId]);

  const orderedIndicators = useMemo(() => {
    if (!hoveredChildId) return layout.indicators;
    const rest = layout.indicators.filter((i) => i.childId !== hoveredChildId);
    const active = layout.indicators.filter((i) => i.childId === hoveredChildId);
    return [...rest, ...active];
  }, [layout.indicators, hoveredChildId]);

  const visibleWorldRect = useMemo<VisibleWorldRect>(
    () => ({
      minX: contentOriginX - viewport.pan.x / effectiveScale,
      maxX: contentOriginX + (contentViewportWidth - viewport.pan.x) / effectiveScale,
      minY: contentOriginY - viewport.pan.y / effectiveScale,
      maxY: contentOriginY + (contentViewportHeight - viewport.pan.y) / effectiveScale,
    }),
    [
      contentOriginX,
      contentOriginY,
      contentViewportWidth,
      contentViewportHeight,
      viewport.pan.x,
      viewport.pan.y,
      effectiveScale,
    ]
  );

  const visibleInlineLabels = useMemo(
    () => computeVisibleInlineLabels(layout.flatRuns, layout.months, visibleWorldRect),
    [layout.flatRuns, layout.months, visibleWorldRect]
  );

  // Mark Konva's hit canvas as needing a synchronous refresh before the next
  // pointerdown/mousedown/touchstart whenever committed viewport or geometry changes.
  useLayoutEffect(() => {
    hitGraphNeedsSyncRef.current = true;
  }, [viewport, layout, stageWidth, stageHeight, visibleInlineLabels, loading, isRangeInvalid]);

  const orderedInlineLabels = useMemo(() => {
    if (!hoveredChildId) return visibleInlineLabels;
    const rest = visibleInlineLabels.filter((l) => l.childId !== hoveredChildId);
    const active = visibleInlineLabels.filter((l) => l.childId === hoveredChildId);
    return [...rest, ...active];
  }, [visibleInlineLabels, hoveredChildId]);

  // Index label cutout intervals by childId + line Y so horizontal segments break cleanly around each label
  const labelCutoutsMap = useMemo(() => {
    const map = new Map<string, Array<{ left: number; right: number }>>();
    for (const lbl of visibleInlineLabels) {
      const key = `${lbl.childId}@${lbl.y}`;
      const interval = { left: lbl.x - lbl.width / 2, right: lbl.x + lbl.width / 2 };
      const existing = map.get(key);
      if (existing) {
        existing.push(interval);
      } else {
        map.set(key, [interval]);
      }
    }
    return map;
  }, [visibleInlineLabels]);

  const zoomPercent = Math.round(viewport.zoom * 100);
  const zoomOptions = useMemo(() => {
    const presetPercents = ZOOM_PRESETS.map((z) => Math.round(z * 100));
    if (presetPercents.includes(zoomPercent)) {
      return presetPercents;
    }
    return [...presetPercents, zoomPercent].sort((a, b) => a - b);
  }, [zoomPercent]);

  const isDefaultView =
    Math.abs(viewport.zoom - DEFAULT_ZOOM) < 1e-3 &&
    Math.abs(viewport.pan.x) < 1 &&
    Math.abs(viewport.pan.y) < 1;

  const canvasCursor = isDragging ? 'grabbing' : isHoveringShape ? 'pointer' : 'grab';
  const hitStrokeWidth = Math.max(6, 8 / Math.max(effectiveScale, 0.5));

  const worldToScreenX = (wx: number) =>
    AXIS_LEFT_WIDTH + viewport.pan.x + (wx - contentOriginX) * effectiveScale;
  const worldToScreenY = (wy: number) =>
    AXIS_TOP_HEIGHT + viewport.pan.y + (wy - contentOriginY) * effectiveScale;
  const screenToWorldX = (sx: number) =>
    contentOriginX + (sx - AXIS_LEFT_WIDTH - viewport.pan.x) / effectiveScale;
  const getPointerMonthKey = (
    ev: Konva.KonvaEventObject<MouseEvent | TouchEvent>,
    fallbackMonthKey: string
  ): string => {
    const pointer = ev.target.getStage()?.getPointerPosition();
    if (!pointer) return fallbackMonthKey;
    return findClosestMonthKey(layout.months, screenToWorldX(pointer.x)) ?? fallbackMonthKey;
  };

  const tooltipScreenX = activeTooltip ? worldToScreenX(activeTooltip.x) : 0;
  const tooltipScreenY = activeTooltip ? worldToScreenY(activeTooltip.y) : 0;

  const firstMonthScreenX =
    layout.months.length > 0 ? Math.round(worldToScreenX(layout.months[0].coreStartX)) : 0;
  const firstGroupScreenY =
    layout.groupBands.length > 0 ? Math.round(worldToScreenY(layout.groupBands[0].topY)) : 0;

  return (
    <div
      className="occupancy-visual-tab"
      data-testid="occupancy-visual-tab"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '0.75rem',
        width: '100%',
        flex: 1,
        minHeight: 0,
        boxSizing: 'border-box',
      }}
    >
      {/* Top Card: Timespan & Zoom Controls */}
      <div
        className="card-table"
        style={{
          padding: '0.85rem 1.15rem',
          background: 'var(--bg-surface, #ffffff)',
          border: '1px solid var(--border, #e2e8f0)',
          borderRadius: '8px',
          width: '100%',
          boxSizing: 'border-box',
          flexShrink: 0,
        }}
      >
        <div
          className="occupancy-timespan-selector"
          data-testid="occupancy-timespan-selector"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'flex-end',
            gap: '1.5rem',
          }}
        >
          {/* Start Month */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
            <label style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
              {t('startMonth') || 'Von'}
            </label>
            <div style={{ display: 'flex', gap: '0.25rem' }}>
              <select
                data-testid="occupancy-start-month"
                aria-label={`${t('startMonth') || 'Von'} Monat`}
                value={startMonth}
                onChange={(e) => setStartMonth(e.target.value)}
                style={{
                  padding: '0.35rem',
                  border: '1px solid var(--input-border)',
                  borderRadius: '4px',
                  background: 'var(--input-bg)',
                  color: 'var(--input-text)',
                }}
              >
                {Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0')).map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
              <select
                data-testid="occupancy-start-year"
                aria-label={`${t('startMonth') || 'Von'} Jahr`}
                value={startYear}
                onChange={(e) => setStartYear(parseInt(e.target.value, 10))}
                style={{
                  padding: '0.35rem',
                  border: '1px solid var(--input-border)',
                  borderRadius: '4px',
                  background: 'var(--input-bg)',
                  color: 'var(--input-text)',
                }}
              >
                {selectableYears.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* End Month */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
            <label style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
              {t('endMonth') || 'Bis'}
            </label>
            <div style={{ display: 'flex', gap: '0.25rem' }}>
              <select
                data-testid="occupancy-end-month"
                aria-label={`${t('endMonth') || 'Bis'} Monat`}
                value={endMonth}
                onChange={(e) => setEndMonth(e.target.value)}
                style={{
                  padding: '0.35rem',
                  border: '1px solid var(--input-border)',
                  borderRadius: '4px',
                  background: 'var(--input-bg)',
                  color: 'var(--input-text)',
                }}
              >
                {Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0')).map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
              <select
                data-testid="occupancy-end-year"
                aria-label={`${t('endMonth') || 'Bis'} Jahr`}
                value={endYear}
                onChange={(e) => setEndYear(parseInt(e.target.value, 10))}
                style={{
                  padding: '0.35rem',
                  border: '1px solid var(--input-border)',
                  borderRadius: '4px',
                  background: 'var(--input-bg)',
                  color: 'var(--input-text)',
                }}
              >
                {selectableYears.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Zoom Controls */}
          <div
            data-testid="occupancy-zoom-controls"
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '0.4rem',
              marginLeft: 'auto',
            }}
          >
            <label style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
              Zoom
            </label>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
              <button
                type="button"
                data-testid="occupancy-zoom-out"
                aria-label="Verkleinern"
                title="Verkleinern (Strg + Mausrad)"
                onClick={handleZoomOut}
                disabled={viewport.zoom <= MIN_ZOOM + 1e-3}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: '30px',
                  height: '30px',
                  padding: 0,
                  border: '1px solid var(--input-border)',
                  borderRadius: '4px',
                  background: 'var(--input-bg)',
                  color: 'var(--input-text)',
                  cursor: viewport.zoom <= MIN_ZOOM + 1e-3 ? 'not-allowed' : 'pointer',
                  opacity: viewport.zoom <= MIN_ZOOM + 1e-3 ? 0.45 : 1,
                }}
              >
                <Minus size={14} />
              </button>

              <select
                data-testid="occupancy-zoom-select"
                aria-label="Zoomstufe"
                value={String(zoomPercent)}
                onChange={handleZoomSelect}
                style={{
                  height: '30px',
                  padding: '0 0.4rem',
                  border: '1px solid var(--input-border)',
                  borderRadius: '4px',
                  background: 'var(--input-bg)',
                  color: 'var(--input-text)',
                  fontSize: '0.85rem',
                  minWidth: '72px',
                }}
              >
                {zoomOptions.map((pct) => (
                  <option key={pct} value={String(pct)}>
                    {pct}%
                  </option>
                ))}
              </select>

              <button
                type="button"
                data-testid="occupancy-zoom-in"
                aria-label="Vergrößern"
                title="Vergrößern (Strg + Mausrad)"
                onClick={handleZoomIn}
                disabled={viewport.zoom >= MAX_ZOOM - 1e-3}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: '30px',
                  height: '30px',
                  padding: 0,
                  border: '1px solid var(--input-border)',
                  borderRadius: '4px',
                  background: 'var(--input-bg)',
                  color: 'var(--input-text)',
                  cursor: viewport.zoom >= MAX_ZOOM - 1e-3 ? 'not-allowed' : 'pointer',
                  opacity: viewport.zoom >= MAX_ZOOM - 1e-3 ? 0.45 : 1,
                }}
              >
                <Plus size={14} />
              </button>

              <button
                type="button"
                data-testid="occupancy-zoom-reset"
                aria-label="Ansicht zurücksetzen"
                title="100% / Ansicht zurücksetzen"
                onClick={handleResetView}
                disabled={isDefaultView}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: '30px',
                  height: '30px',
                  padding: 0,
                  marginLeft: '0.15rem',
                  border: '1px solid var(--input-border)',
                  borderRadius: '4px',
                  background: 'var(--input-bg)',
                  color: 'var(--input-text)',
                  cursor: isDefaultView ? 'not-allowed' : 'pointer',
                  opacity: isDefaultView ? 0.45 : 1,
                }}
              >
                <RotateCcw size={14} />
              </button>
            </div>
          </div>
        </div>

        {isRangeInvalid && (
          <div
            data-testid="occupancy-range-error"
            style={{
              marginTop: '0.75rem',
              color: '#dc2626',
              fontSize: '0.85rem',
              fontWeight: 500,
            }}
          >
            {t('startMonthAfterEndMonth') || 'Startmonat darf nicht nach Endmonat liegen.'}
          </div>
        )}
      </div>

      {/* Konva Vector Viewport Container (fills all available horizontal and vertical space) */}
      <div
        ref={canvasContainerRef}
        className="card-table occupancy-canvas-container"
        data-testid="occupancy-canvas-container"
        tabIndex={0}
        aria-label={t('subtabOccupancyVisual') || 'Belegung (visuell)'}
        data-months-count={layout.months.length}
        data-core-segments-count={layout.coreMonthSegments.length}
        data-transition-segments-count={layout.transitionSegments.length}
        data-start-indicators-count={startIndicatorCount}
        data-end-indicators-count={endIndicatorCount}
        data-inline-labels-count={visibleInlineLabels.length}
        data-zoom={zoomPercent}
        data-effective-scale={effectiveScale.toFixed(2)}
        data-pan-x={Math.round(viewport.pan.x)}
        data-pan-y={Math.round(viewport.pan.y)}
        data-first-month-screen-x={firstMonthScreenX}
        data-first-group-screen-y={firstGroupScreenY}
        data-hovered-month={hoveredMonthKey || ''}
        style={{
          background: 'var(--bg-surface, #ffffff)',
          border: '1px solid var(--border, #e2e8f0)',
          borderRadius: '8px',
          overflow: 'hidden',
          position: 'relative',
          width: '100%',
          flex: 1,
          minHeight: '260px',
          boxSizing: 'border-box',
          cursor: canvasCursor,
          userSelect: 'none',
          touchAction: 'none',
          overscrollBehavior: 'none',
        }}
      >
        <Stage
          width={stageWidth}
          height={stageHeight}
          onMouseDown={handleStageMouseDown}
          onTouchStart={handleStageTouchStart}
          onTap={handleStageTap}
          onMouseLeave={handleMouseLeaveStage}
        >
          <Layer ref={layerRef}>
            {loading ? (
              <Text
                x={16}
                y={20}
                text="Laden..."
                fontSize={14}
                fontFamily="Inter, system-ui, -apple-system, sans-serif"
                fill={palette.textMuted}
                listening={false}
              />
            ) : isRangeInvalid || layout.months.length === 0 ? (
              <Text
                x={16}
                y={20}
                text="Keine Kinder im ausgewählten Zeitraum."
                fontSize={14}
                fontFamily="Inter, system-ui, -apple-system, sans-serif"
                fill={palette.textMuted}
                listening={false}
              />
            ) : (
              <>
                {/* 1. Scrollable & zoomable content viewport (clipped to area right of left axis & below top axis) */}
                <Group
                  clipX={AXIS_LEFT_WIDTH}
                  clipY={AXIS_TOP_HEIGHT}
                  clipWidth={contentViewportWidth}
                  clipHeight={contentViewportHeight}
                >
                  <Group
                    x={AXIS_LEFT_WIDTH + viewport.pan.x - contentOriginX * effectiveScale}
                    y={AXIS_TOP_HEIGHT + viewport.pan.y - contentOriginY * effectiveScale}
                    scaleX={effectiveScale}
                    scaleY={effectiveScale}
                  >
                    {/* Group band backgrounds */}
                    {layout.groupBands.map((band) => (
                      <Rect
                        key={`band-bg-${band.groupId}`}
                        x={chartLeftX - 6}
                        y={band.topY}
                        width={Math.max(0, chartRightX - chartLeftX + 12)}
                        height={band.height}
                        fill={palette.bandBg}
                        stroke={palette.bandBorder}
                        strokeWidth={1}
                        cornerRadius={4}
                        listening={false}
                      />
                    ))}

                    {/* Subtle vertical core month area shading (highlighted when a child line is hovered) */}
                    {layout.months.map((col) => {
                      const isHoveredMonth = hoveredMonthKey === col.month.key;
                      return (
                        <Rect
                          key={`month-col-${col.month.key}`}
                          x={col.coreStartX}
                          y={firstBandTopY}
                          width={CORE_MONTH_AREA_WIDTH}
                          height={Math.max(0, lastBandBottomY - firstBandTopY)}
                          fill={
                            isHoveredMonth
                              ? palette.hoveredColHighlight
                              : palette.coreColHighlight
                          }
                          listening={false}
                        />
                      );
                    })}

                    {/* Subtle vertical year boundary dividers inside content area */}
                    {layout.yearSpans.slice(0, -1).map((span) => {
                      const dividerX = span.endX + TRANSITION_AREA_WIDTH / 2;
                      return (
                        <Line
                          key={`year-divider-${span.year}`}
                          points={[dividerX, firstBandTopY, dividerX, lastBandBottomY]}
                          stroke={palette.yearDivider}
                          strokeWidth={1}
                          dash={[3, 3]}
                          listening={false}
                        />
                      );
                    })}

                    {/* Empty message if no children in selected timeframe */}
                    {layout.coreMonthSegments.length === 0 && (
                      <Text
                        x={chartLeftX}
                        y={lastBandBottomY + 6}
                        text="Keine Kinder im ausgewählten Zeitraum."
                        fontSize={13}
                        fontFamily="Inter, system-ui, -apple-system, sans-serif"
                        fill={palette.textMuted}
                        listening={false}
                      />
                    )}

                    {/* Child line transition segments */}
                    {orderedTransitionSegments.flatMap((seg) => {
                      const isHovered = hoveredChildId === seg.childId;
                      const opacity = isHovered ? 1 : 0.9;
                      const isFlat = seg.y1 === seg.y2 && seg.fromGroupId === seg.toGroupId;
                      const buildInfo = (monthKey: string): HoveredInfo => {
                        const title = formatChildHoverTitle(
                          seg.displayName,
                          seg.birthDate,
                          seg.toMonthKey
                        );
                        const lines: string[] = [];
                        if (seg.fromGroupId !== seg.toGroupId) {
                          lines.push(`Wechsel in ${getOccupancyGroupLabel(seg.toGroupId)}`);
                          if (seg.groupChangeDate) {
                            lines.push(`Zum ${formatDisplayDate(seg.groupChangeDate)}`);
                          }
                        }
                        return {
                          childId: seg.childId,
                          monthKey,
                          title,
                          lines,
                          color: seg.color,
                          x: (seg.x1 + seg.x2) / 2,
                          y: (seg.y1 + seg.y2) / 2,
                          isGroupChangeTransition: seg.fromGroupId !== seg.toGroupId,
                          fromMonthKey: seg.fromMonthKey,
                          toMonthKey: seg.toMonthKey,
                        };
                      };
                      const resolveTransitionMonthKey = (
                        ev: Konva.KonvaEventObject<MouseEvent | TouchEvent>
                      ): string => {
                        const pointer = ev.target.getStage()?.getPointerPosition();
                        if (!pointer) return seg.toMonthKey;
                        const worldX = screenToWorldX(pointer.x);
                        const midX = (seg.x1 + seg.x2) / 2;
                        return worldX < midX - 1e-6 ? seg.fromMonthKey : seg.toMonthKey;
                      };
                      const handleEnter = (ev: Konva.KonvaEventObject<MouseEvent>) => {
                        if (dragStateRef.current || singleTouchPanRef.current) return;
                        setIsHoveringShape(true);
                        setHovered(buildInfo(resolveTransitionMonthKey(ev)));
                      };
                      const handleMove = (ev: Konva.KonvaEventObject<MouseEvent>) => {
                        if (dragStateRef.current || singleTouchPanRef.current) return;
                        const nextMonthKey = resolveTransitionMonthKey(ev);
                        setHovered((prev) => {
                          if (prev && prev.childId === seg.childId && prev.monthKey === nextMonthKey) {
                            return prev;
                          }
                          return buildInfo(nextMonthKey);
                        });
                      };
                      const handleLeave = () => {
                        setIsHoveringShape(false);
                        setHovered(null);
                      };
                      const handlePin = (ev: Konva.KonvaEventObject<MouseEvent | TouchEvent>) => {
                        ev.cancelBubble = true;
                        setPinned(buildInfo(resolveTransitionMonthKey(ev)));
                      };

                      if (isFlat) {
                        const cutouts = labelCutoutsMap.get(`${seg.childId}@${seg.y1}`) || [];
                        const spans = subtractHorizontalCutouts(seg.x1, seg.x2, cutouts);
                        return spans.map(([sx1, sx2], spanIdx) => (
                          <Line
                            key={`trans-${seg.childId}-${seg.fromMonthKey}-${seg.toMonthKey}-${spanIdx}`}
                            points={[sx1, seg.y1, sx2, seg.y2]}
                            stroke={seg.color}
                            strokeWidth={isHovered ? 3.5 : 2}
                            opacity={opacity}
                            shadowColor={seg.color}
                            shadowBlur={isHovered ? 6 : 0}
                            shadowOpacity={isHovered ? 0.45 : 0}
                            shadowEnabled={isHovered}
                            lineCap="round"
                            hitStrokeWidth={hitStrokeWidth}
                            onMouseEnter={handleEnter}
                            onMouseMove={handleMove}
                            onMouseLeave={handleLeave}
                            onClick={handlePin}
                            onTap={handlePin}
                          />
                        ));
                      }

                      return [
                        <Line
                          key={`trans-${seg.childId}-${seg.fromMonthKey}-${seg.toMonthKey}`}
                          points={seg.points}
                          stroke={seg.color}
                          strokeWidth={isHovered ? 3.5 : 2}
                          opacity={opacity}
                          shadowColor={seg.color}
                          shadowBlur={isHovered ? 6 : 0}
                          shadowOpacity={isHovered ? 0.45 : 0}
                          shadowEnabled={isHovered}
                          lineCap="round"
                          lineJoin="round"
                          hitStrokeWidth={hitStrokeWidth}
                          onMouseEnter={handleEnter}
                          onMouseMove={handleMove}
                          onMouseLeave={handleLeave}
                          onClick={handlePin}
                          onTap={handlePin}
                        />,
                      ];
                    })}

                    {/* Child line core month segments (interrupted cleanly around inline labels) */}
                    {orderedCoreMonthSegments.flatMap((seg) => {
                      const isHovered = hoveredChildId === seg.childId;
                      const opacity = isHovered ? 1 : 0.95;
                      const cutouts = labelCutoutsMap.get(`${seg.childId}@${seg.y}`) || [];
                      const spans = subtractHorizontalCutouts(seg.x1, seg.x2, cutouts);
                      const buildInfo = (): HoveredInfo => ({
                        childId: seg.childId,
                        monthKey: seg.monthKey,
                        title: formatChildHoverTitle(
                          seg.displayName,
                          seg.birthDate,
                          seg.monthKey
                        ),
                        lines: [],
                        color: seg.color,
                        x: (seg.x1 + seg.x2) / 2,
                        y: seg.y,
                      });
                      const handleEnter = () => {
                        if (dragStateRef.current || singleTouchPanRef.current) return;
                        setIsHoveringShape(true);
                        setHovered(buildInfo());
                      };
                      const handleLeave = () => {
                        setIsHoveringShape(false);
                        setHovered(null);
                      };
                      const handlePin = (ev: Konva.KonvaEventObject<MouseEvent | TouchEvent>) => {
                        ev.cancelBubble = true;
                        setPinned(buildInfo());
                      };
                      return spans.map(([sx1, sx2], spanIdx) => (
                        <Line
                          key={`core-${seg.childId}-${seg.monthKey}-${spanIdx}`}
                          points={[sx1, seg.y, sx2, seg.y]}
                          stroke={seg.color}
                          strokeWidth={isHovered ? 3.5 : 2}
                          opacity={opacity}
                          shadowColor={seg.color}
                          shadowBlur={isHovered ? 6 : 0}
                          shadowOpacity={isHovered ? 0.45 : 0}
                          shadowEnabled={isHovered}
                          lineCap="round"
                          hitStrokeWidth={hitStrokeWidth}
                          onMouseEnter={handleEnter}
                          onMouseLeave={handleLeave}
                          onClick={handlePin}
                          onTap={handlePin}
                        />
                      ));
                    })}

                    {/* Single viewport-aware in-line child label per visible child line (never on sloped transitions) */}
                    {orderedInlineLabels.map((lbl) => {
                      const isHovered = hoveredChildId === lbl.childId;
                      const textHeight = INLINE_LABEL_FONT_SIZE + 2;
                      const buildInfo = (monthKey: string): HoveredInfo => ({
                        childId: lbl.childId,
                        monthKey,
                        title: formatChildHoverTitle(
                          lbl.displayName,
                          lbl.birthDate,
                          monthKey
                        ),
                        lines: [],
                        color: lbl.color,
                        x: lbl.x,
                        y: lbl.y,
                      });
                      const handlePin = (ev: Konva.KonvaEventObject<MouseEvent | TouchEvent>) => {
                        ev.cancelBubble = true;
                        setPinned(buildInfo(getPointerMonthKey(ev, lbl.monthKey)));
                      };
                      return (
                        <Text
                          key={`inline-label-${lbl.childId}`}
                          x={lbl.x - lbl.width / 2}
                          y={lbl.y - textHeight / 2}
                          width={lbl.width}
                          height={textHeight}
                          align="center"
                          verticalAlign="middle"
                          text={lbl.displayName}
                          fontSize={INLINE_LABEL_FONT_SIZE}
                          fontStyle={isHovered ? 'bold' : '600'}
                          fontFamily="Inter, system-ui, -apple-system, sans-serif"
                          fill={lbl.color}
                          opacity={1}
                          shadowColor={lbl.color}
                          shadowBlur={isHovered ? 4 : 0}
                          shadowOpacity={isHovered ? 0.35 : 0}
                          shadowEnabled={isHovered}
                          onMouseEnter={(ev) => {
                            if (dragStateRef.current || singleTouchPanRef.current) return;
                            setIsHoveringShape(true);
                            setHovered(buildInfo(getPointerMonthKey(ev, lbl.monthKey)));
                          }}
                          onMouseMove={(ev) => {
                            if (dragStateRef.current || singleTouchPanRef.current) return;
                            const nextMonthKey = getPointerMonthKey(ev, lbl.monthKey);
                            setHovered((prev) => {
                              if (
                                prev &&
                                prev.childId === lbl.childId &&
                                prev.monthKey === nextMonthKey
                              ) {
                                return prev;
                              }
                              return buildInfo(nextMonthKey);
                            });
                          }}
                          onMouseLeave={() => {
                            setIsHoveringShape(false);
                            setHovered(null);
                          }}
                          onClick={handlePin}
                          onTap={handlePin}
                        />
                      );
                    })}

                    {/* Child line start/end indicators */}
                    {orderedIndicators.map((ind) => {
                      const isHovered = hoveredChildId === ind.childId;
                      const buildInfo = (): HoveredInfo => ({
                        childId: ind.childId,
                        monthKey: ind.monthKey,
                        title: formatChildHoverTitle(
                          ind.displayName,
                          ind.birthDate,
                          ind.monthKey
                        ),
                        lines: [],
                        color: ind.color,
                        x: ind.x,
                        y: ind.y,
                      });
                      const handlePin = (ev: Konva.KonvaEventObject<MouseEvent | TouchEvent>) => {
                        ev.cancelBubble = true;
                        setPinned(buildInfo());
                      };
                      return (
                        <Circle
                          key={`ind-${ind.kind}-${ind.childId}-${ind.monthKey}`}
                          x={ind.x}
                          y={ind.y}
                          radius={isHovered ? START_END_INDICATOR_RADIUS + 1.5 : START_END_INDICATOR_RADIUS}
                          fill={ind.color}
                          opacity={1}
                          shadowColor={ind.color}
                          shadowBlur={isHovered ? 6 : 0}
                          shadowOpacity={isHovered ? 0.45 : 0}
                          shadowEnabled={isHovered}
                          hitStrokeWidth={hitStrokeWidth}
                          onMouseEnter={() => {
                            if (dragStateRef.current || singleTouchPanRef.current) return;
                            setIsHoveringShape(true);
                            setHovered(buildInfo());
                          }}
                          onMouseLeave={() => {
                            setIsHoveringShape(false);
                            setHovered(null);
                          }}
                          onClick={handlePin}
                          onTap={handlePin}
                        />
                      );
                    })}
                  </Group>
                </Group>

                {/* 2. Sticky Top Axis: Years & Month numbers (moves horizontally only, fixed vertically at top) */}
                <Rect
                  x={AXIS_LEFT_WIDTH}
                  y={0}
                  width={contentViewportWidth}
                  height={AXIS_TOP_HEIGHT}
                  fill={palette.surfaceBg}
                  listening={false}
                />
                <Group
                  clipX={AXIS_LEFT_WIDTH}
                  clipY={0}
                  clipWidth={contentViewportWidth}
                  clipHeight={AXIS_TOP_HEIGHT}
                >
                  {/* Year boundary divider ticks in top header */}
                  {layout.yearSpans.slice(0, -1).map((span) => {
                    const screenX = worldToScreenX(span.endX + TRANSITION_AREA_WIDTH / 2);
                    if (screenX < AXIS_LEFT_WIDTH - 4 || screenX > stageWidth + 4) return null;
                    return (
                      <Line
                        key={`axis-year-divider-${span.year}`}
                        points={[screenX, 8, screenX, AXIS_TOP_HEIGHT]}
                        stroke={palette.yearDivider}
                        strokeWidth={1}
                        dash={[3, 3]}
                        listening={false}
                      />
                    );
                  })}

                  {/* Top Axis Layer 1: Years (stays centered within visible portion of each year span) */}
                  {layout.yearSpans.map((span) => {
                    const rawStartX = worldToScreenX(span.startX);
                    const rawEndX = worldToScreenX(span.endX);
                    if (rawEndX < AXIS_LEFT_WIDTH - 40 || rawStartX > stageWidth + 40) {
                      return null;
                    }
                    const labelWidth = 40;
                    const visStartX = Math.max(AXIS_LEFT_WIDTH, rawStartX);
                    const visEndX = Math.min(stageWidth, rawEndX);
                    const visCenterX = (visStartX + visEndX) / 2;
                    const rawSpanW = rawEndX - rawStartX;
                    const labelX =
                      rawSpanW >= labelWidth
                        ? Math.min(rawEndX - labelWidth, Math.max(rawStartX, visCenterX - labelWidth / 2))
                        : (rawStartX + rawEndX) / 2 - labelWidth / 2;
                    return (
                      <Text
                        key={`axis-year-${span.year}`}
                        x={labelX}
                        y={10}
                        width={labelWidth}
                        align="center"
                        text={String(span.year)}
                        fontSize={13}
                        fontStyle="bold"
                        fontFamily="Inter, system-ui, -apple-system, sans-serif"
                        fill={palette.textPrimary}
                        listening={false}
                      />
                    );
                  })}

                  {/* Top Axis Layer 2: Month numbers (01..12) centered over each core month area */}
                  {layout.months.map((col) => {
                    const centerX = worldToScreenX(col.coreCenterX);
                    const scaledCoreW = CORE_MONTH_AREA_WIDTH * effectiveScale;
                    const labelW = Math.max(scaledCoreW, 20);
                    if (
                      centerX + labelW / 2 < AXIS_LEFT_WIDTH ||
                      centerX - labelW / 2 > stageWidth
                    ) {
                      return null;
                    }
                    const isHoveredMonth = hoveredMonthKey === col.month.key;
                    const pillW = Math.max(scaledCoreW, 24);
                    return (
                      <React.Fragment key={`axis-month-${col.month.key}`}>
                        {isHoveredMonth && (
                          <Rect
                            x={centerX - pillW / 2}
                            y={28}
                            width={pillW}
                            height={18}
                            fill={palette.hoveredHeaderBg}
                            cornerRadius={4}
                            listening={false}
                          />
                        )}
                        <Text
                          x={centerX - labelW / 2}
                          y={31}
                          width={labelW}
                          align="center"
                          text={col.month.monthLabel}
                          fontSize={12}
                          fontStyle={isHoveredMonth ? 'bold' : 'normal'}
                          fontFamily="Inter, system-ui, -apple-system, sans-serif"
                          fill={
                            isHoveredMonth ? palette.hoveredHeaderText : palette.textSecondary
                          }
                          listening={false}
                        />
                      </React.Fragment>
                    );
                  })}
                </Group>

                {/* 3. Sticky Left Axis: Short group names (KlGr, GrGr, Hort) + per-group child line slot numbers (1..N) */}
                <Rect
                  x={0}
                  y={AXIS_TOP_HEIGHT}
                  width={AXIS_LEFT_WIDTH}
                  height={contentViewportHeight}
                  fill={palette.surfaceBg}
                  listening={false}
                />
                <Group
                  clipX={0}
                  clipY={AXIS_TOP_HEIGHT}
                  clipWidth={AXIS_LEFT_WIDTH}
                  clipHeight={contentViewportHeight}
                >
                  {/* Subtle horizontal group dividers inside left axis */}
                  {layout.groupBands.slice(0, -1).map((band) => {
                    const dividerY = worldToScreenY(band.bottomY + GROUP_VERTICAL_GAP / 2);
                    if (dividerY < AXIS_TOP_HEIGHT - 2 || dividerY > stageHeight + 2) {
                      return null;
                    }
                    return (
                      <Line
                        key={`axis-group-divider-${band.groupId}`}
                        points={[8, dividerY, AXIS_LEFT_WIDTH, dividerY]}
                        stroke={palette.bandBorder}
                        strokeWidth={1}
                        dash={[3, 3]}
                        listening={false}
                      />
                    );
                  })}

                  {layout.groupBands.map((band) => {
                    const rawTop = worldToScreenY(band.topY);
                    const rawBottom = worldToScreenY(band.bottomY);
                    if (rawBottom < AXIS_TOP_HEIGHT - 24 || rawTop > stageHeight + 24) {
                      return null;
                    }
                    const labelHeight = 20;
                    const visTop = Math.max(AXIS_TOP_HEIGHT, rawTop);
                    const visBottom = Math.min(stageHeight, rawBottom);
                    const visCenterY = (visTop + visBottom) / 2;
                    const rawBandH = rawBottom - rawTop;
                    const labelY =
                      rawBandH >= labelHeight
                        ? Math.min(rawBottom - labelHeight, Math.max(rawTop, visCenterY - labelHeight / 2))
                        : (rawTop + rawBottom) / 2 - labelHeight / 2;

                    const slotSpacingPx = CHILD_LINE_DISTANCE * effectiveScale;
                    const slotFontSize = Math.min(10, Math.max(8, Math.floor(slotSpacingPx * 0.78)));
                    const slotBoxH = slotFontSize + 2;

                    return (
                      <React.Fragment key={`axis-group-block-${band.groupId}`}>
                        <Text
                          x={6}
                          y={labelY}
                          width={44}
                          height={labelHeight}
                          align="right"
                          verticalAlign="middle"
                          text={band.shortLabel}
                          fontSize={12}
                          fontStyle="bold"
                          fontFamily="Inter, system-ui, -apple-system, sans-serif"
                          fill={palette.textPrimary}
                          listening={false}
                        />
                        {Array.from({ length: band.slotCount }, (_, slotIdx) => {
                          const slotNumber = slotIdx + 1;
                          // Avoid overlapping slot numbers when zoomed far out
                          if (slotSpacingPx < 5) {
                            if (slotNumber !== 1 && slotNumber % 5 !== 0) return null;
                          } else if (slotSpacingPx < 9.5) {
                            if (slotIdx % 2 !== 0) return null;
                          }
                          const slotScreenY = worldToScreenY(
                            band.topY + GROUP_PADDING_Y + slotIdx * CHILD_LINE_DISTANCE
                          );
                          if (
                            slotScreenY + slotBoxH / 2 < AXIS_TOP_HEIGHT ||
                            slotScreenY - slotBoxH / 2 > stageHeight
                          ) {
                            return null;
                          }
                          return (
                            <React.Fragment key={`axis-slot-${band.groupId}-${slotNumber}`}>
                              <Text
                                x={54}
                                y={slotScreenY - slotBoxH / 2}
                                width={26}
                                height={slotBoxH}
                                align="right"
                                verticalAlign="middle"
                                text={String(slotNumber)}
                                fontSize={slotFontSize}
                                fontFamily="Inter, system-ui, -apple-system, sans-serif"
                                fill={palette.textSecondary}
                                listening={false}
                              />
                              <Line
                                points={[AXIS_LEFT_WIDTH - 4, slotScreenY, AXIS_LEFT_WIDTH, slotScreenY]}
                                stroke={palette.headerDivider}
                                strokeWidth={1}
                                listening={false}
                              />
                            </React.Fragment>
                          );
                        })}
                      </React.Fragment>
                    );
                  })}
                </Group>

                {/* 4. Fixed Top-Left Corner Mask + Axis Separator Lines */}
                <Rect
                  x={0}
                  y={0}
                  width={AXIS_LEFT_WIDTH}
                  height={AXIS_TOP_HEIGHT}
                  fill={palette.surfaceBg}
                  listening={false}
                />
                <Line
                  points={[0, AXIS_TOP_HEIGHT, stageWidth, AXIS_TOP_HEIGHT]}
                  stroke={palette.headerDivider}
                  strokeWidth={1}
                  listening={false}
                />
                <Line
                  points={[AXIS_LEFT_WIDTH, 0, AXIS_LEFT_WIDTH, stageHeight]}
                  stroke={palette.headerDivider}
                  strokeWidth={1}
                  listening={false}
                />
              </>
            )}
          </Layer>
        </Stage>

        {/* Desktop Scrollbars (bottom horizontal & right vertical) */}
        {showDesktopScrollbars && (
          <>
            <div
              className="occupancy-scrollbar-corner occupancy-scrollbar-corner-tr"
              aria-hidden="true"
              style={{
                top: 0,
                right: 0,
                width: `${SCROLLBAR_SIZE}px`,
                height: `${AXIS_TOP_HEIGHT}px`,
              }}
            />
            <div
              className="occupancy-scrollbar occupancy-scrollbar-vertical"
              data-testid="occupancy-scrollbar-vertical"
              role="scrollbar"
              aria-orientation="vertical"
              aria-label="Vertikale Bildlaufleiste"
              aria-valuemin={0}
              aria-valuemax={Math.round(vScrollbar.maxScroll)}
              aria-valuenow={Math.round(vScrollbar.scrollOffset)}
              aria-disabled={!vScrollbar.canScroll}
              data-can-scroll={vScrollbar.canScroll ? 'true' : 'false'}
              onMouseEnter={() => setHovered(null)}
              onMouseDown={handleScrollbarTrackMouseDown('y')}
              style={{
                top: `${AXIS_TOP_HEIGHT}px`,
                right: 0,
                bottom: `${SCROLLBAR_SIZE}px`,
                width: `${SCROLLBAR_SIZE}px`,
              }}
            >
              {vScrollbar.canScroll && (
                <div
                  className={`occupancy-scrollbar-thumb${draggingScrollbarAxis === 'y' ? ' is-dragging' : ''}`}
                  data-testid="occupancy-scrollbar-vertical-thumb"
                  onMouseDown={handleScrollbarThumbMouseDown('y')}
                  style={{
                    top: `${SCROLLBAR_TRACK_PADDING + vScrollbar.thumbOffset}px`,
                    height: `${vScrollbar.thumbSize}px`,
                    left: `${SCROLLBAR_TRACK_PADDING}px`,
                    right: `${SCROLLBAR_TRACK_PADDING}px`,
                  }}
                />
              )}
            </div>
            <div
              className="occupancy-scrollbar-corner occupancy-scrollbar-corner-bl"
              aria-hidden="true"
              style={{
                left: 0,
                bottom: 0,
                width: `${AXIS_LEFT_WIDTH}px`,
                height: `${SCROLLBAR_SIZE}px`,
              }}
            />
            <div
              className="occupancy-scrollbar occupancy-scrollbar-horizontal"
              data-testid="occupancy-scrollbar-horizontal"
              role="scrollbar"
              aria-orientation="horizontal"
              aria-label="Horizontale Bildlaufleiste"
              aria-valuemin={0}
              aria-valuemax={Math.round(hScrollbar.maxScroll)}
              aria-valuenow={Math.round(hScrollbar.scrollOffset)}
              aria-disabled={!hScrollbar.canScroll}
              data-can-scroll={hScrollbar.canScroll ? 'true' : 'false'}
              onMouseEnter={() => setHovered(null)}
              onMouseDown={handleScrollbarTrackMouseDown('x')}
              style={{
                left: `${AXIS_LEFT_WIDTH}px`,
                bottom: 0,
                right: `${SCROLLBAR_SIZE}px`,
                height: `${SCROLLBAR_SIZE}px`,
              }}
            >
              {hScrollbar.canScroll && (
                <div
                  className={`occupancy-scrollbar-thumb${draggingScrollbarAxis === 'x' ? ' is-dragging' : ''}`}
                  data-testid="occupancy-scrollbar-horizontal-thumb"
                  onMouseDown={handleScrollbarThumbMouseDown('x')}
                  style={{
                    left: `${SCROLLBAR_TRACK_PADDING + hScrollbar.thumbOffset}px`,
                    width: `${hScrollbar.thumbSize}px`,
                    top: `${SCROLLBAR_TRACK_PADDING}px`,
                    bottom: `${SCROLLBAR_TRACK_PADDING}px`,
                  }}
                />
              )}
            </div>
            <div
              className="occupancy-scrollbar-corner occupancy-scrollbar-corner-br"
              aria-hidden="true"
              style={{
                right: 0,
                bottom: 0,
                width: `${SCROLLBAR_SIZE}px`,
                height: `${SCROLLBAR_SIZE}px`,
              }}
            />
          </>
        )}

        {/* Floating hover / pinned tooltip positioned in screen coordinates */}
        {activeTooltip && (
          <div
            ref={tooltipRef}
            data-testid="occupancy-hover-tooltip"
            data-pinned={resolvedPinned ? 'true' : 'false'}
            style={{
              position: 'absolute',
              left: `${Math.min(Math.max(tooltipScreenX + 12, AXIS_LEFT_WIDTH + 8), Math.max(AXIS_LEFT_WIDTH + 8, stageWidth - 220))}px`,
              top: `${Math.min(Math.max(tooltipScreenY - 44, AXIS_TOP_HEIGHT + 8), Math.max(AXIS_TOP_HEIGHT + 8, stageHeight - (resolvedPinned ? 144 : 54)))}px`,
              pointerEvents: resolvedPinned ? 'auto' : 'none',
              userSelect: resolvedPinned ? 'text' : 'none',
              touchAction: resolvedPinned ? 'auto' : 'none',
              cursor: resolvedPinned ? 'default' : 'auto',
              background: 'var(--bg-surface, #ffffff)',
              color: 'var(--text-h, #0f172a)',
              border: `1px solid ${resolvedPinned ? activeTooltip.color : 'var(--border, #cbd5e1)'}`,
              borderRadius: '6px',
              padding: '0.35rem 0.6rem',
              fontSize: '0.8rem',
              textAlign: 'left',
              boxShadow: resolvedPinned
                ? '0 6px 18px rgba(0, 0, 0, 0.18)'
                : '0 4px 12px rgba(0, 0, 0, 0.12)',
              zIndex: 10,
              whiteSpace: 'nowrap',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontWeight: 600 }}>
              <span
                style={{
                  display: 'inline-block',
                  width: '8px',
                  height: '8px',
                  borderRadius: '50%',
                  background: activeTooltip.color,
                  flexShrink: 0,
                }}
              />
              <span>{activeTooltip.title}</span>
            </div>
            {activeTooltip.lines.map((line, idx) => (
              <div
                key={idx}
                style={{
                  color: 'var(--text-secondary, #475569)',
                  fontSize: '0.75rem',
                  marginLeft: '14px',
                }}
              >
                {line}
              </div>
            ))}
            {resolvedPinned &&
              childById.has(resolvedPinned.childId) &&
              ((canWriteChildren && onOpenManageGroupChanges) || onOpenChildMasterData) && (
                <div
                  style={{
                    marginTop: '0.35rem',
                    paddingTop: '0.3rem',
                    borderTop: '1px solid var(--border, #e2e8f0)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.25rem',
                  }}
                >
                  {canWriteChildren && onOpenManageGroupChanges && (
                    <button
                      type="button"
                      data-testid="occupancy-edit-group-changes-btn"
                      title={t('manageGroupChanges')}
                      aria-label={t('manageGroupChanges')}
                      onClick={(e) => {
                        e.stopPropagation();
                        const child = childById.get(resolvedPinned.childId);
                        if (child) {
                          const defaultDateIso = resolvedPinned.monthKey
                            ? `${resolvedPinned.monthKey}-01`
                            : undefined;
                          onOpenManageGroupChanges(
                            child,
                            tooltipRef.current || e.currentTarget,
                            defaultDateIso
                          );
                        }
                      }}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.35rem',
                        width: '100%',
                        padding: '0.25rem 0.4rem',
                        border: '1px solid var(--border, #cbd5e1)',
                        borderRadius: '4px',
                        background: 'var(--bg-subtle, rgba(148, 163, 184, 0.1))',
                        color: 'var(--text-h, #0f172a)',
                        fontSize: '0.75rem',
                        fontWeight: 500,
                        cursor: 'pointer',
                      }}
                    >
                      <Pencil size={12} />
                      <span>{t('manageGroupChanges')}</span>
                    </button>
                  )}
                  {onOpenChildMasterData && (
                    <button
                      type="button"
                      data-testid="occupancy-open-child-master-data-btn"
                      title={t('childMasterData') || 'Stammdaten'}
                      aria-label={t('childMasterData') || 'Stammdaten'}
                      onClick={(e) => {
                        e.stopPropagation();
                        const child = childById.get(resolvedPinned.childId);
                        if (child) {
                          onOpenChildMasterData(child, {
                            startYear,
                            startMonth,
                            endYear,
                            endMonth,
                            viewport: {
                              zoom: viewportRef.current.zoom,
                              pan: { ...viewportRef.current.pan },
                            },
                            pinned: { ...resolvedPinned },
                          });
                        }
                      }}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.35rem',
                        width: '100%',
                        padding: '0.25rem 0.4rem',
                        border: '1px solid var(--border, #cbd5e1)',
                        borderRadius: '4px',
                        background: 'var(--bg-subtle, rgba(148, 163, 184, 0.1))',
                        color: 'var(--text-h, #0f172a)',
                        fontSize: '0.75rem',
                        fontWeight: 500,
                        cursor: 'pointer',
                      }}
                    >
                      <User size={12} />
                      <span>{t('childMasterData') || 'Stammdaten'}</span>
                    </button>
                  )}
                </div>
              )}
          </div>
        )}

        {/* Visually-hidden accessible mirror of the canvas entries for screen readers & DOM inspection */}
        <ul
          data-testid="occupancy-entries-list"
          aria-label={t('subtabOccupancyVisual') || 'Belegung (visuell)'}
          style={{
            position: 'absolute',
            width: '1px',
            height: '1px',
            padding: 0,
            margin: '-1px',
            overflow: 'hidden',
            clip: 'rect(0, 0, 0, 0)',
            whiteSpace: 'nowrap',
            border: 0,
          }}
        >
          {entries.map((entry) => (
            <li key={entry.childId} data-testid="occupancy-entry-item">
              {entry.displayLine}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
};

export default OccupancyVisualTab;
