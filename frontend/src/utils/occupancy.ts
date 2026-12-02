import type { Family, Child, ChildGroupChange } from '../types/family';
import { getGroupShortLabel } from './childGroup';
import { t, formatDisplayDate, compareBirthDates } from './i18n';

export interface OccupancyChildEntry {
  childId: string;
  firstName: string;
  lastName: string;
  birthDate: string;
  startingGroupLabel: string;
  changeLabels: string[];
  displayLine: string;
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
