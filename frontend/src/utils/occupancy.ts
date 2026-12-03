import type { Family, Child, ChildGroupChange } from '../types/family';
import { getGroupShortLabel } from './childGroup';
import { t, formatDisplayDate, compareBirthDates } from './i18n';

export const CORE_MONTH_AREA_WIDTH = 20;
export const TRANSITION_AREA_WIDTH = 28;
export const CHILD_LINE_DISTANCE = 10;

export const OCCUPANCY_GROUP_IDS = [1, 2, 3] as const;
export type OccupancyGroupId = (typeof OCCUPANCY_GROUP_IDS)[number];

export const GROUP_PADDING_Y = 14;
export const MIN_GROUP_BAND_HEIGHT = 28;
export const GROUP_VERTICAL_GAP = 20;
export const LEFT_LABEL_WIDTH = 120;
export const CHART_LEFT_GAP = 12;
export const CHART_START_X = LEFT_LABEL_WIDTH + CHART_LEFT_GAP;
export const CHART_PADDING_RIGHT = 24;
export const HEADER_TOP_PADDING = 12;
export const YEAR_ROW_HEIGHT = 18;
export const MONTH_ROW_HEIGHT = 18;
export const HEADER_BOTTOM_GAP = 10;
export const CHART_START_Y =
  HEADER_TOP_PADDING + YEAR_ROW_HEIGHT + MONTH_ROW_HEIGHT + HEADER_BOTTOM_GAP;
export const CHART_PADDING_BOTTOM = 20;
export const START_END_INDICATOR_RADIUS = 3;

export const CHILD_LINE_COLORS = [
  '#2563eb', // blue
  '#dc2626', // red
  '#059669', // emerald
  '#d97706', // amber
  '#7c3aed', // violet
  '#0891b2', // cyan
  '#db2777', // pink
  '#4f46e5', // indigo
  '#65a30d', // lime
  '#ea580c', // orange
  '#0d9488', // teal
  '#9333ea', // purple
  '#0284c7', // sky
  '#e11d48', // rose
  '#ca8a04', // yellow-dark
  '#475569', // slate
] as const;

export interface OccupancyChildEntry {
  childId: string;
  firstName: string;
  lastName: string;
  birthDate: string;
  startingGroupLabel: string;
  changeLabels: string[];
  displayLine: string;
}

export interface OccupancyMonth {
  key: string; // "YYYY-MM"
  year: number;
  month: number; // 1..12
  monthLabel: string; // "01".."12"
}

export interface MonthlyOccupancyChild {
  childId: string;
  firstName: string;
  lastName: string;
  birthDate: string;
  group: OccupancyGroupId;
}

export interface MonthlyOccupancy {
  month: OccupancyMonth;
  groups: Record<OccupancyGroupId, MonthlyOccupancyChild[]>;
}

export interface GroupBandLayout {
  groupId: OccupancyGroupId;
  label: string;
  topY: number;
  bottomY: number;
  height: number;
  maxChildCount: number;
}

export interface MonthColumnLayout {
  month: OccupancyMonth;
  index: number;
  coreStartX: number;
  coreEndX: number;
  coreCenterX: number;
}

export interface YearHeaderSpan {
  year: number;
  startMonthIndex: number;
  endMonthIndex: number;
  startX: number;
  endX: number;
  centerX: number;
}

export interface ChildLineCoreMonthSegment {
  childId: string;
  firstName: string;
  lastName: string;
  birthDate: string;
  color: string;
  monthKey: string;
  monthIndex: number;
  groupId: OccupancyGroupId;
  slotIndex: number;
  x1: number;
  x2: number;
  y: number;
}

export interface ChildLineTransitionSegment {
  childId: string;
  firstName: string;
  lastName: string;
  birthDate: string;
  color: string;
  fromMonthKey: string;
  toMonthKey: string;
  fromGroupId: OccupancyGroupId;
  toGroupId: OccupancyGroupId;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /**
   * Flat polyline coordinates [x0, y0, ...].
   * Uses the shared transition slope for all sloped segments, inserting equal horizontal
   * lead-in/lead-out parts on left and right when |y2 - y1| is smaller than the max vertical jump.
   */
  points: number[];
}

