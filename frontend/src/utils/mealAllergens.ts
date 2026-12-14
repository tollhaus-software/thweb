import { CURRENT_LOCALE, formatDisplayDate, type Locale } from './i18n';
import { formatDateKey, getMondayOfWeek, parseDateKey } from './mealPlan';

export type MealAllergenStatus = 'unspecified' | 'not_relevant' | 'not_finalized' | 'finalized';

export interface MealAllergenComponent {
  name: string;
  allergens: string[];
}

export interface MealAllergenDocumentation {
  pdf_url?: string;
}

export interface MealAllergenCook {
  id: string;
  type: 'parent' | 'employee';
  first_name?: string;
  last_name?: string;
  display_name?: string;
}

export interface MealAllergenDay {
  date: string; // YYYY-MM-DD
  has_allergen_record: boolean;
  cook_parent_id?: string | null;
  cook_employee_id?: string | null;
  cook_custom_name: string;
  cooks?: MealAllergenCook[];
  cook_display_name: string;
  meal_components: MealAllergenComponent[];
  status: MealAllergenStatus;
  documentation: MealAllergenDocumentation;
  plan_cook_name: string;
  plan_cooks?: MealAllergenCook[];
  plan_meal_components: string[];
  has_plan_meal: boolean;
  is_current_user_cooking?: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface MealAllergenSnapshot {
  cooks?: MealAllergenCook[];
  cook_parent_id?: string | null;
  cook_employee_id?: string | null;
  cook_custom_name?: string;
  cook_display_name?: string;
  meal_components?: MealAllergenComponent[];
  status?: MealAllergenStatus;
  documentation?: MealAllergenDocumentation;
}

export interface MealAllergensHistoryEntry {
  id: string;
  cooking_date: string;
  operation: string;
  before_snapshot?: MealAllergenSnapshot | null;
  after_snapshot: MealAllergenSnapshot;
  changed_by?: string | null;
  changed_by_email: string;
  is_kiosk: boolean;
  kiosk_name: string;
  created_at: string;
}

export interface CookOption {
  id: string;
  type: 'parent' | 'employee';
  first_name: string;
  last_name: string;
  display_name: string;
  employee_type?: string;
  family_id?: string | null;
  family_name?: string;
}

export interface MainAllergenDefinition {
  key: string;
  label: string;
  shortLabel: string;
  subtypes?: string;
}

export const MAIN_ALLERGENS: MainAllergenDefinition[] = [
  {
    key: 'gluten',
    label: 'Glutenhaltiges Getreide',
    shortLabel: 'Glutenhaltiges Getreide',
    subtypes: 'Weizen, Dinkel-Weizen, Khorasan-Weizen, Roggen, Gerste, Hafer',
  },
  {
    key: 'eier',
    label: 'Eier',
    shortLabel: 'Eier',
  },
  {
    key: 'laktose',
    label: 'Milch/Laktose',
    shortLabel: 'Milch/Laktose',
  },
  {
    key: 'sellerie',
    label: 'Sellerie',
    shortLabel: 'Sellerie',
  },
  {
    key: 'sesamsamen',
    label: 'Sesamsamen',
    shortLabel: 'Sesamsamen',
  },
  {
    key: 'lupine',
    label: 'Lupine',
    shortLabel: 'Lupine',
  },
  {
    key: 'krebstiere',
    label: 'Krebstiere',
    shortLabel: 'Krebstiere',
  },
  {
    key: 'fisch',
    label: 'Fisch',
    shortLabel: 'Fisch',
  },
  {
    key: 'sojabohnen',
    label: 'Sojabohnen',
    shortLabel: 'Sojabohnen',
  },
  {
    key: 'schalenfruechte',
    label: 'Schalenfrüchte',
    shortLabel: 'Schalenfrüchte',
    subtypes:
      'Mandeln, Haselnüsse, Walnüsse, Cashew-/Kaschunüsse, Pecannüsse, Paranüsse, Macadamianüsse, Pistazien',
  },
  {
    key: 'senf',
    label: 'Senf',
    shortLabel: 'Senf',
  },
  {
    key: 'sulfite',
    label: 'Sulphite/Schwefeldioxid',
    shortLabel: 'Sulphite/Schwefeldioxid',
  },
  {
    key: 'weichtiere',
    label: 'Weichtiere',
    shortLabel: 'Weichtiere',
  },
  {
    key: 'erdnuesse',
    label: 'Erdnüsse',
    shortLabel: 'Erdnüsse',
  },
  {
    key: 'kiwi',
    label: 'Kiwi',
    shortLabel: 'Kiwi',
  },
];

const MAIN_ALLERGEN_MAP = new Map<string, MainAllergenDefinition>(
  MAIN_ALLERGENS.map((a) => [a.key, a])
);

export function getAllergenDisplayLabel(key: string): string {
  const norm = key.toLowerCase().trim();
  if (norm === 'vegetarisch' || norm === 'vegetarian') {
    return 'Vegetarisch';
  }
  if (norm === 'vegan') {
    return 'Vegan';
  }
  if (norm === 'gluten' || norm.startsWith('glutenhaltiges getreide')) {
    return 'Glutenhaltiges Getreide';
  }
  if (
    norm === 'schalenfruechte' ||
    norm === 'schalenfrüchte' ||
    norm.startsWith('schalenfrüchte') ||
    norm.startsWith('schalenfruechte')
  ) {
    return 'Schalenfrüchte';
  }
  if (norm === 'erdnuesse' || norm === 'erdnüsse') {
    return 'Erdnüsse';
  }
  if (norm === 'laktose' || norm === 'milch/laktose') {
    return 'Milch/Laktose';
  }
  if (norm === 'sulfite' || norm === 'sulphite/schwefeldioxid') {
    return 'Sulphite/Schwefeldioxid';
  }
  const found = MAIN_ALLERGEN_MAP.get(norm);
  return found ? found.label : key;
}

export function getAllergenShortLabel(key: string): string {
  return getAllergenDisplayLabel(key);
}

/**
 * Extracts and deduplicates distinct allergens across meal components for a day,
 * ordered canonically by MAIN_ALLERGENS followed by alphabetical for custom ones.
 */
export function getDistinctAllergens(components: MealAllergenComponent[] = []): string[] {
  const seen = new Set<string>();
  for (const c of components) {
    for (const a of c.allergens || []) {
      const trimmed = (a || '').trim();
      if (trimmed) {
        seen.add(trimmed);
      }
    }
  }
  const orderMap = new Map<string, number>(
    MAIN_ALLERGENS.map((m, idx) => [m.key.toLowerCase(), idx])
  );
  return Array.from(seen).sort((a, b) => {
    const idxA = orderMap.has(a.toLowerCase()) ? orderMap.get(a.toLowerCase())! : 999;
    const idxB = orderMap.has(b.toLowerCase()) ? orderMap.get(b.toLowerCase())! : 999;
    if (idxA !== idxB) return idxA - idxB;
    return a.localeCompare(b);
  });
}

export function getAllergenIconKey(name: string): string {
  const norm = (name || '').toLowerCase().trim();
  if (!norm) return 'default';
  if (
    norm === 'gluten' ||
    norm.includes('gluten') ||
    norm.includes('weizen') ||
    norm.includes('dinkel') ||
    norm.includes('roggen') ||
    norm.includes('gerste') ||
    norm.includes('hafer')
  ) {
    return 'gluten';
  }
  if (norm === 'eier' || norm === 'ei' || norm.includes('eier') || norm.includes('hühnerei')) {
    return 'eier';
  }
  if (norm === 'laktose' || norm === 'lactose' || norm.includes('milch') || norm.includes('laktose')) {
    return 'laktose';
  }
  if (norm.includes('sellerie')) {
    return 'sellerie';
  }
  if (norm.includes('sesam')) {
    return 'sesamsamen';
  }
  if (norm.includes('lupin')) {
    return 'lupine';
  }
  if (norm.includes('krebs') || norm.includes('krabbe') || norm.includes('garnele') || norm.includes('shrimp') || norm.includes('hummer')) {
    return 'krebstiere';
  }
  if (norm.includes('fisch')) {
    return 'fisch';
  }
  if (norm.includes('soja')) {
    return 'sojabohnen';
  }
  if (norm.includes('erdnuss') || norm.includes('erdnüss')) {
    return 'erdnuesse';
  }
  if (
    norm.includes('schalenfr') ||
    norm.includes('nüss') ||
    norm.includes('nuss') ||
    norm.includes('mandel') ||
    norm.includes('cashew') ||
    norm.includes('pistazie') ||
    norm.includes('walnuss') ||
    norm.includes('haselnuss') ||
    norm.includes('paranuss') ||
    norm.includes('pecan') ||
    norm.includes('macadamia')
  ) {
    return 'schalenfruechte';
  }
  if (norm.includes('senf')) {
    return 'senf';
  }
  if (norm.includes('sulfit') || norm.includes('sulphit') || norm.includes('schwefeldioxid')) {
    return 'sulfite';
  }
  if (norm.includes('weichtier') || norm.includes('muschel') || norm.includes('schnecke') || norm.includes('auster') || norm.includes('tintenfisch')) {
    return 'weichtiere';
  }
  if (norm.includes('kiwi')) {
    return 'kiwi';
  }
  return 'default';
}

export function isLebensmittelAllergen(name: string, knownFoodList?: string[]): boolean {
  if (!name) return false;
  if (knownFoodList && knownFoodList.some((f) => f.toLowerCase().trim() === name.toLowerCase().trim())) {
    return true;
  }
  const iconKey = getAllergenIconKey(name);
  if (iconKey !== 'default') {
    return true;
  }
  const norm = name.toLowerCase().trim();
  const foodKeywords = [
    'apfel', 'äpfel', 'erdbeer', 'tomate', 'zitrus', 'orange', 'banane',
    'kakao', 'schokolade', 'honig', 'karotte', 'zwiebel', 'knoblauch',
    'lebensmittel', 'nahrung'
  ];
  return foodKeywords.some((kw) => norm.includes(kw));
}

export interface AllergyEntryObject {
  value: string;
  name?: string;
  category?: 'ernaehrung' | 'lebensmittel' | 'andere' | string;
  [key: string]: any;
}

export type AllergyItemValue = string | AllergyEntryObject;

export function getAllergyText(item: AllergyItemValue): string {
  if (typeof item === 'string') return item;
  return item?.name || item?.value || '';
}

export function isDietPreference(nameOrItem: AllergyItemValue): boolean {
  const text = getAllergyText(nameOrItem).toLowerCase().trim();
  if (text === 'vegetarisch' || text === 'vegetarian' || text === 'vegan') {
    return true;
  }
  if (typeof nameOrItem === 'object' && nameOrItem !== null && nameOrItem.category === 'ernaehrung') {
    return true;
  }
  return false;
}

export function getDietDisplayName(item: AllergyItemValue): string {
  const text = getAllergyText(item).toLowerCase().trim();
  if (text === 'vegetarisch' || text === 'vegetarian') return 'Vegetarisch';
  if (text === 'vegan') return 'Vegan';
  return getAllergyText(item);
}

export function getAllergyCategory(item: AllergyItemValue): 'ernaehrung' | 'lebensmittel' | 'andere' | undefined {
  if (typeof item === 'object' && item !== null && item.category) {
    return item.category as 'ernaehrung' | 'lebensmittel' | 'andere';
  }
  const text = getAllergyText(item);
  if (isDietPreference(text)) return 'ernaehrung';
  return isLebensmittelAllergen(text) ? 'lebensmittel' : undefined;
}

export function isKnownFoodAllergy(item: AllergyItemValue): boolean {
  const category = getAllergyCategory(item);
  if (category === 'andere' || category === 'ernaehrung') return false;
  const text = getAllergyText(item);
  return getAllergenIconKey(text) !== 'default';
}

export function sortAllergiesList<T extends AllergyItemValue>(items: T[]): T[] {
  const getSortRank = (item: T): number => {
    const cat = getAllergyCategory(item);
    if (cat === 'ernaehrung' || isDietPreference(item)) return 0;
    if (isKnownFoodAllergy(item)) return 1;
    if (cat === 'lebensmittel') return 2;
    return 3;
  };

  return [...items].sort((a, b) => {
    const rankA = getSortRank(a);
    const rankB = getSortRank(b);
    if (rankA !== rankB) return rankA - rankB;
    return 0;
  });
}

export const ALLERGEN_COLORS: Record<string, string> = {
  gluten: '#d97706', // Golden amber (wheat)
  krebstiere: '#ea580c', // Coral red (crustaceans/shrimp)
  eier: '#eab308', // Egg yolk golden yellow
  fisch: '#0284c7', // Ocean blue (fish)
  erdnuesse: '#c2410c', // Peanut warm roasted brown
  sojabohnen: '#65a30d', // Edamame soy green
  laktose: '#0ea5e9', // Milk sky blue
  schalenfruechte: '#92400e', // Walnut / tree nut brown
  sellerie: '#16a34a', // Celery crisp green
  senf: '#ca8a04', // Mustard seed yellow
  sesamsamen: '#b45309', // Toasted sesame amber
  sulfite: '#e11d48', // Wine ruby red
  lupine: '#9333ea', // Lupine flower purple
  weichtiere: '#4f46e5', // Mollusc deep sea indigo
  kiwi: '#059669', // Fresh kiwi emerald green
};

export function getAllergenColor(allergenKey: string): string {
  const norm = allergenKey.toLowerCase().trim();
  return ALLERGEN_COLORS[norm] || '#64748b';
}

export function getAllergenBgColor(allergenKey: string): string {
  const color = getAllergenColor(allergenKey);
  return `${color}18`;
}

/**
 * Generates the Mon-Fri week rows for a given year and month (0-indexed).
 * Includes every Mon-Fri week that contains at least one weekday (Mon-Fri) in the target month:
 * - Omits a leading week if its Mon-Fri falls entirely in the previous month (when the 1st is Sat or Sun).
 * - Continues through the last week whose Monday is on or before the last day of the month.
 */
export function getMonth5WeeksDays(year: number, month: number): Date[][] {
  const firstOfMonth = new Date(year, month, 1);
  const lastOfMonth = new Date(year, month + 1, 0);

  let monday = getMondayOfWeek(firstOfMonth);
  const firstFriday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 4);
  if (firstFriday < firstOfMonth) {
    monday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 7);
  }

  const weeks: Date[][] = [];
  while (monday <= lastOfMonth) {
    const weekDays: Date[] = [];
    for (let d = 0; d < 5; d++) {
      weekDays.push(new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + d));
    }
    weeks.push(weekDays);
    monday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 7);
  }
  return weeks;
}

