import React from 'react';
import { getAppConfig } from '../../config/appConfig';
import { t } from '../../utils/i18n';
import './Skeleton.css';

export interface SkeletonBlockProps {
  width?: string | number;
  height?: string | number;
  borderRadius?: string | number;
  className?: string;
  style?: React.CSSProperties;
}

export const SkeletonBlock: React.FC<SkeletonBlockProps> = ({
  width = '100%',
  height = 14,
  borderRadius,
  className = '',
  style,
}) => (
  <span
    className={`thweb-skeleton-block ${className}`}
    aria-hidden="true"
    style={{
      width: typeof width === 'number' ? `${width}px` : width,
      height: typeof height === 'number' ? `${height}px` : height,
      ...(borderRadius !== undefined
        ? { borderRadius: typeof borderRadius === 'number' ? `${borderRadius}px` : borderRadius }
        : {}),
      ...style,
    }}
  />
);

export const TopLoadingBar: React.FC<{ active: boolean }> = ({ active }) => {
  if (!active) return null;
  return (
    <div className="thweb-top-loading-bar" aria-hidden="true" data-testid="top-loading-bar">
      <div className="thweb-top-loading-bar-inner" />
    </div>
  );
};

export interface TableSkeletonBodyProps {
  columnCount: number;
  rowCount?: number;
  grouped?: boolean;
}

const SKELETON_WIDTH_PATTERNS = ['68%', '52%', '78%', '44%', '60%', '72%', '50%'];

export const TableSkeletonBody: React.FC<TableSkeletonBodyProps> = ({
  columnCount,
  rowCount = 6,
  grouped = false,
}) => {
  const safeCols = Math.max(1, columnCount);
  const rows = Array.from({ length: rowCount }, (_, i) => i);

  return (
    <tbody className="thweb-table-skeleton-tbody" aria-busy="true" data-testid="table-skeleton-body">
      {rows.map((rIdx) => {
        if (grouped && rIdx % 3 === 0) {
          return (
            <tr key={`skel-group-${rIdx}`} className="family-group-row thweb-table-skeleton-row">
              <td colSpan={safeCols}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', padding: '0.15rem 0' }}>
                  <SkeletonBlock width={140} height={16} />
                  <SkeletonBlock width={70} height={14} />
                </div>
              </td>
            </tr>
          );
        }
        return (
          <tr key={`skel-row-${rIdx}`} className="thweb-table-skeleton-row">
            {Array.from({ length: safeCols }, (_, cIdx) => {
              const w = SKELETON_WIDTH_PATTERNS[(rIdx + cIdx) % SKELETON_WIDTH_PATTERNS.length];
              return (
                <td key={`skel-cell-${rIdx}-${cIdx}`}>
                  <SkeletonBlock width={w} height={14} />
                </td>
              );
            })}
          </tr>
        );
      })}
    </tbody>
  );
};

export const MainPageFoodSkeleton: React.FC = () => (
  <div
    className="main-page-food-skeleton"
    data-testid="main-page-food-skeleton"
    style={{
      display: 'flex',
      flexDirection: 'column',
      gap: '0.65rem',
      minHeight: '84px',
      justifyContent: 'center',
      padding: '0.25rem 0',
    }}
  >
    <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
      <SkeletonBlock width={8} height={8} borderRadius="50%" />
      <SkeletonBlock width="65%" height={16} />
    </div>
    <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
      <SkeletonBlock width={8} height={8} borderRadius="50%" />
      <SkeletonBlock width="48%" height={16} />
    </div>
    <div style={{ marginTop: '0.25rem' }}>
      <SkeletonBlock width="36%" height={14} />
    </div>
  </div>
);

export const MainPageCardSkeleton: React.FC<{ lines?: number; minHeight?: number }> = ({
  lines = 3,
  minHeight = 150,
}) => (
  <section className="thweb-card-skeleton" style={{ minHeight }} aria-hidden="true">
    <div className="thweb-card-skeleton-header">
      <SkeletonBlock width={22} height={22} borderRadius={6} />
      <SkeletonBlock width="42%" height={20} />
    </div>
    <div className="thweb-card-skeleton-body">
      {Array.from({ length: lines }, (_, idx) => (
        <SkeletonBlock
          key={idx}
          width={idx === lines - 1 ? '50%' : idx % 2 === 0 ? '82%' : '68%'}
          height={15}
        />
      ))}
    </div>
  </section>
);

/**
 * Full App Shell skeleton shown during initial `/api/me` bootstrap when a user session/token is present,
 * avoiding a blank white screen with plain "Laden..." text and matching the final Header + Sidebar layout.
 */
export const AppShellSkeleton: React.FC = () => {
  const appConfig = getAppConfig();
  const appTitle = appConfig.title || t('title');
  const appLogoUrl = appConfig.logoUrl;
  const collapsed =
    typeof localStorage !== 'undefined' && localStorage.getItem('thweb_sidebar_collapsed') === 'true';

  return (
    <div className="thweb-app-shell-skeleton" data-testid="app-shell-skeleton" aria-busy="true">
      <aside className={`thweb-app-shell-skeleton-sidebar ${collapsed ? 'collapsed' : ''}`}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            minHeight: '36px',
            marginBottom: '0.5rem',
            padding: '0 0.25rem',
          }}
        >
          {!collapsed && <SkeletonBlock width={110} height={18} />}
          <SkeletonBlock width={24} height={24} borderRadius={6} />
        </div>
        {Array.from({ length: 6 }, (_, i) => (
          <div
            key={i}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '0.65rem',
              padding: '0.45rem 0.5rem',
            }}
          >
            <SkeletonBlock width={18} height={18} borderRadius={4} />
            {!collapsed && <SkeletonBlock width={i % 2 === 0 ? '65%' : '50%'} height={14} />}
          </div>
        ))}
      </aside>

      <div className="thweb-app-shell-skeleton-main">
        <header className="thweb-app-shell-skeleton-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            {appLogoUrl ? (
              <img
                src={appLogoUrl}
                alt={appTitle}
                className="app-header-logo"
                style={{ height: 36, objectFit: 'contain' }}
              />
            ) : (
              <h1 style={{ fontSize: '1.25rem', margin: 0 }}>{appTitle}</h1>
            )}
            <SkeletonBlock width={90} height={16} />
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <SkeletonBlock width={130} height={14} />
            <SkeletonBlock width={32} height={32} borderRadius={6} />
          </div>
        </header>

        <div className="thweb-app-shell-skeleton-content">
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 560px))',
              gap: '1.75rem',
            }}
          >
            <MainPageCardSkeleton lines={3} minHeight={180} />
            <MainPageCardSkeleton lines={4} minHeight={180} />
          </div>
        </div>
      </div>
    </div>
  );
};