export interface ChildLineIndicator {
  childId: string;
  firstName: string;
  lastName: string;
  birthDate: string;
  color: string;
  monthKey: string;
  groupId: OccupancyGroupId;
  kind: 'start' | 'end';
  x: number;
  y: number;
}

export interface OccupancyChartLayout {
  months: MonthColumnLayout[];
  yearSpans: YearHeaderSpan[];
  monthlyOccupancy: MonthlyOccupancy[];
  groupBands: GroupBandLayout[];
  coreMonthSegments: ChildLineCoreMonthSegment[];
  transitionSegments: ChildLineTransitionSegment[];
  transitionSlope: number;
  indicators: ChildLineIndicator[];
  contentWidth: number;
  contentHeight: number;
}

export function getDefaultOccupancyTimespan(now: Date = new Date()): {
  startYear: number;
  startMonth: string;
  endYear: number;
  endMonth: string;
} {
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth() + 1; // 1 = Jan .. 12 = Dec

  // Default start: "last september" (unless current date is in september, then "this september")
  const startYear = currentMonth >= 9 ? currentYear : currentYear - 1;
  const startMonth = '09';

  // Default end: "next august" (unless current date is in august, then "this august")
  const endYear = currentMonth <= 8 ? currentYear : currentYear + 1;
  const endMonth = '08';

  return {
    startYear,
    startMonth,
    endYear,
    endMonth,
  };
}

const formatGroupTarget = (targetGroup: number): string => {
  if (targetGroup === 0) {
    return t('exit') || 'Austritt';
  }
  return getGroupShortLabel(targetGroup);
};

export function computeOccupancyChildren(
  families: Family[],
  startMonthStr: string, // YYYY-MM
  endMonthStr: string // YYYY-MM
): OccupancyChildEntry[] {
  if (!startMonthStr || !endMonthStr || startMonthStr > endMonthStr) {
    return [];
  }

  const [endY, endM] = endMonthStr.split('-').map((v) => parseInt(v, 10));
  const lastDayOfEndMonth = new Date(endY, endM, 0).getDate();
  const timeframeStart = `${startMonthStr}-01`;
  const timeframeEnd = `${endMonthStr}-${String(lastDayOfEndMonth).padStart(2, '0')}`;

  const allChildren: Child[] = [];
  for (const fam of families) {
    if (fam.children && fam.children.length > 0) {
      for (const ch of fam.children) {
        allChildren.push(ch);
      }
    }
  }

  const entries: OccupancyChildEntry[] = [];

  for (const child of allChildren) {
    const rawChanges = child.group_changes || [];
    if (rawChanges.length === 0) continue;

    const sorted: ChildGroupChange[] = [...rawChanges].sort((a, b) =>
      (a.change_date || '').split('T')[0].localeCompare((b.change_date || '').split('T')[0])
    );

    const changesAtOrBeforeStart = sorted.filter(
      (c) => (c.change_date || '').split('T')[0] <= timeframeStart
    );
    const changesWithinAfterStart = sorted.filter((c) => {
      const d = (c.change_date || '').split('T')[0];
      return d > timeframeStart && d <= timeframeEnd;
    });

    const activeAtStart =
      changesAtOrBeforeStart.length > 0
        ? changesAtOrBeforeStart[changesAtOrBeforeStart.length - 1]
        : null;

    const startGroup =
      activeAtStart && activeAtStart.target_group > 0 ? activeAtStart.target_group : 0;

    const wasInGroupDuringTimeframe =
      startGroup > 0 || changesWithinAfterStart.some((c) => c.target_group > 0);

    if (!wasInGroupDuringTimeframe) {
      continue;
    }

    const startingGroupLabel = startGroup > 0 ? formatGroupTarget(startGroup) : '–';
    const changeLabels = changesWithinAfterStart.map(
      (c) => `${formatDisplayDate(c.change_date)} → ${formatGroupTarget(c.target_group)}`
    );

    const givenName = (child.first_name || '').trim() || '-';
    const birthDateFormatted = child.birth_date ? formatDisplayDate(child.birth_date) : '-';

    const rightPart =
      changeLabels.length > 0
        ? `${startingGroupLabel}, ${changeLabels.join(', ')}`
        : startingGroupLabel;

    const displayLine = `${givenName} (${birthDateFormatted}) - ${rightPart}`;

    entries.push({
      childId: child.id,
      firstName: givenName,
      lastName: (child.last_name || '').trim(),
      birthDate: child.birth_date || '',
      startingGroupLabel,
      changeLabels,
      displayLine,
    });
  }

  // Sort by birth date (oldest to youngest), then by given name
  entries.sort((a, b) => {
    const cmp = compareBirthDates(a.birthDate, b.birthDate);
    if (cmp !== 0) return cmp;
    const fnCmp = a.firstName.localeCompare(b.firstName, 'de');
    if (fnCmp !== 0) return fnCmp;
    return a.lastName.localeCompare(b.lastName, 'de');
  });

  return entries;
}