export function getMonth5WeeksFlatDays(year: number, month: number): Date[] {
  return getMonth5WeeksDays(year, month).flat();
}

export function formatMonthYearLabel(
  year: number,
  month: number,
  locale: Locale = CURRENT_LOCALE
): string {
  const monthNamesDe = [
    'Januar',
    'Februar',
    'März',
    'April',
    'Mai',
    'Juni',
    'Juli',
    'August',
    'September',
    'Oktober',
    'November',
    'Dezember',
  ];
  const monthNamesEn = [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  ];
  const names = locale === 'en' ? monthNamesEn : monthNamesDe;
  const normalized = new Date(year, month, 1);
  return `${names[normalized.getMonth()]} ${normalized.getFullYear()}`;
}

/**
 * Given a Date, returns the effective weekday Date for the Mon-Fri meal plan calendar:
 * - Monday through Friday return the same date (at local midnight)
 * - Saturday (+2 days) and Sunday (+1 day) advance to the upcoming Monday
 */
export function getEffectiveTodayForMealCalendar(now: Date = new Date()): Date {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const day = d.getDay();
  if (day === 6) {
    d.setDate(d.getDate() + 2);
  } else if (day === 0) {
    d.setDate(d.getDate() + 1);
  }
  return d;
}

/**
 * Given a Date, returns the { year, month } whose 5-week (25 Mon-Fri boxes) grid contains that date.
 */
