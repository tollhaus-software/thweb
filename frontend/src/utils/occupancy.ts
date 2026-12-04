import type { Family, Child, ChildGroupChange } from '../types/family';
import { getGroupShortLabel } from './childGroup';
import { t, formatDisplayDate, compareBirthDates } from './i18n';

export const CORE_MONTH_AREA_WIDTH = 20;
export const TRANSITION_AREA_WIDTH = 20;
export const CHILD_LINE_DISTANCE = 14;

export const OCCUPANCY_GROUP_IDS = [1, 2, 3] as const;
export type OccupancyGroupId = (typeof OCCUPANCY_GROUP_IDS)[number];

export const MIN_GROUP_SLOTS: Record<OccupancyGroupId, number> = {
  1: 10, // Kleine Gruppe
  2: 15, // Große Gruppe
  3: 16, // Hort
};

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
export const INLINE_LABEL_FONT_SIZE = 6.4;
export const INLINE_LABEL_PADDING_X = 3;

export const CHILD_LINE_COLORS = [
  '#2563eb', // royal blue
  '#dc2626', // crimson red
  '#059669', // emerald green
  '#d97706', // amber
  '#7c3aed', // violet
  '#0891b2', // cyan
  '#db2777', // magenta/pink
  '#65a30d', // olive/lime green
  '#ea580c', // burnt orange
  '#4f46e5', // indigo
  '#0d9488', // teal
  '#c026d3', // fuchsia
  '#b45309', // ochre/brown
  '#0284c7', // cerulean sky
  '#e11d48', // rose
  '#15803d', // forest green
  '#9333ea', // purple
  '#be123c', // ruby
  '#0369a1', // deep ocean blue
  '#475569', // slate
  '#16a34a', // leaf green
  '#ca8a04', // mustard gold
  '#6366f1', // periwinkle
  '#ec4899', // bright pink
  '#14b8a6', // turquoise
  '#c2410c', // copper rust
  '#8b5cf6', // amethyst
  '#0ea5e9', // sky blue
  '#d946ef', // bright orchid
  '#78716c', // warm stone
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
  shortLabel: string;
  topY: number;
  bottomY: number;
  height: number;
  maxChildCount: number;
  slotCount: number;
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
  displayName: string;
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
  displayName: string;
  birthDate: string;
  color: string;
  fromMonthKey: string;
  toMonthKey: string;
  fromGroupId: OccupancyGroupId;
  toGroupId: OccupancyGroupId;
  /** Exact change_date ISO string when fromGroupId !== toGroupId */
  groupChangeDate?: string;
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
  displayName: string;
  birthDate: string;
  color: string;
  monthKey: string;
  groupId: OccupancyGroupId;
  kind: 'start' | 'end';
  x: number;
  y: number;
}

export interface ChildLineInlineLabel {
  childId: string;
  displayName: string;
  birthDate: string;
  color: string;
  monthKey: string;
  groupId: OccupancyGroupId;
  x: number;
  y: number;
  width: number;
}

export interface ChildLineFlatRun {
  childId: string;
  displayName: string;
  birthDate: string;
  color: string;
  groupId: OccupancyGroupId;
  slotIndex: number;
  y: number;
  leftX: number;
  rightX: number;
  labelWidth: number;
  startMonthIndex: number;
  endMonthIndex: number;
}

export interface VisibleWorldRect {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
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
  flatRuns: ChildLineFlatRun[];
  inlineLabels: ChildLineInlineLabel[];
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