export function getOccupancyGroupLabel(groupId: OccupancyGroupId): string {
  switch (groupId) {
    case 1:
      return t('overviewGroup1') || 'Kleine Gruppe';
    case 2:
      return t('overviewGroup2') || 'Große Gruppe';
    case 3:
      return t('overviewGroup3') || 'Hort';
  }
}

export function enumerateMonths(startMonthStr: string, endMonthStr: string): OccupancyMonth[] {
  if (!startMonthStr || !endMonthStr || startMonthStr > endMonthStr) {
    return [];
  }

  const [startY, startM] = startMonthStr.split('-').map((v) => parseInt(v, 10));
  const [endY, endM] = endMonthStr.split('-').map((v) => parseInt(v, 10));
  if (
    isNaN(startY) ||
    isNaN(startM) ||
    isNaN(endY) ||
    isNaN(endM) ||
    startM < 1 ||
    startM > 12 ||
    endM < 1 ||
    endM > 12
  ) {
    return [];
  }

  const months: OccupancyMonth[] = [];
  let y = startY;
  let m = startM;
  while (y < endY || (y === endY && m <= endM)) {
    const monthLabel = String(m).padStart(2, '0');
    months.push({
      key: `${y}-${monthLabel}`,
      year: y,
      month: m,
      monthLabel,
    });
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return months;
}

export function getPreviousMonthKey(monthKey: string): string {
  const [y, m] = monthKey.split('-').map((v) => parseInt(v, 10));
  if (m === 1) {
    return `${y - 1}-12`;
  }
  return `${y}-${String(m - 1).padStart(2, '0')}`;
}

export function getNextMonthKey(monthKey: string): string {
  const [y, m] = monthKey.split('-').map((v) => parseInt(v, 10));
  if (m === 12) {
    return `${y + 1}-01`;
  }
  return `${y}-${String(m + 1).padStart(2, '0')}`;
}

const isOccupancyGroupId = (targetGroup: number): targetGroup is OccupancyGroupId =>
  targetGroup === 1 || targetGroup === 2 || targetGroup === 3;

/**
 * Determines which group (1, 2, 3) a child occupies during a given month (YYYY-MM),
 * or null if the child is not in any group during that month.
 *
 * Semantics match monthly occupancy / fee calculation:
 * - A change to group 1/2/3 taking effect on or before the end of the month places the child in that group.
 * - An exit (target_group === 0) on or before the 1st of the month means the child is not in any group that month.
 * - An exit taking effect after the 1st of the month (e.g. 31.08.) means the child still occupied their prior group during that month.
 */
export function getChildGroupInMonth(
  changes: ChildGroupChange[] | undefined,
  monthKey: string
): OccupancyGroupId | null {
  if (!changes || changes.length === 0) {
    return null;
  }

  const [y, m] = monthKey.split('-').map((v) => parseInt(v, 10));
  if (isNaN(y) || isNaN(m) || m < 1 || m > 12) {
    return null;
  }

  const lastDay = new Date(y, m, 0).getDate();
  const monthStart = `${monthKey}-01`;
  const monthEnd = `${monthKey}-${String(lastDay).padStart(2, '0')}`;

  const sorted = [...changes].sort((a, b) =>
    (a.change_date || '').split('T')[0].localeCompare((b.change_date || '').split('T')[0])
  );

  const activeChanges = sorted.filter((c) => (c.change_date || '').split('T')[0] <= monthEnd);
  if (activeChanges.length === 0) {
    return null;
  }

  const lastChange = activeChanges[activeChanges.length - 1];
  if (isOccupancyGroupId(lastChange.target_group)) {
    return lastChange.target_group;
  }

  if (lastChange.target_group === 0) {
    const lastDate = (lastChange.change_date || '').split('T')[0];
    if (lastDate <= monthStart) {
      return null;
    }
    // Exited during this month (after the 1st): find the active group immediately before exit
    for (let i = activeChanges.length - 2; i >= 0; i--) {
      const prev = activeChanges[i];
      if (isOccupancyGroupId(prev.target_group)) {
        return prev.target_group;
      }
      if (prev.target_group === 0) {
        return null;
      }
    }
  }

  return null;
}

/**
 * Compares two children so that younger children (later birth dates) sort first (further up).
 * Missing/empty birth dates sort to the bottom.
 */
export function compareChildrenYoungerFirst(
  a: Pick<MonthlyOccupancyChild, 'childId' | 'firstName' | 'lastName' | 'birthDate'>,
  b: Pick<MonthlyOccupancyChild, 'childId' | 'firstName' | 'lastName' | 'birthDate'>
): number {
  const bd1 = a.birthDate || '';
  const bd2 = b.birthDate || '';
  if (bd1 || bd2) {
    if (!bd1) return 1;
    if (!bd2) return -1;
    const cmp = compareBirthDates(bd2, bd1);
    if (cmp !== 0) return cmp;
  }
  const fnCmp = a.firstName.localeCompare(b.firstName, 'de');
  if (fnCmp !== 0) return fnCmp;
  const lnCmp = a.lastName.localeCompare(b.lastName, 'de');
  if (lnCmp !== 0) return lnCmp;
  return a.childId.localeCompare(b.childId);
}

export function computeMonthlyOccupancy(
  families: Family[],
  startMonthStr: string,
  endMonthStr: string
): MonthlyOccupancy[] {
  const months = enumerateMonths(startMonthStr, endMonthStr);
  if (months.length === 0) {
    return [];
  }

  const allChildren: Child[] = [];
  for (const fam of families) {
    if (fam.children && fam.children.length > 0) {
      for (const ch of fam.children) {
        allChildren.push(ch);
      }
    }
  }

  return months.map((month) => {
    const groups: Record<OccupancyGroupId, MonthlyOccupancyChild[]> = {
      1: [],
      2: [],
      3: [],
    };

    for (const child of allChildren) {
      const grp = getChildGroupInMonth(child.group_changes, month.key);
      if (grp !== null) {
        groups[grp].push({
          childId: child.id,
          firstName: (child.first_name || '').trim() || '-',
          lastName: (child.last_name || '').trim(),
          birthDate: child.birth_date || '',
          group: grp,
        });
      }
    }

    for (const groupId of OCCUPANCY_GROUP_IDS) {
      groups[groupId].sort(compareChildrenYoungerFirst);
    }

    return {
      month,
      groups,
    };
  });
}

export function computeOccupancyChartLayout(
  families: Family[],
  startMonthStr: string,
  endMonthStr: string
): OccupancyChartLayout {
  const monthlyOccupancy = computeMonthlyOccupancy(families, startMonthStr, endMonthStr);

  if (monthlyOccupancy.length === 0) {
    return {
      months: [],
      yearSpans: [],
      monthlyOccupancy: [],
      groupBands: [],
      coreMonthSegments: [],
      transitionSegments: [],
      transitionSlope: 0,
      indicators: [],
      contentWidth: CHART_START_X + CHART_PADDING_RIGHT,
      contentHeight: CHART_START_Y + CHART_PADDING_BOTTOM,
    };
  }

  // Month columns
  const months: MonthColumnLayout[] = monthlyOccupancy.map((mo, index) => {
    const coreStartX =
      CHART_START_X + index * (CORE_MONTH_AREA_WIDTH + TRANSITION_AREA_WIDTH);
    const coreEndX = coreStartX + CORE_MONTH_AREA_WIDTH;
    return {
      month: mo.month,
      index,
      coreStartX,
      coreEndX,
      coreCenterX: coreStartX + CORE_MONTH_AREA_WIDTH / 2,
    };
  });

  // Year header spans
  const yearSpans: YearHeaderSpan[] = [];
  for (let i = 0; i < months.length; i++) {
    const col = months[i];
    const lastSpan = yearSpans[yearSpans.length - 1];
    if (lastSpan && lastSpan.year === col.month.year) {
      lastSpan.endMonthIndex = i;
      lastSpan.endX = col.coreEndX;
      lastSpan.centerX = (lastSpan.startX + lastSpan.endX) / 2;
    } else {
      yearSpans.push({
        year: col.month.year,
        startMonthIndex: i,
        endMonthIndex: i,
        startX: col.coreStartX,
        endX: col.coreEndX,
        centerX: col.coreCenterX,
      });
    }
  }

  // Group bands (Kleine Gruppe on top, Große Gruppe in the middle, Hort at the bottom)
  const groupBands: GroupBandLayout[] = [];
  const groupBandMap: Record<OccupancyGroupId, GroupBandLayout> = {} as Record<
    OccupancyGroupId,
    GroupBandLayout
  >;
  let cursorY = CHART_START_Y;
  for (const groupId of OCCUPANCY_GROUP_IDS) {
    let maxChildCount = 0;
    for (const mo of monthlyOccupancy) {
      if (mo.groups[groupId].length > maxChildCount) {
        maxChildCount = mo.groups[groupId].length;
      }
    }
    const linesSpan = maxChildCount > 0 ? (maxChildCount - 1) * CHILD_LINE_DISTANCE : 0;
    const height = Math.max(MIN_GROUP_BAND_HEIGHT, GROUP_PADDING_Y * 2 + linesSpan);
    const topY = cursorY;
    const bottomY = topY + height;
    const band: GroupBandLayout = {
      groupId,
      label: getOccupancyGroupLabel(groupId),
      topY,
      bottomY,
      height,
      maxChildCount,
    };
    groupBands.push(band);
    groupBandMap[groupId] = band;
    cursorY = bottomY + GROUP_VERTICAL_GAP;
  }

  // Collect all unique active children across the selected range and assign deterministic colors
  const activeChildMeta = new Map<
    string,
    Pick<MonthlyOccupancyChild, 'childId' | 'firstName' | 'lastName' | 'birthDate'>
  >();
  for (const mo of monthlyOccupancy) {
    for (const groupId of OCCUPANCY_GROUP_IDS) {
      for (const ch of mo.groups[groupId]) {
        if (!activeChildMeta.has(ch.childId)) {
          activeChildMeta.set(ch.childId, {
            childId: ch.childId,
            firstName: ch.firstName,
            lastName: ch.lastName,
            birthDate: ch.birthDate,
          });
        }
      }
    }
  }
  const sortedActiveChildren = Array.from(activeChildMeta.values()).sort(
    compareChildrenYoungerFirst
  );
  const childColorMap = new Map<string, string>();
  sortedActiveChildren.forEach((ch, idx) => {
    childColorMap.set(ch.childId, CHILD_LINE_COLORS[idx % CHILD_LINE_COLORS.length]);
  });

  // Check adjacent months outside the selected range for accurate start/end indicators at boundaries
  const prevBeforeRangeKey = getPreviousMonthKey(monthlyOccupancy[0].month.key);
  const nextAfterRangeKey = getNextMonthKey(
    monthlyOccupancy[monthlyOccupancy.length - 1].month.key
  );
  const activeInPrevBeforeRange = new Set<string>();
  const activeInNextAfterRange = new Set<string>();
  for (const fam of families) {
    for (const ch of fam.children || []) {
      if (!activeChildMeta.has(ch.id)) continue;
      if (getChildGroupInMonth(ch.group_changes, prevBeforeRangeKey) !== null) {
        activeInPrevBeforeRange.add(ch.id);
      }
      if (getChildGroupInMonth(ch.group_changes, nextAfterRangeKey) !== null) {
        activeInNextAfterRange.add(ch.id);
      }
    }
  }

  // Build core month segments
  const coreMonthSegments: ChildLineCoreMonthSegment[] = [];
  const segmentByMonthAndChild: Array<Map<string, ChildLineCoreMonthSegment>> = [];

  for (let mIdx = 0; mIdx < monthlyOccupancy.length; mIdx++) {
    const mo = monthlyOccupancy[mIdx];
    const col = months[mIdx];
    const monthSegMap = new Map<string, ChildLineCoreMonthSegment>();

    for (const groupId of OCCUPANCY_GROUP_IDS) {
      const band = groupBandMap[groupId];
      const groupChildren = mo.groups[groupId];

      for (let slotIndex = 0; slotIndex < groupChildren.length; slotIndex++) {
        const ch = groupChildren[slotIndex];
        const y = band.topY + GROUP_PADDING_Y + slotIndex * CHILD_LINE_DISTANCE;
        const seg: ChildLineCoreMonthSegment = {
          childId: ch.childId,
          firstName: ch.firstName,
          lastName: ch.lastName,
          birthDate: ch.birthDate,
          color: childColorMap.get(ch.childId) || CHILD_LINE_COLORS[0],
          monthKey: mo.month.key,
          monthIndex: mIdx,
          groupId,
          slotIndex,
          x1: col.coreStartX,
          x2: col.coreEndX,
          y,
        };
        coreMonthSegments.push(seg);
        monthSegMap.set(ch.childId, seg);
      }
    }

    segmentByMonthAndChild.push(monthSegMap);
  }

  // Build transition segments between consecutive months with a constant slope across the chart
  const rawTransitions: Array<Omit<ChildLineTransitionSegment, 'points'>> = [];
  let maxTransitionDy = 0;

  for (let mIdx = 0; mIdx < segmentByMonthAndChild.length - 1; mIdx++) {
    const currMap = segmentByMonthAndChild[mIdx];
    const nextMap = segmentByMonthAndChild[mIdx + 1];
    for (const [childId, seg] of currMap.entries()) {
      const nextSeg = nextMap.get(childId);
      if (nextSeg) {
        const dy = Math.abs(nextSeg.y - seg.y);
        if (dy > maxTransitionDy) {
          maxTransitionDy = dy;
        }
        rawTransitions.push({
          childId,
          firstName: seg.firstName,
          lastName: seg.lastName,
          birthDate: seg.birthDate,
          color: seg.color,
          fromMonthKey: seg.monthKey,
          toMonthKey: nextSeg.monthKey,
          fromGroupId: seg.groupId,
          toGroupId: nextSeg.groupId,
          x1: seg.x2,
          y1: seg.y,
          x2: nextSeg.x1,
          y2: nextSeg.y,
        });
      }
    }
  }

  const transitionSlope =
    maxTransitionDy > 0 && TRANSITION_AREA_WIDTH > 0
      ? maxTransitionDy / TRANSITION_AREA_WIDTH
      : 0;

  const transitionSegments: ChildLineTransitionSegment[] = rawTransitions.map((tr) => {
    const dy = Math.abs(tr.y2 - tr.y1);
    const width = tr.x2 - tr.x1;
    let points: number[];
    if (dy === 0 || transitionSlope <= 0 || width <= 0) {
      points = [tr.x1, tr.y1, tr.x2, tr.y2];
    } else {
      const slopedWidth = Math.min(width, dy / transitionSlope);
      const horizontalPart = (width - slopedWidth) / 2;
      if (horizontalPart <= 1e-6) {
        points = [tr.x1, tr.y1, tr.x2, tr.y2];
      } else {
        const slopeStartX = tr.x1 + horizontalPart;
        const slopeEndX = tr.x2 - horizontalPart;
        points = [tr.x1, tr.y1, slopeStartX, tr.y1, slopeEndX, tr.y2, tr.x2, tr.y2];
      }
    }
    return {
      ...tr,
      points,
    };
  });

  // Build start/end indicators
  const indicators: ChildLineIndicator[] = [];
  for (let mIdx = 0; mIdx < segmentByMonthAndChild.length; mIdx++) {
    const currMap = segmentByMonthAndChild[mIdx];
    for (const [childId, seg] of currMap.entries()) {
      const hasPrev =
        mIdx === 0
          ? activeInPrevBeforeRange.has(childId)
          : segmentByMonthAndChild[mIdx - 1].has(childId);
      if (!hasPrev) {
        indicators.push({
          childId,
          firstName: seg.firstName,
          lastName: seg.lastName,
          birthDate: seg.birthDate,
          color: seg.color,
          monthKey: seg.monthKey,
          groupId: seg.groupId,
          kind: 'start',
          x: seg.x1,
          y: seg.y,
        });
      }

      const hasNext =
        mIdx === segmentByMonthAndChild.length - 1
          ? activeInNextAfterRange.has(childId)
          : segmentByMonthAndChild[mIdx + 1].has(childId);
      if (!hasNext) {
        indicators.push({
          childId,
          firstName: seg.firstName,
          lastName: seg.lastName,
          birthDate: seg.birthDate,
          color: seg.color,
          monthKey: seg.monthKey,
          groupId: seg.groupId,
          kind: 'end',
          x: seg.x2,
          y: seg.y,
        });
      }
    }
  }

  const lastCol = months[months.length - 1];
  const lastBand = groupBands[groupBands.length - 1];
  const contentWidth = lastCol.coreEndX + CHART_PADDING_RIGHT;
  const contentHeight = lastBand.bottomY + CHART_PADDING_BOTTOM;

  return {
    months,
    yearSpans,
    monthlyOccupancy,
    groupBands,
    coreMonthSegments,
    transitionSegments,
    transitionSlope,
    indicators,
    contentWidth,
    contentHeight,
  };
}

export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 4;
export const DEFAULT_ZOOM = 1;
export const BASE_VISUAL_SCALE = 1.25;
export const ZOOM_PRESETS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 4] as const;