export function getMonthForDateIn5WeekGrid(date: Date): { year: number; month: number } {
  const y = date.getFullYear();
  const m = date.getMonth();
  const flatDays = getMonth5WeeksFlatDays(y, m);
  const lastFriday = flatDays[flatDays.length - 1];
  if (formatDateKey(date) > formatDateKey(lastFriday)) {
    const nextMonth = new Date(y, m + 1, 1);
    return { year: nextMonth.getFullYear(), month: nextMonth.getMonth() };
  }
  return { year: y, month: m };
}

export type DayBgVariant = 'finalized' | 'not_finalized_upcoming' | 'overdue' | 'default';

export type AllergensBadgeState = 'finalized' | 'in_progress' | 'none';

/**
 * Determines the allergens status badge state for a day:
 * - 'finalized' when status is 'finalized'
 * - 'in_progress' when at least one meal component exists and status is not 'finalized' or 'not_relevant'
 * - 'none' otherwise
 */
export function getAllergensBadgeState(day: {
  status?: MealAllergenStatus | string;
  has_allergen_record?: boolean;
  meal_components?: MealAllergenComponent[];
}): AllergensBadgeState {
  const status = day.status || 'unspecified';
  if (status === 'finalized') {
    return 'finalized';
  }
  if (status === 'not_relevant') {
    return 'none';
  }
  const hasComponents = Array.isArray(day.meal_components) && day.meal_components.length > 0;
  if (hasComponents && (status === 'not_finalized' || Boolean(day.has_allergen_record))) {
    return 'in_progress';
  }
  return 'none';
}

