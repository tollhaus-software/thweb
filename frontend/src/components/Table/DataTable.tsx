import { useState, useEffect, useRef, useMemo, Fragment } from 'react';
import { createPortal } from 'react-dom';
import {
  useReactTable,
  getCoreRowModel,
  getSortedRowModel,
  getFilteredRowModel,
  getExpandedRowModel,
  flexRender,
} from '@tanstack/react-table';
import type { ColumnDef, SortingState } from '@tanstack/react-table';
import { SlidersHorizontal, Plus, ChevronDown, ChevronRight, ArrowRight } from 'lucide-react';
import { t } from '../../utils/i18n';
import { useIsMobile } from '../../hooks/useIsMobile';
import { useDelayedLoading } from '../../hooks/useDelayedLoading';
import { CellPopover } from './CellPopover';
import { TableSkeletonBody } from '../Skeleton/Skeleton';
import { isFamilyFormer } from '../../utils/family';

interface DataTableProps<TData> {
  data: TData[];
  columns: ColumnDef<TData, any>[];
  loading?: boolean;
  getSubRows?: (row: TData) => any[] | undefined;
  onAddRow?: (familyId: string, familyName: string) => void;
  onAddChild?: (familyId: string, familyName: string) => void;
  onAddParent?: (familyId: string, familyName: string) => void;
  onJumpToFamily?: (familyId: string, familyName: string) => void;
  jumpToFamilyLabel?: string;
  jumpToFamilyTitle?: string;
  emptySubRowsText?: string;
  hideHeader?: boolean;
  highlightedRowId?: string | null;
  jumpedRowId?: string | null;
  className?: string;
  getCardHeader?: (item: any) => React.ReactNode;
  getCardActions?: (item: any) => React.ReactNode;
  stickyFirstColumn?: boolean;
  enableSorting?: boolean;
  familyCardMode?: 'family' | 'group' | 'job' | 'caregiver';
  initialColumnVisibility?: Record<string, boolean>;
  columnVisibilityStorageKey?: string;
  getRowClassName?: (item: any) => string | undefined;
  onRowClick?: (item: any, event: React.MouseEvent<HTMLTableRowElement>) => void;
  renderGroupRowPrefix?: (item: any) => React.ReactNode;
  renderGroupRowSuffix?: (item: any) => React.ReactNode;
}