  // Default end: 24 months total (current + next childcare year, ending in August two years after startYear)
  const endYear = startYear + 2;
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

export function getOccupancyGroupAxisShortLabel(groupId: OccupancyGroupId): string {
  switch (groupId) {
    case 1:
      return 'KlGr';
    case 2:
      return 'GrGr';
    case 3:
      return 'Hort';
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

/**
 * Returns the month key whose core month area is closest to `worldX`.
 * Inside a core month area, returns that month.
 * Inside a transition period between two consecutive months, returns the closer month
 * (breaking exact midpoint ties in favor of the target/right month).
 */
export function findClosestMonthKey(
  months: MonthColumnLayout[],
  worldX: number
): string | null {
  if (months.length === 0 || !Number.isFinite(worldX)) {
    return null;
  }

  let bestKey = months[0].month.key;
  let bestDist = Math.abs(worldX - months[0].coreCenterX);

  for (let i = 1; i < months.length; i++) {
    const col = months[i];
    const dist = Math.abs(worldX - col.coreCenterX);
    if (dist <= bestDist + 1e-6) {
      bestDist = dist;
      bestKey = col.month.key;
    }
  }

  return bestKey;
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

/**
 * Deterministic FNV-1a 32-bit string hash used for stable child -> color mapping.
 */
export function hashChildColorKey(key: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Assigns each child in `families` a stable, recognizable color from `CHILD_LINE_COLORS`
 * based on a hash of their name (and birth date for same-name disambiguation), while nudging
 * away from immediate birth-date neighbors so adjacent lines never share the exact same color.
 * Because it runs across all children in `families`, colors stay invariant across timespan changes.
 */
export function computeChildColorMap(families: Family[]): Map<string, string> {
  const allChildren: Array<
    Pick<MonthlyOccupancyChild, 'childId' | 'firstName' | 'lastName' | 'birthDate'>
  > = [];
  for (const fam of families) {
    for (const ch of fam.children || []) {
      allChildren.push({
        childId: ch.id,
        firstName: (ch.first_name || '').trim() || '-',
        lastName: (ch.last_name || '').trim(),
        birthDate: ch.birth_date || '',
      });
    }
  }

  allChildren.sort(compareChildrenYoungerFirst);

  const colorMap = new Map<string, string>();
  const paletteLen = CHILD_LINE_COLORS.length;
  let prevIdx = -1;
  let prevPrevIdx = -1;

  for (const ch of allChildren) {
    const fn = ch.firstName.toLocaleLowerCase('de');
    const ln = ch.lastName.toLocaleLowerCase('de');
    const bd = ch.birthDate.split('T')[0];
    const hashKey = fn || ln || bd ? `${fn}|${ln}|${bd}` : ch.childId;

    let idx = hashChildColorKey(hashKey) % paletteLen;
    while (idx === prevIdx || idx === prevPrevIdx) {
      idx = (idx + 1) % paletteLen;
    }

    colorMap.set(ch.childId, CHILD_LINE_COLORS[idx]);
    prevPrevIdx = prevIdx;
    prevIdx = idx;
  }

  return colorMap;
}

export function computeChildDisplayNames(families: Family[]): Map<string, string> {
  const allChildren: Array<{ id: string; firstName: string; lastName: string }> = [];
  for (const fam of families) {
    for (const ch of fam.children || []) {
      allChildren.push({
        id: ch.id,
        firstName: (ch.first_name || '').trim() || '-',
        lastName: (ch.last_name || '').trim(),
      });
    }
  }

  const byFirstName = new Map<string, Array<{ id: string; firstName: string; lastName: string }>>();
  for (const ch of allChildren) {
    const key = ch.firstName.toLocaleLowerCase('de');
    const bucket = byFirstName.get(key);
    if (bucket) {
      bucket.push(ch);
    } else {
      byFirstName.set(key, [ch]);
    }
  }

  const result = new Map<string, string>();
  for (const bucket of byFirstName.values()) {
    if (bucket.length === 1) {
      result.set(bucket[0].id, bucket[0].firstName);
      continue;
    }

    for (const ch of bucket) {
      const last = ch.lastName;
      if (!last) {
        result.set(ch.id, ch.firstName);
        continue;
      }

      const others = bucket.filter((o) => o.id !== ch.id);
      let prefixLen = 1;
      while (prefixLen < last.length) {
        const prefixLower = last.slice(0, prefixLen).toLocaleLowerCase('de');
        const collides = others.some(
          (o) => o.lastName.slice(0, prefixLen).toLocaleLowerCase('de') === prefixLower
        );
        if (!collides) break;
        prefixLen += 1;
      }

      if (prefixLen < last.length) {
        result.set(ch.id, `${ch.firstName} ${last.slice(0, prefixLen)}.`);
      } else {
        result.set(ch.id, `${ch.firstName} ${last}`);
      }
    }
  }

  return result;
}

/**
 * Formats a child's age rounded down to full months at the beginning of `monthKey` (YYYY-MM-01)
 * as `<years>j<months>m`, or null if birthDate is missing/invalid.
 */
export function formatChildAgeAtMonthStart(birthDate: string, monthKey: string): string | null {
  if (!birthDate || !monthKey) return null;
  const datePart = birthDate.split('T')[0];
  const [bY, bM, bD] = datePart.split('-').map((v) => parseInt(v, 10));
  const [rY, rM] = monthKey.split('-').map((v) => parseInt(v, 10));
  if (isNaN(bY) || isNaN(bM) || isNaN(bD) || isNaN(rY) || isNaN(rM)) {
    return null;
  }

  let totalMonths = (rY - bY) * 12 + (rM - bM);
  if (bD > 1) {
    totalMonths -= 1;
  }
  if (totalMonths < 0) {
    totalMonths = 0;
  }
  const years = Math.floor(totalMonths / 12);
  const months = totalMonths % 12;
  return `${years}j${months}m`;
}

export function formatChildHoverTitle(
  displayName: string,
  birthDate: string,
  monthKey: string
): string {
  const age = formatChildAgeAtMonthStart(birthDate, monthKey);
  return age ? `${displayName} (${age})` : displayName;
}

export function getGroupChangeDateInMonth(
  changes: ChildGroupChange[] | undefined,
  monthKey: string,
  targetGroup: OccupancyGroupId
): string | null {
  if (!changes || changes.length === 0) return null;
  const [y, m] = monthKey.split('-').map((v) => parseInt(v, 10));
  if (isNaN(y) || isNaN(m) || m < 1 || m > 12) return null;

  const lastDay = new Date(y, m, 0).getDate();
  const monthStart = `${monthKey}-01`;
  const monthEnd = `${monthKey}-${String(lastDay).padStart(2, '0')}`;

  const matching = changes
    .filter((c) => {
      const d = (c.change_date || '').split('T')[0];
      return d >= monthStart && d <= monthEnd && c.target_group === targetGroup;
    })
    .sort((a, b) =>
      (a.change_date || '').split('T')[0].localeCompare((b.change_date || '').split('T')[0])
    );

  return matching.length > 0 ? matching[matching.length - 1].change_date : null;
}

export function estimateInlineLabelWidth(
  text: string,
  fontSize: number = INLINE_LABEL_FONT_SIZE
): number {
  let units = 0;
  for (const ch of text) {
    if ('ilIjtfr.,!| '.includes(ch)) {
      units += 0.34;
    } else if ('mwMW'.includes(ch)) {
      units += 0.85;
    } else if (ch >= 'A' && ch <= 'Z') {
      units += 0.68;
    } else {
      units += 0.56;
    }
  }
  return Math.ceil(units * fontSize);
}

/**
 * Subtracts a list of horizontal cutout intervals [left, right] from a horizontal line [x1, x2],
 * returning the remaining visible horizontal segments.
 */
export function subtractHorizontalCutouts(
  x1: number,
  x2: number,
  cutouts: Array<{ left: number; right: number }>
): Array<[number, number]> {
  if (x2 <= x1) return [];
  if (cutouts.length === 0) return [[x1, x2]];

  const relevant = cutouts
    .filter((c) => c.right > x1 && c.left < x2)
    .sort((a, b) => a.left - b.left);
  if (relevant.length === 0) return [[x1, x2]];

  const spans: Array<[number, number]> = [];
  let cursor = x1;
  for (const cut of relevant) {
    if (cut.left > cursor + 0.25) {
      spans.push([cursor, Math.min(x2, cut.left)]);
    }
    if (cut.right > cursor) {
      cursor = cut.right;
    }
    if (cursor >= x2) break;
  }
  if (cursor < x2 - 0.25) {
    spans.push([cursor, x2]);
  }
  return spans;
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
      flatRuns: [],
      inlineLabels: [],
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
    const slotCount = Math.max(MIN_GROUP_SLOTS[groupId], maxChildCount);
    const linesSpan = slotCount > 0 ? (slotCount - 1) * CHILD_LINE_DISTANCE : 0;
    const height = Math.max(MIN_GROUP_BAND_HEIGHT, GROUP_PADDING_Y * 2 + linesSpan);
    const topY = cursorY;
    const bottomY = topY + height;
    const band: GroupBandLayout = {
      groupId,
      label: getOccupancyGroupLabel(groupId),
      shortLabel: getOccupancyGroupAxisShortLabel(groupId),
      topY,
      bottomY,
      height,
      maxChildCount,
      slotCount,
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
  const childColorMap = computeChildColorMap(families);

  const displayNameMap = computeChildDisplayNames(families);
  const childChangesMap = new Map<string, ChildGroupChange[]>();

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
      childChangesMap.set(ch.id, ch.group_changes || []);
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
          displayName: displayNameMap.get(ch.childId) || ch.firstName,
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
        const groupChangeDate =
          seg.groupId !== nextSeg.groupId
            ? getGroupChangeDateInMonth(
                childChangesMap.get(childId),
                nextSeg.monthKey,
                nextSeg.groupId
              ) || undefined
            : undefined;
        rawTransitions.push({
          childId,
          firstName: seg.firstName,
          lastName: seg.lastName,
          displayName: seg.displayName,
          birthDate: seg.birthDate,
          color: seg.color,
          fromMonthKey: seg.monthKey,
          toMonthKey: nextSeg.monthKey,
          fromGroupId: seg.groupId,
          toGroupId: nextSeg.groupId,
          groupChangeDate,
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
  const startIndicatorKeys = new Set<string>();
  const endIndicatorKeys = new Set<string>();
  for (let mIdx = 0; mIdx < segmentByMonthAndChild.length; mIdx++) {
    const currMap = segmentByMonthAndChild[mIdx];
    for (const [childId, seg] of currMap.entries()) {
      const hasPrev =
        mIdx === 0
          ? activeInPrevBeforeRange.has(childId)
          : segmentByMonthAndChild[mIdx - 1].has(childId);
      if (!hasPrev) {
        startIndicatorKeys.add(`${childId}@${mIdx}`);
        indicators.push({
          childId,
          firstName: seg.firstName,
          lastName: seg.lastName,
          displayName: seg.displayName,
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
        endIndicatorKeys.add(`${childId}@${mIdx}`);
        indicators.push({
          childId,
          firstName: seg.firstName,
          lastName: seg.lastName,
          displayName: seg.displayName,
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

  // Collect maximal contiguous flat horizontal runs per child (never overlapping sloped transitions or indicators)
  const flatRuns: ChildLineFlatRun[] = [];
  for (const ch of sortedActiveChildren) {
    const childId = ch.childId;
    let mIdx = 0;
    while (mIdx < segmentByMonthAndChild.length) {
      const startSeg = segmentByMonthAndChild[mIdx].get(childId);
      if (!startSeg) {
        mIdx += 1;
        continue;
      }

      // Extend maximal contiguous flat horizontal run (identical y and groupId)
      let endIdx = mIdx;
      while (endIdx + 1 < segmentByMonthAndChild.length) {
        const nextSeg = segmentByMonthAndChild[endIdx + 1].get(childId);
        if (!nextSeg || nextSeg.y !== startSeg.y || nextSeg.groupId !== startSeg.groupId) {
          break;
        }
        endIdx += 1;
      }

      const endSeg = segmentByMonthAndChild[endIdx].get(childId)!;
      const runLeftX =
        startSeg.x1 +
        (startIndicatorKeys.has(`${childId}@${mIdx}`) ? START_END_INDICATOR_RADIUS + 4 : 2);
      const runRightX =
        endSeg.x2 -
        (endIndicatorKeys.has(`${childId}@${endIdx}`) ? START_END_INDICATOR_RADIUS + 4 : 2);

      const cutoutWidth =
        estimateInlineLabelWidth(startSeg.displayName, INLINE_LABEL_FONT_SIZE) +
        INLINE_LABEL_PADDING_X * 2;

      if (runRightX > runLeftX) {
        flatRuns.push({
          childId,
          displayName: startSeg.displayName,
          birthDate: startSeg.birthDate,
          color: startSeg.color,
          groupId: startSeg.groupId,
          slotIndex: startSeg.slotIndex,
          y: startSeg.y,
          leftX: runLeftX,
          rightX: runRightX,
          labelWidth: cutoutWidth,
          startMonthIndex: mIdx,
          endMonthIndex: endIdx,
        });
      }

      mIdx = endIdx + 1;
    }
  }

  const inlineLabels = computeVisibleInlineLabels(flatRuns, months, {
    minX: -Infinity,
    maxX: Infinity,
    minY: -Infinity,
    maxY: Infinity,
  });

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
    flatRuns,
    inlineLabels,
    contentWidth,
    contentHeight,
  };
}

/**
 * Computes at most ONE in-line label per child within the currently visible world viewport,
 * vertically aligned around the horizontal center of the visible chart area.
 * Only when a child's line has a transition (or starts/ends) blocking the centered position
 * does that child's label shift left or right onto the nearest visible flat horizontal run
 * (never overlapping sloped transitions or start/end indicators).
 */
export function computeVisibleInlineLabels(
  flatRuns: ChildLineFlatRun[],
  months: MonthColumnLayout[],
  visibleRect: VisibleWorldRect
): ChildLineInlineLabel[] {
  if (flatRuns.length === 0 || months.length === 0) {
    return [];
  }

  const chartMinX = months[0].coreStartX;
  const chartMaxX = months[months.length - 1].coreEndX;
  const hasFiniteX = Number.isFinite(visibleRect.minX) && Number.isFinite(visibleRect.maxX);
  const edgeMargin = hasFiniteX
    ? Math.min(4, Math.max(0, (visibleRect.maxX - visibleRect.minX) * 0.05))
    : 0;
  const visibleChartMinX = hasFiniteX
    ? Math.max(chartMinX, visibleRect.minX + edgeMargin)
    : chartMinX;
  const visibleChartMaxX = hasFiniteX
    ? Math.min(chartMaxX, visibleRect.maxX - edgeMargin)
    : chartMaxX;
  const targetCenterX = (visibleChartMinX + visibleChartMaxX) / 2;
  const minMargin = 2;

  interface CandidateRun {
    run: ChildLineFlatRun;
    cx: number;
    distToCenter: number;
    visWidth: number;
  }

  const bestByChild = new Map<string, CandidateRun>();

  for (const run of flatRuns) {
    if (run.y < visibleRect.minY || run.y > visibleRect.maxY) {
      continue;
    }

    const visLeft = hasFiniteX ? Math.max(run.leftX, visibleRect.minX + edgeMargin) : run.leftX;
    const visRight = hasFiniteX ? Math.min(run.rightX, visibleRect.maxX - edgeMargin) : run.rightX;
    const visWidth = visRight - visLeft;

    if (visWidth < run.labelWidth + minMargin * 2) {
      continue;
    }

    const minCx = visLeft + run.labelWidth / 2 + minMargin;
    const maxCx = visRight - run.labelWidth / 2 - minMargin;
    const cx = Math.max(minCx, Math.min(maxCx, targetCenterX));
    const distToCenter = Math.abs(cx - targetCenterX);

    const existing = bestByChild.get(run.childId);
    if (!existing) {
      bestByChild.set(run.childId, { run, cx, distToCenter, visWidth });
      continue;
    }

    const distDiff = distToCenter - existing.distToCenter;
    if (distDiff < -1e-3) {
      bestByChild.set(run.childId, { run, cx, distToCenter, visWidth });
    } else if (Math.abs(distDiff) <= 1e-3 && visWidth > existing.visWidth + 1e-3) {
      bestByChild.set(run.childId, { run, cx, distToCenter, visWidth });
    }
  }

  const labels: ChildLineInlineLabel[] = [];
  for (const { run, cx } of bestByChild.values()) {
    let closestIdx = run.startMonthIndex;
    let bestDist = Infinity;
    for (let i = run.startMonthIndex; i <= run.endMonthIndex; i++) {
      const dist = Math.abs(months[i].coreCenterX - cx);
      if (dist < bestDist) {
        bestDist = dist;
        closestIdx = i;
      }
    }

    labels.push({
      childId: run.childId,
      displayName: run.displayName,
      birthDate: run.birthDate,
      color: run.color,
      monthKey: months[closestIdx].month.key,
      groupId: run.groupId,
      x: cx,
      y: run.y,
      width: run.labelWidth,
    });
  }

  return labels;
}

export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 4;
export const DEFAULT_ZOOM = 1;
export const BASE_VISUAL_SCALE = 1.5625;
export const ZOOM_PRESETS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 4] as const;

export const AXIS_LEFT_WIDTH = 90;
export const AXIS_TOP_HEIGHT = 54;
export const CONTENT_PADDING_X = 14;
export const CONTENT_PADDING_Y = 12;
export const MIN_VISIBLE_CONTENT_RATIO = 0.1;
export const MAX_TOP_LEFT_GAP_RATIO = 0.03;

export const SCROLLBAR_SIZE = 14;
export const SCROLLBAR_TRACK_PADDING = 2;
export const SCROLLBAR_MIN_THUMB_SIZE = 28;
export const KEYBOARD_SCROLL_STEP = 60;

export interface Point2D {
  x: number;
  y: number;
}

export interface ScrollbarAxisMetrics {
  totalContentSize: number;
  maxScroll: number;
  scrollOffset: number;
  canScroll: boolean;
  thumbSize: number;
  thumbOffset: number;
  maxThumbOffset: number;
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

export interface OccupancyVisualPinnedState {
  childId: string;
  monthKey: string | null;
  title: string;
  lines: string[];
  color: string;
  x: number;
  y: number;
  isGroupChangeTransition?: boolean;
  fromMonthKey?: string;
  toMonthKey?: string;
}

export interface OccupancyVisualSnapshot {
  startYear: number;
  startMonth: string;
  endYear: number;
  endMonth: string;
  viewport: ViewportTransform;
  pinned: OccupancyVisualPinnedState | null;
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
 * Clamps pan offsets (in content-viewport coordinates):
 * - Dragging up/left keeps at least `MIN_VISIBLE_CONTENT_RATIO` (10%) of the scaled
 *   child-line content width and height visible inside the content viewport.
 * - Dragging down/right allows at most `MAX_TOP_LEFT_GAP_RATIO` (3%) blank gap
 *   between the top/left axes and the top-left corner of the child-line content.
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

  const maxGapX = MAX_TOP_LEFT_GAP_RATIO * contentViewportWidth;
  const maxGapY = MAX_TOP_LEFT_GAP_RATIO * contentViewportHeight;

  const minX = minVisibleX - scaledRight;
  const maxX = Math.max(0, maxGapX - scaledLeft);
  const minY = minVisibleY - scaledBottom;
  const maxY = Math.max(0, maxGapY - scaledTop);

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

/**
 * Computes scrollbar geometry and current scroll state for a single axis (horizontal or vertical)
 * relative to the natural content extent `[0, totalContentSize]`.
 */
export function computeScrollbarMetrics(
  panOffset: number,
  viewportSize: number,
  totalContentSize: number,
  trackLength: number,
  minThumbSize: number = SCROLLBAR_MIN_THUMB_SIZE
): ScrollbarAxisMetrics {
  const safeViewport = Math.max(0, viewportSize);
  const safeContent = Math.max(0, totalContentSize);
  const safeTrack = Math.max(0, trackLength);
  const maxScroll = Math.max(0, safeContent - safeViewport);
  const canScroll = maxScroll > 0.5 && safeTrack > 0;

  if (!canScroll) {
    return {
      totalContentSize: safeContent,
      maxScroll: 0,
      scrollOffset: 0,
      canScroll: false,
      thumbSize: 0,
      thumbOffset: 0,
      maxThumbOffset: 0,
    };
  }

  const scrollOffset = Math.min(maxScroll, Math.max(0, -panOffset));
  const visibleRatio = Math.min(1, safeViewport / safeContent);
  const thumbSize = Math.min(
    safeTrack,
    Math.max(Math.min(minThumbSize, safeTrack), Math.round(safeTrack * visibleRatio))
  );
  const maxThumbOffset = Math.max(0, safeTrack - thumbSize);
  const thumbOffset = maxThumbOffset > 0 ? (scrollOffset / maxScroll) * maxThumbOffset : 0;

  return {
    totalContentSize: safeContent,
    maxScroll,
    scrollOffset,
    canScroll: true,
    thumbSize,
    thumbOffset,
    maxThumbOffset,
  };
}

/**
 * Maps a scrollbar thumb offset within `[0, maxThumbOffset]` back to a pan coordinate in `[-maxScroll, 0]`.
 */
export function computePanFromThumbOffset(
  thumbOffset: number,
  maxThumbOffset: number,
  maxScroll: number
): number {
  if (maxScroll <= 0 || maxThumbOffset <= 0) {
    return 0;
  }
  const clampedThumb = Math.min(maxThumbOffset, Math.max(0, thumbOffset));
  const scrollOffset = (clampedThumb / maxThumbOffset) * maxScroll;
  return Math.abs(scrollOffset) < 1e-6 ? 0 : -scrollOffset;
}

/**
 * Applies a keyboard scroll pan delta (`deltaPan.x < 0` scrolls right, `deltaPan.y < 0` scrolls down),
 * stopping cleanly at the natural content edges `[-maxScroll, 0]` while allowing smooth return
 * if the viewport was previously overscrolled via drag/wheel.
 */
export function computeKeyboardScrollPan(
  currentPan: Point2D,
  deltaPan: Point2D,
  effectiveScale: number,
  contentBounds: ContentBounds,
  contentViewportWidth: number,
  contentViewportHeight: number
): Point2D {
  const totalContentWidth = (contentBounds.relRight + CONTENT_PADDING_X) * effectiveScale;
  const totalContentHeight = (contentBounds.relBottom + CONTENT_PADDING_Y) * effectiveScale;
  const maxScrollX = Math.max(0, totalContentWidth - contentViewportWidth);
  const maxScrollY = Math.max(0, totalContentHeight - contentViewportHeight);

  const stepAxis = (curr: number, delta: number, maxScroll: number): number => {
    if (delta === 0) return curr;
    const minPan = -maxScroll;
    const maxPan = 0;
    if (delta < 0) {
      if (curr <= minPan) return curr;
      return Math.max(minPan, curr + delta);
    }
    if (curr >= maxPan) return curr;
    return Math.min(maxPan, curr + delta);
  };

  const rawNext = {
    x: stepAxis(currentPan.x, deltaPan.x, maxScrollX),
    y: stepAxis(currentPan.y, deltaPan.y, maxScrollY),
  };

  const clamped = clampPan(
    rawNext,
    effectiveScale,
    contentBounds,
    contentViewportWidth,
    contentViewportHeight
  );

  return {
    x: Math.abs(clamped.x) < 1e-6 ? 0 : clamped.x,
    y: Math.abs(clamped.y) < 1e-6 ? 0 : clamped.y,
  };
}