/**
 * Checks whether an allergens badge (finalized or in-progress) should be shown for a day.
 */
export function hasAllergensEntered(day: {
  status?: MealAllergenStatus | string;
  has_allergen_record?: boolean;
  meal_components?: MealAllergenComponent[];
}): boolean {
  return getAllergensBadgeState(day) !== 'none';
}

/**
 * Finds the date (YYYY-MM-DD) of the signed-in user's next cooking duty (on or after todayKey).
 */
export function findNextUserCookingDate(
  days: Array<{ date: string; is_current_user_cooking?: boolean }>,
  todayKey: string = formatDateKey(new Date())
): string | null {
  let nextDate: string | null = null;
  for (const d of days) {
    if (d.is_current_user_cooking && d.date >= todayKey) {
      if (!nextDate || d.date < nextDate) {
        nextDate = d.date;
      }
    }
  }
  return nextDate;
}

/**
 * Determines the background color variant for a day box in the month/week overview.
 * Cells are no longer colored by allergen status; status is indicated via the "✓ Allergene" badge.
 */
export function getDayBgVariant(
  _day: { date: string; status?: MealAllergenStatus | string; has_plan_meal?: boolean },
  _todayKey: string = formatDateKey(new Date())
): DayBgVariant {
  return 'default';
}

export function createEmptyMealAllergenDay(dateStr: string): MealAllergenDay {
  return {
    date: dateStr,
    has_allergen_record: false,
    cook_parent_id: null,
    cook_employee_id: null,
    cook_custom_name: '',
    cooks: [],
    cook_display_name: '',
    meal_components: [],
    status: 'unspecified',
    documentation: {},
    plan_cook_name: '',
    plan_meal_components: [],
    has_plan_meal: false,
  };
}

/**
 * Formats one or more cooks into a display name.
 * If two people with the same surname are cooking, formats them as "GivenNameA & GivenNameB CommonSurname".
 */
export function formatCooksDisplayName(
  cooks: Array<{ first_name?: string; last_name?: string; display_name?: string }>
): string {
  if (!cooks || cooks.length === 0) return '';
  if (cooks.length === 1) {
    const c = cooks[0];
    if (c.display_name && c.display_name.trim()) return c.display_name.trim();
    return `${(c.first_name || '').trim()} ${(c.last_name || '').trim()}`.trim();
  }

  const result: string[] = [];
  let i = 0;
  while (i < cooks.length) {
    const cur = cooks[i];
    const curFirst = (cur.first_name || '').trim();
    const curLast = (cur.last_name || '').trim();
    if (curLast !== '' && curFirst !== '') {
      const sameLastFirsts = [curFirst];
      let j = i + 1;
      while (j < cooks.length) {
        const nextFirst = (cooks[j].first_name || '').trim();
        const nextLast = (cooks[j].last_name || '').trim();
        if (nextLast.toLowerCase() === curLast.toLowerCase() && nextFirst !== '') {
          sameLastFirsts.push(nextFirst);
          j++;
        } else {
          break;
        }
      }
      if (sameLastFirsts.length === 2) {
        result.push(`${sameLastFirsts[0]} & ${sameLastFirsts[1]} ${curLast}`);
        i = j;
        continue;
      } else if (sameLastFirsts.length > 2) {
        const prefix = sameLastFirsts.slice(0, -1).join(', ');
        result.push(`${prefix} & ${sameLastFirsts[sameLastFirsts.length - 1]} ${curLast}`);
        i = j;
        continue;
      }
    }
    const disp = (cur.display_name || '').trim() || `${curFirst} ${curLast}`.trim();
    if (disp) {
      result.push(disp);
    }
    i++;
  }
  return result.join(', ');
}

export function getCookOptionKey(opt: { type: 'parent' | 'employee'; id: string }): string {
  return `${opt.type}:${opt.id}`;
}

/**
 * Sorts eligible cook options according to:
 * 0. Already selected cooks (if prioritizedKeys is provided) first
 * 1. Employees with employee_type === 'cook' first
 * 2. Parents after that, ordered alphabetically by canonical family_name (and within their family, alphabetically by given name)
 * 3. Remaining employees after that.
 */