export const AXIS_LEFT_WIDTH = 136;
export const AXIS_TOP_HEIGHT = 54;
export const CONTENT_PADDING_X = 14;
export const CONTENT_PADDING_Y = 12;
export const MIN_VISIBLE_CONTENT_RATIO = 0.1;

export interface Point2D {
  x: number;
  y: number;
}

export interface ContentBounds {
  relLeft: number;
  relRight: number;
  relTop: number;
  relBottom: number;
}

export interface ViewportTransform {
  zoom: number;
  pan: Point2D;
}

export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return DEFAULT_ZOOM;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

export function getNextZoomLevel(currentZoom: number, direction: 'in' | 'out'): number {
  const eps = 1e-3;
  if (direction === 'in') {
    for (const preset of ZOOM_PRESETS) {
      if (preset > currentZoom + eps) {
        return preset;
      }
    }
    return MAX_ZOOM;
  } else {
    for (let i = ZOOM_PRESETS.length - 1; i >= 0; i--) {
      const preset = ZOOM_PRESETS[i];
      if (preset < currentZoom - eps) {
        return preset;
      }
    }
    return MIN_ZOOM;
  }
}

/**
 * Clamps pan offsets (in content-viewport coordinates) so that at least
 * `MIN_VISIBLE_CONTENT_RATIO` (10%) of the scaled child-line content width
 * and height remains visible inside the content viewport (capped at 100% of
 * the viewport if the scaled content is >10x larger than the viewport).
 */
