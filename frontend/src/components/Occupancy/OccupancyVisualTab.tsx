import React, { useState, useMemo, useRef, useEffect } from 'react';
import { Stage, Layer, Text } from 'react-konva';
import type { Family } from '../../types/family';
import { t } from '../../utils/i18n';
import { getDefaultOccupancyTimespan, computeOccupancyChildren } from '../../utils/occupancy';

export interface OccupancyVisualTabProps {
  families: Family[];
  loading?: boolean;
}

export const OccupancyVisualTab: React.FC<OccupancyVisualTabProps> = ({
  families,
  loading = false,
}) => {
  const defaultSpan = useMemo(() => getDefaultOccupancyTimespan(), []);

  const [startYear, setStartYear] = useState<number>(defaultSpan.startYear);
  const [startMonth, setStartMonth] = useState<string>(defaultSpan.startMonth);
  const [endYear, setEndYear] = useState<number>(defaultSpan.endYear);
  const [endMonth, setEndMonth] = useState<string>(defaultSpan.endMonth);

  const canvasContainerRef = useRef<HTMLDivElement>(null);
  const [canvasWidth, setCanvasWidth] = useState<number>(900);

  useEffect(() => {
    const el = canvasContainerRef.current;
    if (!el) return;

    const updateWidth = () => {
      if (el.clientWidth > 0) {
        setCanvasWidth(el.clientWidth);
      }
    };
    updateWidth();

    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(() => {
        updateWidth();
      });
      observer.observe(el);
      return () => observer.disconnect();
    } else {
      window.addEventListener('resize', updateWidth);
      return () => window.removeEventListener('resize', updateWidth);
    }
  }, []);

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

  const rowHeight = 28;
  const paddingTop = 20;
  const paddingBottom = 20;
  const paddingLeft = 16;
  const stageHeight = Math.max(200, paddingTop + Math.max(1, entries.length) * rowHeight + paddingBottom);

  return (
    <div
      className="occupancy-visual-tab"
      data-testid="occupancy-visual-tab"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '1rem',
        padding: '1rem',
      }}
    >
      {/* Top Card: Timespan Selector */}
      <div
        className="card-table"
        style={{
          padding: '1rem 1.25rem',
          background: 'var(--bg-surface, #ffffff)',
          border: '1px solid var(--border, #e2e8f0)',
          borderRadius: '8px',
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

      {/* Konva Canvas Container */}
      <div
        ref={canvasContainerRef}
        className="card-table occupancy-canvas-container"
        data-testid="occupancy-canvas-container"
        style={{
          background: 'var(--bg-surface, #ffffff)',
          border: '1px solid var(--border, #e2e8f0)',
          borderRadius: '8px',
          overflowX: 'auto',
          position: 'relative',
        }}
      >
        <Stage width={canvasWidth} height={stageHeight}>
          <Layer>
            {loading ? (
              <Text
                x={paddingLeft}
                y={paddingTop}
                text="Laden..."
                fontSize={14}
                fontFamily="Inter, system-ui, -apple-system, sans-serif"
                fill="#64748b"
              />
            ) : entries.length === 0 ? (
              <Text
                x={paddingLeft}
                y={paddingTop}
                text="Keine Kinder im ausgewählten Zeitraum."
                fontSize={14}
                fontFamily="Inter, system-ui, -apple-system, sans-serif"
                fill="#64748b"
              />
            ) : (
              entries.map((entry, idx) => (
                <Text
                  key={entry.childId}
                  x={paddingLeft}
                  y={paddingTop + idx * rowHeight}
                  text={entry.displayLine}
                  fontSize={14}
                  fontFamily="Inter, system-ui, -apple-system, sans-serif"
                  fill="#0f172a"
                />
              ))
            )}
          </Layer>
        </Stage>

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