export function sortCookOptions(
  options: CookOption[],
  prioritizedKeys?: Set<string>
): CookOption[] {
  const getGroupRank = (opt: CookOption): number => {
    if (opt.type === 'employee' && opt.employee_type === 'cook') return 1;
    if (opt.type === 'parent') return 2;
    return 3;
  };

  return [...options].sort((a, b) => {
    if (prioritizedKeys && prioritizedKeys.size > 0) {
      const aPri = prioritizedKeys.has(getCookOptionKey(a));
      const bPri = prioritizedKeys.has(getCookOptionKey(b));
      if (aPri && !bPri) return -1;
      if (!aPri && bPri) return 1;
    }

    const rankA = getGroupRank(a);
    const rankB = getGroupRank(b);
    if (rankA !== rankB) return rankA - rankB;

    if (rankA === 2) {
      // Parents: ordered alphabetically by canonical family_name, then family_id, then first_name
      const famA = (a.family_name || a.last_name || '').trim();
      const famB = (b.family_name || b.last_name || '').trim();
      const famCmp = famA.localeCompare(famB, 'de', { sensitivity: 'base' });
      if (famCmp !== 0) return famCmp;
      if (a.family_id && b.family_id && a.family_id !== b.family_id) {
        return a.family_id.localeCompare(b.family_id);
      }
      const fnCmp = (a.first_name || '').trim().localeCompare((b.first_name || '').trim(), 'de', {
        sensitivity: 'base',
      });
      if (fnCmp !== 0) return fnCmp;
      return (a.last_name || '').trim().localeCompare((b.last_name || '').trim(), 'de', {
        sensitivity: 'base',
      });
    }

    const fnCmp = (a.first_name || '').trim().localeCompare((b.first_name || '').trim(), 'de', {
      sensitivity: 'base',
    });
    if (fnCmp !== 0) return fnCmp;
    return (a.last_name || '').trim().localeCompare((b.last_name || '').trim(), 'de', {
      sensitivity: 'base',
    });
  });
}

/**
 * Matches a cook name from the meal plan against available parent/employee cook options.
 */
export function matchCookFromPlan(
  planCookName: string,
  cookOptions: CookOption[]
): {
  cook_parent_id: string | null;
  cook_employee_id: string | null;
  cook_custom_name: string;
  cooks: MealAllergenCook[];
} {
  const trimmed = (planCookName || '').trim();
  if (!trimmed) {
    return { cook_parent_id: null, cook_employee_id: null, cook_custom_name: '', cooks: [] };
  }
  const lower = trimmed.toLowerCase();

  // 1. Exact full display name match
  const exactFull = cookOptions.find((o) => o.display_name.toLowerCase() === lower);
  if (exactFull) {
    return {
      cook_parent_id: exactFull.type === 'parent' ? exactFull.id : null,
      cook_employee_id: exactFull.type === 'employee' ? exactFull.id : null,
      cook_custom_name: '',
      cooks: [
        {
          id: exactFull.id,
          type: exactFull.type,
          first_name: exactFull.first_name,
          last_name: exactFull.last_name,
          display_name: exactFull.display_name,
        },
      ],
    };
  }

  // 2. Unique first name match
  const firstNameMatches = cookOptions.filter((o) => o.first_name.trim().toLowerCase() === lower);
  if (firstNameMatches.length === 1) {
    const match = firstNameMatches[0];
    return {
      cook_parent_id: match.type === 'parent' ? match.id : null,
      cook_employee_id: match.type === 'employee' ? match.id : null,
      cook_custom_name: '',
      cooks: [
        {
          id: match.id,
          type: match.type,
          first_name: match.first_name,
          last_name: match.last_name,
          display_name: match.display_name,
        },
      ],
    };
  }

  return {
    cook_parent_id: null,
    cook_employee_id: null,
    cook_custom_name: trimmed,
    cooks: [],
  };
}

function getNormalizedCookNames(day: MealAllergenDay): string[] {
  const names = new Set<string>();
  for (const raw of [day.cook_display_name, day.cook_custom_name, day.plan_cook_name]) {
    const norm = (raw || '').trim().toLowerCase();
    if (norm) {
      names.add(norm);
    }
  }
  for (const c of day.cooks || []) {
    const disp = (c.display_name || `${c.first_name || ''} ${c.last_name || ''}`).trim().toLowerCase();
    if (disp) names.add(disp);
  }
  return Array.from(names);
}

export function isSameCook(a: MealAllergenDay, b: MealAllergenDay): boolean {
  if (a.cooks && a.cooks.length > 0 && b.cooks && b.cooks.length > 0) {
    const keysA = new Set(a.cooks.map((c) => `${c.type}:${c.id}`));
    for (const cb of b.cooks) {
      if (keysA.has(`${cb.type}:${cb.id}`)) {
        return true;
      }
    }
  }
  if (a.cook_parent_id && b.cook_parent_id && a.cook_parent_id === b.cook_parent_id) {
    return true;
  }
  if (a.cook_employee_id && b.cook_employee_id && a.cook_employee_id === b.cook_employee_id) {
    return true;
  }
  const namesA = getNormalizedCookNames(a);
  const namesB = getNormalizedCookNames(b);
  if (namesA.length === 0 || namesB.length === 0) {
    return false;
  }
  for (const na of namesA) {
    for (const nb of namesB) {
      if (na === nb) {
        return true;
      }
    }
  }
  return false;
}

function getBigrams(str: string): string[] {
  const s = str.toLowerCase().replace(/\s+/g, ' ').trim();
  if (s.length === 0) return [];
  if (s.length === 1) return [s];
  const bigrams: string[] = [];
  for (let i = 0; i < s.length - 1; i++) {
    bigrams.push(s.slice(i, i + 2));
  }
  return bigrams;
}

/**
 * Computes similarity [0..1] between two lists of meal component strings.
 */