export function clampPan(
  pan: Point2D,
  effectiveScale: number,
  contentBounds: ContentBounds,
  contentViewportWidth: number,
  contentViewportHeight: number
): Point2D {
  const scaledLeft = contentBounds.relLeft * effectiveScale;
  const scaledRight = contentBounds.relRight * effectiveScale;
  const scaledTop = contentBounds.relTop * effectiveScale;
  const scaledBottom = contentBounds.relBottom * effectiveScale;

  const scaledWidth = Math.max(0, scaledRight - scaledLeft);
  const scaledHeight = Math.max(0, scaledBottom - scaledTop);

  const minVisibleX = Math.min(MIN_VISIBLE_CONTENT_RATIO * scaledWidth, contentViewportWidth);
  const minVisibleY = Math.min(MIN_VISIBLE_CONTENT_RATIO * scaledHeight, contentViewportHeight);

  const minX = minVisibleX - scaledRight;
  const maxX = contentViewportWidth - minVisibleX - scaledLeft;
  const minY = minVisibleY - scaledBottom;
  const maxY = contentViewportHeight - minVisibleY - scaledTop;

  const x = minX <= maxX ? Math.min(maxX, Math.max(minX, pan.x)) : 0;
  const y = minY <= maxY ? Math.min(maxY, Math.max(minY, pan.y)) : 0;

  return { x, y };
}