export function DataTable<TData>({
  data,
  columns,
  loading = false,
  getSubRows,
  onAddRow,
  onAddChild,
  onAddParent,
  onJumpToFamily,
  jumpToFamilyLabel,
  jumpToFamilyTitle,
  emptySubRowsText,
  hideHeader,
  highlightedRowId,
  jumpedRowId,
  className,
  getCardHeader,
  getCardActions,
  stickyFirstColumn = false,
  enableSorting = true,
  familyCardMode,
  initialColumnVisibility,
  columnVisibilityStorageKey,
  getRowClassName,
  onRowClick,
  renderGroupRowPrefix,
  renderGroupRowSuffix,
}: DataTableProps<TData>) {
  const [sorting, setSorting] = useState<SortingState>([]);
  const resolvedStorageKey = useMemo(() => {
    if (columnVisibilityStorageKey) return columnVisibilityStorageKey;
    const tableToken = (className || '')
      .split(/\s+/)
      .find((c) => c.endsWith('-table') && c !== 'data-table' && c !== 'card-table');
    return tableToken ? `thweb_column_visibility_${tableToken}` : 'thweb_column_visibility_default';
  }, [columnVisibilityStorageKey, className]);

  const [columnVisibility, setColumnVisibility] = useState<Record<string, boolean>>(() => {
    const defaultVis: Record<string, boolean> = { ...(initialColumnVisibility || {}) };
    columns.forEach((col: any) => {
      const colId = col.id || col.accessorKey;
      if (colId && col.meta?.defaultHidden && defaultVis[colId] === undefined) {
        defaultVis[colId] = false;
      }
    });
    if (!hideHeader && typeof localStorage !== 'undefined') {
      try {
        const saved = localStorage.getItem(resolvedStorageKey);
        if (saved) {
          const parsed = JSON.parse(saved);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            for (const [k, v] of Object.entries(parsed)) {
              if (typeof v === 'boolean') {
                defaultVis[k] = v;
              }
            }
          }
        }
      } catch {
        // ignore storage errors
      }
    }
    return defaultVis;
  });

  useEffect(() => {
    if (hideHeader || typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(resolvedStorageKey, JSON.stringify(columnVisibility));
    } catch {
      // ignore storage errors
    }
  }, [columnVisibility, hideHeader, resolvedStorageKey]);

  const [isOpen, setIsOpen] = useState(false);

  const desktopButtonRef = useRef<HTMLButtonElement>(null);
  const mobileButtonRef = useRef<HTMLButtonElement>(null);

  const isMobile = useIsMobile();
  const showTableSkeleton = useDelayedLoading(Boolean(loading && data.length === 0), { delayMs: 140 });
  const [cardsSlotEl, setCardsSlotEl] = useState<HTMLElement | null>(null);
  const [desktopSlotEl, setDesktopSlotEl] = useState<HTMLElement | null>(null);

  useEffect(() => {
    setCardsSlotEl(document.getElementById('cards-view-columns-slot'));
    setDesktopSlotEl(document.getElementById('desktop-table-columns-slot'));
  }, [isMobile]);

  useEffect(() => {
    const handleOpenColumns = () => setIsOpen(true);
    window.addEventListener('thweb:open-columns-picker', handleOpenColumns);
    return () => window.removeEventListener('thweb:open-columns-picker', handleOpenColumns);
  }, []);

  const table = useReactTable({
    data,
    columns,
    state: {
      sorting,
      expanded: true,
      columnVisibility,
    },
    enableSorting,
    onSortingChange: setSorting,
    onColumnVisibilityChange: setColumnVisibility,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getExpandedRowModel: getExpandedRowModel(),
    getSubRows,
  });

  const wrapperClassName = [
    'data-table-wrapper',
    ...(className ? className.split(' ').filter(Boolean).map((c) => `${c}-wrapper`) : []),
  ].join(' ');

  const renderGroupedRow = (row: any) => {
    const familyId = (row.original as any).id;
    const familyName = (row.original as any).family_name;
    const contactEmail = ((row.original as any).contact_email || '').trim();
    const subHeader = (row.original as any).sub_header;
    const hasSubRows = row.subRows && row.subRows.length > 0;
    const origFamily = (row.original as any).originalFamily || row.original;
    const isFormer = origFamily ? isFamilyFormer(origFamily) : false;
    const isHighlightedGroup = Boolean(highlightedRowId && familyId === highlightedRowId);
    const isJumpedGroup = Boolean(jumpedRowId && familyId === jumpedRowId);
    const prefixContent = renderGroupRowPrefix?.(row.original);
    return (
      <Fragment key={row.id}>
        <tr className={`family-group-row ${isHighlightedGroup ? 'highlighted-row' : ''}`} id={`row-${familyId}`}>
          <td colSpan={table.getVisibleLeafColumns().length}>
            <div className="family-group-row-container">
              <div
                className="family-group-row-left"
                style={{
                  display: 'inline-flex',
                  flexDirection: subHeader ? 'column' : 'row',
                  alignItems: subHeader ? 'flex-start' : 'center',
                  gap: subHeader ? '0.2rem' : '0.75rem',
                  position: 'sticky',
                  left: '0.6rem',
                  flexShrink: 0,
                }}
              >
                <div
                  className={`family-group-row-title-row${prefixContent ? ' family-group-row-title-row--with-prefix' : ''}`}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}
                >
                  {prefixContent ? (
                    <span className="family-group-row-prefix">{prefixContent}</span>
                  ) : null}
                  <span className={`family-name-text${isJumpedGroup ? ' jumped-row-inline-marker' : ''}`}>
                    {isJumpedGroup && (
                      <ArrowRight
                        size={14}
                        strokeWidth={2.5}
                        className="jumped-row-arrow"
                        data-testid="jumped-row-arrow"
                        aria-hidden="true"
                      />
                    )}
                    {familyName}
                  </span>
                  {contactEmail && (
                    <a
                      href={`mailto:${contactEmail}`}
                      className="overview-contact-link job-header-email"
                      onClick={(e) => e.stopPropagation()}
                      style={{ fontWeight: 500 }}
                    >
                      {contactEmail}
                    </a>
                  )}
                  {isFormer && (
                    <span
                      style={{
                        fontSize: '0.72rem',
                        padding: '1px 5px',
                        borderRadius: '4px',
                        backgroundColor: 'rgba(100, 116, 139, 0.15)',
                        color: 'var(--text-muted)',
                        fontWeight: 500,
                      }}
                    >
                      {t('alumniBadge')}
                    </span>
                  )}
                  {onJumpToFamily && jumpToFamilyLabel && (
                    <button
                      type="button"
                      className="family-header-link"
                      onClick={(e) => {
                        e.stopPropagation();
                        onJumpToFamily(familyId, familyName);
                      }}
                      title={jumpToFamilyTitle}
                    >
                      {jumpToFamilyLabel}
                    </button>
                  )}
                  {onAddRow && !onAddChild && !onAddParent && (
                    <button
                      type="button"
                      className="family-add-button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onAddRow(familyId, familyName);
                      }}
                      title="Add"
                    >
                      <Plus size={14} />
                    </button>
                  )}
                  {(() => {
                    const suffixContent = renderGroupRowSuffix?.(row.original);
                    return suffixContent ? (
                      <span className="family-group-row-suffix">{suffixContent}</span>
                    ) : null;
                  })()}
                </div>
                {subHeader && (
                  <div className="family-sub-header-parents">
                    {subHeader}
                  </div>
                )}
              </div>

              {(onAddChild || onAddParent) && (
                <div
                  className="family-group-actions"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '0.5rem',
                    position: 'sticky',
                    right: '0.6rem',
                    marginLeft: 'auto',
                    flexShrink: 0,
                  }}
                >
                  {onAddChild && (
                    <button
                      type="button"
                      className="family-action-button family-add-button family-add-child-button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onAddChild(familyId, familyName);
                      }}
                      aria-label={`+ ${t('addChildShort')}`}
                      title={`${t('addChildTo')} ${familyName}`}
                    >
                      <Plus size={13} />
                      <span>{t('addChildShort')}</span>
                    </button>
                  )}
                  {onAddParent && (
                    <button
                      type="button"
                      className={`family-action-button ${!onAddChild ? 'family-add-button ' : ''}family-add-parent-button`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onAddParent(familyId, familyName);
                      }}
                      aria-label={`+ ${t('addParentShort')}`}
                      title={`${t('addParentTo')} ${familyName}`}
                    >
                      <Plus size={13} />
                      <span>{t('addParentShort')}</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          </td>
        </tr>
        {!hasSubRows && emptySubRowsText && (
          <tr className="empty-sub-row">
            <td colSpan={table.getVisibleLeafColumns().length} style={{ padding: '0.75rem 1.5rem', color: 'var(--text-muted)', fontStyle: 'italic', fontSize: '0.85rem' }}>
              <span style={{ position: 'sticky', left: '1.5rem' }}>{emptySubRowsText}</span>
            </td>
          </tr>
        )}
      </Fragment>
    );
  };

  const renderRow = (row: any) => {
    const rowId = (row.original as any).id;
    const rowType = (row.original as any)._rowType;

    if (rowType === 'parents-toggle') {
      const item = row.original as any;
      const isExpanded = Boolean(item.isExpanded);
      return (
        <tr
          key={row.id}
          id={`row-${item.id}`}
          className={`overview-parents-toggle-row ${isExpanded ? 'expanded' : 'collapsed'}`}
        >
          <td colSpan={table.getVisibleLeafColumns().length}>
            <button
              type="button"
              className="overview-parents-toggle-btn"
              onClick={item.onToggle}
              aria-expanded={isExpanded}
            >
              <span className="overview-parents-toggle-chevron">
                {isExpanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
              </span>
              <span className="overview-parents-toggle-label">
                {item.summaryText}
              </span>
            </button>
          </td>
        </tr>
      );
    }

    const noSpecialBg = Boolean((row.original as any).no_special_bg);
    const isGroupModeParent = Boolean((row.original as any).isGroupModeParent);
    const isHighlightedRow = Boolean(
      highlightedRowId &&
      (rowId === highlightedRowId || (row.original as any)?.original_id === highlightedRowId)
    );
    const isJumpedRow = Boolean(
      jumpedRowId &&
      (rowId === jumpedRowId || (row.original as any)?.original_id === jumpedRowId)
    );
    const visibleCells = row.getVisibleCells();
    const hasFirstNameCol = visibleCells.some((c: any) => c.column.id === 'first_name');
    const mobileHeaderContent = isMobile && getCardHeader ? getCardHeader(row.original) : null;
    const hasMobileCardHeader = Boolean(mobileHeaderContent);
    const extraRowClass = getRowClassName ? getRowClassName(row.original) : undefined;
    const rowClasses = [
      isHighlightedRow ? 'highlighted-row' : '',
      rowType === 'parent' ? 'overview-parent-row' : '',
      rowType === 'child' ? 'overview-child-row' : '',
      noSpecialBg ? 'no-special-bg' : '',
      isGroupModeParent ? 'overview-group-parent-row' : '',
      extraRowClass || '',
    ]
      .filter(Boolean)
      .join(' ');
    return (
      <tr
        key={row.id}
        id={`row-${rowId}`}
        className={rowClasses || undefined}
        onClick={onRowClick ? (e) => onRowClick(row.original, e) : undefined}
      >
        {(() => {
          if (!hasMobileCardHeader) return null;
          const headerActions = getCardActions?.(row.original);
          return (
            <td className="card-person-header" data-card-header="true">
              <div className="card-person-header-content">
                {isJumpedRow ? (
                  <span className="jumped-row-inline-marker">
                    <ArrowRight
                      size={15}
                      strokeWidth={2.5}
                      className="jumped-row-arrow"
                      data-testid="jumped-row-arrow"
                      aria-hidden="true"
                    />
                    <span>{mobileHeaderContent}</span>
                  </span>
                ) : (
                  mobileHeaderContent
                )}
              </div>
              {headerActions && (
                <div className="card-person-header-actions">
                  {headerActions}
                </div>
              )}
            </td>
          );
        })()}
        {visibleCells.map((cell: any, cellIndex: number) => {
          const meta = cell.column.columnDef.meta as any;
          if (meta?.skipCell?.(row.original, isMobile)) {
            return null;
          }
          if (isMobile && cell.column.id === 'actions' && meta?.hideOnMobile) {
            return null;
          }
          const colSpan = meta?.getColSpan?.(row.original) ?? 1;
          const isFixed = Boolean(stickyFirstColumn) && (
            cell.column.id === 'first_name' ||
            cell.column.id === 'child_name' ||
            cell.column.id === 'overview_name' ||
            cell.column.id === 'name'
          );
          const colHeader = cell.column.columnDef.header;
          const headerText = typeof colHeader === 'string' ? colHeader : '';
          const labelText = meta?.cardLabel ?? headerText;
          const isJumpMarkerCell =
            isJumpedRow &&
            !hasMobileCardHeader &&
            (cell.column.id === 'first_name' || (!hasFirstNameCol && cellIndex === 0));
          return (
            <td
              key={cell.id}
              data-label={labelText}
              data-column-id={cell.column.id}
              colSpan={colSpan > 1 ? colSpan : undefined}
              className={isFixed ? 'sticky-col' : undefined}
              style={{
                width: colSpan > 1 ? undefined : isFixed ? '1%' : `${cell.column.getSize()}px`,
                minWidth: colSpan > 1 ? undefined : `${cell.column.getSize()}px`,
                boxSizing: 'border-box',
                whiteSpace: isFixed ? 'nowrap' : undefined,
              }}
            >
              {isJumpMarkerCell ? (
                <div className="jumped-row-cell-content">
                  <ArrowRight
                    size={14}
                    strokeWidth={2.5}
                    className="jumped-row-arrow"
                    data-testid="jumped-row-arrow"
                    aria-hidden="true"
                  />
                  <div className="jumped-row-cell-value">
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </div>
                </div>
              ) : (
                flexRender(cell.column.columnDef.cell, cell.getContext())
              )}
            </td>
          );
        })}
      </tr>
    );
  };

  const hasActionsCol = table.getAllLeafColumns().some((col) => col.id === 'actions');
  const targetSlot = cardsSlotEl || (typeof document !== 'undefined' ? document.getElementById('cards-view-columns-slot') : null);
  const targetDesktopSlot = desktopSlotEl || (typeof document !== 'undefined' ? document.getElementById('desktop-table-columns-slot') : null);

  const mobileColumnsSlot = isMobile && targetSlot && !hideHeader ? (
    createPortal(
      <div style={{ display: 'inline-flex', alignItems: 'center' }}>
        <button
          ref={mobileButtonRef}
          type="button"
          onClick={() => setIsOpen(!isOpen)}
          className="secondary-button cards-view-columns-btn"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '0.35rem',
            padding: '0.4rem 0.75rem',
            borderRadius: '4px',
            background: 'var(--bg-surface)',
            border: '1px solid var(--border)',
            color: 'var(--text)',
            fontSize: '0.85rem',
            fontWeight: 500,
            cursor: 'pointer',
            transition: 'all 0.15s ease',
            height: '34px',
            boxSizing: 'border-box',
            whiteSpace: 'nowrap',
            flexShrink: 0,
          }}
          title={t('toggleColumns')}
        >
          <SlidersHorizontal size={14} />
          <span>{t('columns')}</span>
        </button>
      </div>,
      targetSlot
    )
  ) : null;

  const desktopColumnsSlot = !isMobile && targetDesktopSlot && !hideHeader ? (
    createPortal(
      <button
        ref={desktopButtonRef}
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setIsOpen(!isOpen);
        }}
        className="secondary-button table-header-columns-btn"
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '0.35rem',
          padding: '0.45rem 0.65rem',
          fontSize: '0.85rem',
          fontWeight: 500,
          cursor: 'pointer',
          border: '1px solid var(--border)',
          borderRadius: '4px',
          background: 'var(--bg-surface)',
          color: 'var(--text)',
          transition: 'all 0.15s ease',
          height: '34px',
          boxSizing: 'border-box',
          whiteSpace: 'nowrap',
          flexShrink: 0,
        }}
        title={t('toggleColumns')}
      >
        <SlidersHorizontal size={14} />
        <span>{t('columns')}</span>
      </button>,
      targetDesktopSlot
    )
  ) : null;

  return (
    <div className={wrapperClassName}>
      {mobileColumnsSlot}
      {desktopColumnsSlot}

      {!hideHeader && (
        <CellPopover
          isOpen={isOpen}
          onClose={() => setIsOpen(false)}
          anchorEl={isMobile ? mobileButtonRef : desktopButtonRef}
          width={220}
          minWidth={180}
          closeOnScrollOutOfView={false}
        >
          <div style={{ padding: '0.25rem 0.5rem', fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-muted)', borderBottom: '1px solid var(--border)', marginBottom: '0.4rem' }}>
            {t('toggleColumns')}
          </div>
          {table.getAllLeafColumns().map((column) => {
            if (column.id === 'actions') return null;
            const headerText = typeof column.columnDef.header === 'string' ? column.columnDef.header : (column.id || '');
            if (!headerText) return null;
            return (
              <label
                key={column.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.5rem',
                  padding: '0.25rem 0.5rem',
                  fontSize: '0.85rem',
                  cursor: 'pointer',
                  borderRadius: '4px',
                  userSelect: 'none',
                  transition: 'background-color 0.15s',
                }}
                onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = 'var(--bg-hover)')}
                onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
              >
                <input
                  type="checkbox"
                  checked={column.getIsVisible()}
                  onChange={column.getToggleVisibilityHandler()}
                />
                <span>{headerText}</span>
              </label>
            );
          })}
        </CellPopover>
      )}

      <div className="table-container">
        <table
          className={`data-table ${className || ''}`}
          style={{
            width: 'max-content',
            minWidth: '100%',
          }}
        >
          {!hideHeader && (
            <thead>
              {table.getHeaderGroups().map((headerGroup) => (
                <tr key={headerGroup.id}>
                  {headerGroup.headers.map((header, headerIndex) => {
                    const isFixed = Boolean(stickyFirstColumn) && (
                      header.column.id === 'first_name' ||
                      header.column.id === 'child_name' ||
                      header.column.id === 'overview_name' ||
                      header.column.id === 'name'
                    );
                    const isActions = header.column.id === 'actions';
                    const isLastHeader = headerIndex === headerGroup.headers.length - 1;
                    const shouldRenderColumnsInTh = !isMobile && !targetDesktopSlot && (hasActionsCol ? isActions : isLastHeader);

                    return (
                      <th
                        key={header.id}
                        data-column-id={header.column.id}
                        onClick={!shouldRenderColumnsInTh && header.column.getCanSort() ? header.column.getToggleSortingHandler() : undefined}
                        className={isFixed ? 'sticky-col' : undefined}
                        style={{
                          cursor: !shouldRenderColumnsInTh && header.column.getCanSort() ? 'pointer' : 'default',
                          width: isFixed ? '1%' : `${header.getSize()}px`,
                          minWidth: `${header.getSize()}px`,
                          boxSizing: 'border-box',
                          whiteSpace: 'nowrap',
                          textAlign: isActions ? 'right' : undefined,
                          padding: isActions ? '0.2rem 0.5rem' : undefined,
                        }}
                      >
                        {shouldRenderColumnsInTh ? (
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: isActions ? 'flex-end' : 'space-between', gap: '0.4rem', width: '100%' }}>
                            {!isActions && flexRender(header.column.columnDef.header, header.getContext())}
                            <button
                              ref={desktopButtonRef}
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setIsOpen(!isOpen);
                              }}
                              className="secondary-button table-header-columns-btn"
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '0.35rem',
                                padding: '0.2rem 0.55rem',
                                fontSize: '0.8rem',
                                fontWeight: 500,
                                cursor: 'pointer',
                                border: '1px solid var(--border)',
                                borderRadius: '4px',
                                background: 'var(--bg-surface)',
                                color: 'var(--text)',
                                transition: 'all 0.15s ease',
                              }}
                              title={t('toggleColumns')}
                            >
                              <SlidersHorizontal size={13} />
                              <span>{t('columns')}</span>
                            </button>
                          </div>
                        ) : (
                          <>
                            {flexRender(header.column.columnDef.header, header.getContext())}
                            {{
                              asc: ' 🔼',
                              desc: ' 🔽',
                            }[header.column.getIsSorted() as string] ?? null}
                          </>
                        )}
                      </th>
                    );
                  })}
                </tr>
              ))}
            </thead>
          )}
          {(() => {
            if (showTableSkeleton) {
              return (
                <TableSkeletonBody
                  columnCount={table.getVisibleLeafColumns().length}
                  rowCount={7}
                  grouped={Boolean(getSubRows)}
                />
              );
            }

            if (familyCardMode === 'family' || familyCardMode === 'caregiver') {
              const topRows = table.getRowModel().rows.filter((r) => r.depth === 0);
              return topRows.map((familyRow, familyIndex) => {
                const isEven = familyIndex % 2 === 0;
                return (
                  <tbody
                    key={familyRow.id}
                    className={`family-card ${isEven ? 'family-card-even' : 'family-card-odd'}`}
                  >
                    {getSubRows && familyCardMode !== 'caregiver' ? (
                      <>
                        {renderGroupedRow(familyRow)}
                        {familyRow.subRows && familyRow.subRows.map((subRow) => renderRow(subRow))}
                      </>
                    ) : (
                      renderRow(familyRow)
                    )}
                  </tbody>
                );
              });
            }

            if (familyCardMode === 'group' || familyCardMode === 'job') {
              const topRows = table.getRowModel().rows.filter((r) => r.depth === 0);
              return topRows.map((groupRow, groupIndex) => {
                const familyBlocks: { familyId: string; rows: any[] }[] = [];
                let currentFamId: string | null = null;
                let currentBlock: any[] = [];

                (groupRow.subRows || []).forEach((subRow) => {
                  const famId = (subRow.original as any)?.family_id || (subRow.original as any)?.id;
                  if (famId !== currentFamId) {
                    if (currentBlock.length > 0) {
                      familyBlocks.push({ familyId: currentFamId!, rows: currentBlock });
                    }
                    currentFamId = famId;
                    currentBlock = [subRow];
                  } else {
                    currentBlock.push(subRow);
                  }
                });
                if (currentBlock.length > 0) {
                  familyBlocks.push({ familyId: currentFamId!, rows: currentBlock });
                }

                return (
                  <Fragment key={groupRow.id}>
                    <tbody className={`overview-group-header-block ${groupIndex > 0 ? 'not-first-group' : 'first-group'}`}>
                      {renderGroupedRow(groupRow)}
                    </tbody>
                    {familyBlocks.map((block, blockIndex) => {
                      const isEven = blockIndex % 2 === 0;
                      return (
                        <tbody
                          key={`${groupRow.id}-${block.familyId}-${blockIndex}`}
                          className={`family-card ${isEven ? 'family-card-even' : 'family-card-odd'}`}
                        >
                          {block.rows.map((subRow) => renderRow(subRow))}
                        </tbody>
                      );
                    })}
                  </Fragment>
                );
              });
            }

            return (
              <tbody>
                {table.getRowModel().rows.map((row) => {
                  const isGroupedRow = getSubRows && row.depth === 0;
                  if (isGroupedRow) {
                    return renderGroupedRow(row);
                  }
                  return renderRow(row);
                })}
              </tbody>
            );
          })()}
        </table>
      </div>
    </div>
  );
}