export function computeMealComponentsSimilarity(
  componentsA: string[],
  componentsB: string[]
): number {
  const textA = componentsA
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
    .join(' ');
  const textB = componentsB
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
    .join(' ');

  if (!textA && !textB) return 1;
  if (!textA || !textB) return 0;
  if (textA === textB) return 1;

  const bigramsA = getBigrams(textA);
  const bigramsB = getBigrams(textB);
  if (bigramsA.length === 0 || bigramsB.length === 0) return 0;

  const countsB = new Map<string, number>();
  for (const bg of bigramsB) {
    countsB.set(bg, (countsB.get(bg) || 0) + 1);
  }

  let intersection = 0;
  for (const bg of bigramsA) {
    const count = countsB.get(bg) || 0;
    if (count > 0) {
      intersection++;
      countsB.set(bg, count - 1);
    }
  }

  return (2 * intersection) / (bigramsA.length + bigramsB.length);
}

export function getDayComponentStrings(day: MealAllergenDay): string[] {
  if (day.meal_components && day.meal_components.length > 0) {
    return day.meal_components.map((c) => c.name).filter((n) => n.trim() !== '');
  }
  return (day.plan_meal_components || []).filter((n) => n.trim() !== '');
}

/**
 * Suggests the last 3 entries where the same cook cooked,
 * sorted by similarity of the meal component strings with today's meal component strings (from the meal plan).
 */
export function getSuggestedEntriesForCook(
  targetDay: MealAllergenDay,
  allEntries: MealAllergenDay[]
): MealAllergenDay[] {
  const candidates = allEntries.filter((entry) => {
    if (entry.date === targetDay.date) return false;
    if (!isSameCook(targetDay, entry)) return false;
    const comps = getDayComponentStrings(entry);
    return comps.length > 0 || entry.has_allergen_record;
  });

  // Sort by date descending to get the last 3 entries where the same cook cooked
  const sortedByDateDesc = [...candidates].sort((a, b) => b.date.localeCompare(a.date));
  const lastThree = sortedByDateDesc.slice(0, 3);

  // Today's meal component strings from the meal plan (or fallback to current meal_components)
  const targetStrings =
    targetDay.plan_meal_components && targetDay.plan_meal_components.length > 0
      ? targetDay.plan_meal_components
      : getDayComponentStrings(targetDay);

  // Sort the 3 entries by similarity with today's meal component strings (descending)
  return lastThree.sort((a, b) => {
    const simA = computeMealComponentsSimilarity(targetStrings, getDayComponentStrings(a));
    const simB = computeMealComponentsSimilarity(targetStrings, getDayComponentStrings(b));
    if (Math.abs(simB - simA) > 1e-6) {
      return simB - simA;
    }
    return b.date.localeCompare(a.date);
  });
}

/**
 * Combines source meal components and allergens into target meal components.
 */
export function combineMealComponents(
  targetComponents: MealAllergenComponent[],
  sourceComponents: MealAllergenComponent[]
): MealAllergenComponent[] {
  const result: MealAllergenComponent[] = targetComponents.map((c) => ({
    name: c.name,
    allergens: [...c.allergens],
  }));

  for (const src of sourceComponents) {
    const srcNameNorm = src.name.trim().toLowerCase();
    const existing = result.find((r) => r.name.trim().toLowerCase() === srcNameNorm);
    if (existing) {
      const set = new Set(existing.allergens);
      for (const a of src.allergens) {
        if (a.trim()) {
          set.add(a.trim());
        }
      }
      existing.allergens = Array.from(set);
    } else if (src.name.trim() !== '') {
      result.push({
        name: src.name.trim(),
        allergens: [...src.allergens],
      });
    }
  }

  return result;
}

/**
 * Replaces target meal components with a copy of source meal components.
 */
export function replaceMealComponents(
  sourceComponents: MealAllergenComponent[]
): MealAllergenComponent[] {
  return sourceComponents.map((c) => ({
    name: c.name.trim(),
    allergens: [...c.allergens],
  }));
}

/**
 * Checks whether a day matches a fulltext search query (cook name, meal components, allergens, or date).
 */
export function doesDayMatchSearch(day: MealAllergenDay, query: string): boolean {
  const trimmed = (query || '').trim().toLowerCase();
  if (!trimmed) return false;

  const searchableParts: string[] = [
    day.date,
    formatDisplayDate(parseDateKey(day.date)),
    day.cook_display_name || '',
    day.cook_custom_name || '',
    day.plan_cook_name || '',
    ...(day.plan_meal_components || []),
  ];

  for (const comp of day.meal_components || []) {
    searchableParts.push(comp.name);
    for (const allergen of comp.allergens || []) {
      searchableParts.push(allergen);
      searchableParts.push(getAllergenDisplayLabel(allergen));
      searchableParts.push(getAllergenShortLabel(allergen));
    }
  }

  const haystack = searchableParts.join(' ').toLowerCase();
  const terms = trimmed.split(/\s+/).filter(Boolean);
  return terms.every((term) => haystack.includes(term));
}

/**
 * Finds the most recent day matching the fulltext search query.
 */
export function findMostRecentMatchingDay(
  entries: MealAllergenDay[],
  query: string,
  excludeDate?: string
): MealAllergenDay | null {
  const matches = entries.filter(
    (d) => d.date !== excludeDate && doesDayMatchSearch(d, query)
  );
  if (matches.length === 0) return null;
  matches.sort((a, b) => b.date.localeCompare(a.date));
  return matches[0];
}

export interface AllergyCountItem {
  name: string;
  count: number;
  category?: 'ernaehrung' | 'lebensmittel' | 'andere' | string;
  is_food?: boolean;
}

export interface GroupAllergySummaryItem {
  group_id: number;
  group_name: string;
  allergies: string[];
  food_allergies?: string[];
  items?: AllergyCountItem[];
  counts?: Record<string, number>;
}

export interface AllergiesMatchContext {
  date?: string;
  groups: GroupAllergySummaryItem[];
  employees: string[];
  food_employees?: string[];
  employee_items?: AllergyCountItem[];
  employee_counts?: Record<string, number>;
}