/**
 * Computes the next zoom and pan so that `focalPoint` (in viewport coordinates)
 * stays anchored to the same world-space coordinate.
 */
export function computeZoomAroundPoint(
  currentZoom: number,
  targetZoom: number,
  currentPan: Point2D,
  focalPoint: Point2D
): ViewportTransform {
  const nextZoom = clampZoom(targetZoom);
  const worldX = (focalPoint.x - currentPan.x) / currentZoom;
  const worldY = (focalPoint.y - currentPan.y) / currentZoom;
  return {
    zoom: nextZoom,
    pan: {
      x: focalPoint.x - worldX * nextZoom,
      y: focalPoint.y - worldY * nextZoom,
    },
  };
}

/**
 * Computes simultaneous pinch-zoom and two-finger swipe/pan from two touch points
 * (expressed in viewport-local coordinates).
 */
export function computeTwoFingerTransform(
  prevT1: Point2D,
  prevT2: Point2D,
  currT1: Point2D,
  currT2: Point2D,
  currentZoom: number,
  currentPan: Point2D
): ViewportTransform {
  const prevDist = Math.hypot(prevT2.x - prevT1.x, prevT2.y - prevT1.y);
  const currDist = Math.hypot(currT2.x - currT1.x, currT2.y - currT1.y);
  const prevMid: Point2D = {
    x: (prevT1.x + prevT2.x) / 2,
    y: (prevT1.y + prevT2.y) / 2,
  };
  const currMid: Point2D = {
    x: (currT1.x + currT2.x) / 2,
    y: (currT1.y + currT2.y) / 2,
  };

  const scaleRatio = prevDist > 1e-3 ? currDist / prevDist : 1;
  const nextZoom = clampZoom(currentZoom * scaleRatio);

  const worldX = (prevMid.x - currentPan.x) / currentZoom;
  const worldY = (prevMid.y - currentPan.y) / currentZoom;

  return {
    zoom: nextZoom,
    pan: {
      x: currMid.x - worldX * nextZoom,
      y: currMid.y - worldY * nextZoom,
    },
  };
}