/**
 * Checks whether an allergen and an allergy match (case-insensitive).
 * Supports exact text match, main allergen key vs label/shortLabel,
 * and allergen icon category normalization.
 */
export function allergensMatch(allergenA: string, allergenB: string): boolean {
  const cleanA = (allergenA || '').trim().toLowerCase();
  const cleanB = (allergenB || '').trim().toLowerCase();
  if (!cleanA || !cleanB) return false;

  // 1. Direct case-insensitive string equality
  if (cleanA === cleanB) return true;

  // 2. Normalized display label equality
  const labelA = getAllergenDisplayLabel(cleanA).trim().toLowerCase();
  const labelB = getAllergenDisplayLabel(cleanB).trim().toLowerCase();
  if (labelA === labelB) return true;

  // 3. Icon category equality (e.g. 'gluten' vs 'weizen', 'laktose' vs 'milch', 'erdnuesse' vs 'erdnuss')
  const iconA = getAllergenIconKey(cleanA);
  const iconB = getAllergenIconKey(cleanB);
  if (iconA !== 'default' && iconB !== 'default' && iconA === iconB) {
    return true;
  }

  // 4. Accent-insensitive comparison for custom strings (e.g. Äpfel vs äpfel)
  if (cleanA.localeCompare(cleanB, undefined, { sensitivity: 'base' }) === 0) {
    return true;
  }

  return false;
}

/**
 * Given a meal component allergen and an allergies context (groups & employees),
 * returns the list of group names and/or 'Mitarbeitende' where this allergen matches an allergy.
 */
export function findMatchingGroupsForComponentAllergen(
  allergen: string,
  context?: AllergiesMatchContext | null,
  employeeLabel: string = 'Mitarbeitende'
): string[] {
  if (!context || !allergen) return [];
  const matches: string[] = [];

  for (const grp of context.groups || []) {
    if (grp.allergies && grp.allergies.some((a) => allergensMatch(a, allergen))) {
      const gName = grp.group_name || `Gruppe ${grp.group_id}`;
      if (!matches.includes(gName)) {
        matches.push(gName);
      }
    }
  }

  if (context.employees && context.employees.some((a) => allergensMatch(a, allergen))) {
    if (!matches.includes(employeeLabel)) {
      matches.push(employeeLabel);
    }
  }

  return matches;
}

/**
 * Given a known allergy (from a group or employees) and a list of meal components,
 * returns the names of the meal components that contain an allergen matching this allergy.
 */
export function findMatchingComponentsForAllergy(
  allergy: string,
  mealComponents?: MealAllergenComponent[] | null
): string[] {
  if (!mealComponents || !allergy) return [];
  const matches: string[] = [];

  for (const comp of mealComponents) {
    if (comp.allergens && comp.allergens.some((a) => allergensMatch(a, allergy))) {
      const name = comp.name?.trim() || 'Komponente';
      if (!matches.includes(name)) {
        matches.push(name);
      }
    }
  }

  return matches;
}

/**
 * Given a list of meal components and an allergies context (groups & employees),
 * returns each affected group (and/or 'Mitarbeitende') along with the deduplicated
 * matching meal allergens for that group.
 */
export interface AffectedGroupAllergens {
  groupKey: string;
  groupName: string;
  allergens: string[];
}

export function findAffectedGroupsForMealComponents(
  mealComponents: MealAllergenComponent[] = [],
  context?: AllergiesMatchContext | null,
  employeeLabel: string = 'Mitarbeitende'
): AffectedGroupAllergens[] {
  if (!context || !mealComponents || mealComponents.length === 0) return [];

  const distinctMealAllergens: string[] = [];
  const seenAllergens = new Set<string>();
  for (const comp of mealComponents) {
    for (const raw of comp.allergens || []) {
      const trimmed = (raw || '').trim();
      if (trimmed && !seenAllergens.has(trimmed.toLowerCase())) {
        seenAllergens.add(trimmed.toLowerCase());
        distinctMealAllergens.push(trimmed);
      }
    }
  }
  if (distinctMealAllergens.length === 0) return [];

  const result: AffectedGroupAllergens[] = [];

  for (const grp of context.groups || []) {
    const groupAllergies = (grp.allergies || []).filter((a) => !isDietPreference(a));
    if (groupAllergies.length === 0) continue;
    const matched = distinctMealAllergens.filter((mealAllergen) =>
      groupAllergies.some((a) => allergensMatch(a, mealAllergen))
    );
    if (matched.length > 0) {
      result.push({
        groupKey: `group-${grp.group_id}`,
        groupName: grp.group_name || `Gruppe ${grp.group_id}`,
        allergens: matched,
      });
    }
  }

  const empAllergies = (context.employees || []).filter((a) => !isDietPreference(a));
  if (empAllergies.length > 0) {
    const matched = distinctMealAllergens.filter((mealAllergen) =>
      empAllergies.some((a) => allergensMatch(a, mealAllergen))
    );
    if (matched.length > 0) {
      result.push({
        groupKey: 'employees',
        groupName: employeeLabel,
        allergens: matched,
      });
    }
  }

  return result;
}

/**
 * Given a group's known food allergies and the day's meal components,
 * returns each affected meal component along with the deduplicated display labels
 * of matching allergens in that component.
 */
export interface GroupComponentAllergenMatch {
  componentName: string;
  allergens: string[];
}

export function findComponentMatchesForAllergies(
  foodAllergies: string[] = [],
  mealComponents?: MealAllergenComponent[] | null
): GroupComponentAllergenMatch[] {
  if (!mealComponents || mealComponents.length === 0 || !foodAllergies || foodAllergies.length === 0) {
    return [];
  }

  const matches: GroupComponentAllergenMatch[] = [];

  for (const comp of mealComponents) {
    const compAllergens = comp.allergens || [];
    if (compAllergens.length === 0) continue;

    const matchedLabels: string[] = [];
    const seenLabels = new Set<string>();
    for (const compAllergen of compAllergens) {
      const matchedAllergy = foodAllergies.find((allergy) => allergensMatch(allergy, compAllergen));
      if (matchedAllergy) {
        const label = getAllergenDisplayLabel(matchedAllergy);
        const normLabel = label.toLowerCase();
        if (!seenLabels.has(normLabel)) {
          seenLabels.add(normLabel);
          matchedLabels.push(label);
        }
      }
    }

    if (matchedLabels.length > 0) {
      matches.push({
        componentName: comp.name?.trim() || 'Komponente',
        allergens: matchedLabels,
      });
    }
  }

  return matches;
}

/**
 * Abbreviates a meal component name to maxLetters (default 16) if it's longer than that.
 */
export function abbreviateComponentName(name: string, maxLetters = 16): string {
  if (!name || name.length <= maxLetters) return name || '';
  return `${name.slice(0, maxLetters).trimEnd()}...`;
}

/**
 * Calculates Levenshtein edit distance between two strings.
 */
export function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  let curr = new Array<number>(n + 1);

  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      if (a[i - 1] === b[j - 1]) {
        curr[j] = prev[j - 1];
      } else {
        curr[j] = 1 + Math.min(prev[j], curr[j - 1], prev[j - 1]);
      }
    }
    const temp = prev;
    prev = curr;
    curr = temp;
  }
  return prev[n];
}

/**
 * Checks whether candidate component matches an existing component:
 * case-insensitive, allowing up to maxDistance (default 2) edit distance.
 * For very short strings (< 4 chars), exact case-insensitive match is required
 * to prevent false positives (e.g. "Ei" vs "Eis", "Reis" vs "Mais").
 */
export function isComponentMatch(
  candidate: string,
  existing: string,
  maxDistance = 2
): boolean {
  const c = candidate.trim().toLowerCase();
  const e = existing.trim().toLowerCase();
  if (!c || !e) return false;
  if (c === e) return true;

  const minLen = Math.min(c.length, e.length);
  if (minLen < 4) {
    return false;
  }
  const allowedDistance = minLen === 4 ? 1 : maxDistance;
  return levenshteinDistance(c, e) <= allowedDistance;
}

/**
 * Checks if a candidate component name is already present in a list of existing component names.
 */
export function isComponentAlreadyPresent(
  candidate: string,
  existingComponentNames: string[],
  maxDistance = 2
): boolean {
  return existingComponentNames.some((existing) =>
    isComponentMatch(candidate, existing, maxDistance)
  );
}

// Regex to split on connecting words and common separators
// Connecting words: und, mit, auf, an, dazu, oder, sowie, and, with, on, or, m., u., w/
// Delimiters: ,, ;, /, &, +
const CONNECTING_WORDS_REGEX =
  /\b(?:und|mit|auf|an|dazu|oder|sowie|and|with|on|or)\b|[+,;&/]|\bm\.\s*|\bu\.\s*|\bw\/\s*/gi;

const IS_STANDALONE_CONNECTING_WORD_REGEX =
  /^(?:und|mit|auf|an|dazu|oder|sowie|and|with|on|or|m\.|u\.|w\/)$/i;

function cleanProposalPiece(piece: string): string {
  return piece
    .replace(/^[\s\-_:;,./+&]+|[\s\-_:;,./+&]+$/g, '')
    .trim();
}

/**
 * Extracts proposed meal components from Kochplan text entries.
 * Splits on connecting words ("mit", "und", "auf", etc.) and delimiters,
 * proposing the individual sub-words as well as the full original entry (if compound),
 * while excluding standalone connecting words and punctuation.
 */
export function extractKochplanProposals(planComponents: string[] = []): string[] {
  const proposals: string[] = [];
  const seen = new Set<string>();

  for (const raw of planComponents) {
    if (!raw || !raw.trim()) continue;

    let hasValidSubPiece = false;
    const parts = raw.split(CONNECTING_WORDS_REGEX);
    for (const part of parts) {
      const cleaned = cleanProposalPiece(part);
      if (!cleaned || IS_STANDALONE_CONNECTING_WORD_REGEX.test(cleaned)) {
        continue;
      }
      hasValidSubPiece = true;
      const lower = cleaned.toLowerCase();
      if (!seen.has(lower)) {
        seen.add(lower);
        proposals.push(cleaned);
      }
    }

    // Also include the full original entry (e.g. "Kartoffeln mit Ei") if it contains valid food components
    if (hasValidSubPiece) {
      const fullCleaned = cleanProposalPiece(raw);
      if (fullCleaned) {
        const fullLower = fullCleaned.toLowerCase();
        if (!seen.has(fullLower)) {
          seen.add(fullLower);
          proposals.push(fullCleaned);
        }
      }
    }
  }

  return proposals;
}

/**
 * Returns available Kochplan proposals that are not already present in the existing components
 * (case-insensitive and allowing up to maxDistance edit distance).
 */
export function getAvailableKochplanProposals(
  planComponents: string[] = [],
  existingComponentNames: string[] = [],
  maxDistance = 2
): string[] {
  const proposals = extractKochplanProposals(planComponents);
  return proposals.filter(
    (proposal) => !isComponentAlreadyPresent(proposal, existingComponentNames, maxDistance)
  );
}



