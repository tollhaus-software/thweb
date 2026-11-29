import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { ChevronLeft, ChevronRight, Search, Check, Utensils } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useIsMobile } from '../../hooks/useIsMobile';
import { t, CURRENT_LOCALE } from '../../utils/i18n';
import {
  formatDateKey,
  parseDateKey,
  getMondayOfWeek,
  getWeekDays,
  getISOWeekNumber,
  formatWeekRange,
  formatDayHeader,
} from '../../utils/mealPlan';
import {
  type MealAllergenDay,
  createEmptyMealAllergenDay,
  getMonth5WeeksFlatDays,
  formatMonthYearLabel,
  getMonthForDateIn5WeekGrid,
  getEffectiveTodayForMealCalendar,
  getDayBgVariant,
  getAllergensBadgeState,
  findNextUserCookingDate,
  getAllergenShortLabel,
  getDistinctAllergens,
  doesDayMatchSearch,
  findMostRecentMatchingDay,
} from '../../utils/mealAllergens';
import { fetchWithSWR, getCachedData, hasCachedData } from '../../utils/dataCache';

const AllergensInProgressIcon: React.FC<{ size?: number }> = ({ size = 12 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    data-testid="allergens-in-progress-icon"
  >
    {/* Solid right half of the circle */}
    <path d="M 12 2.5 A 9.5 9.5 0 0 1 12 21.5" />
    {/* Dashed left half of the circle */}
    <path d="M 12 21.5 A 9.5 9.5 0 0 1 12 2.5" strokeDasharray="1.6 3.3" />
    {/* Checkmark inside */}
    <path d="M 8.2 12.3 L 10.9 15 L 16 9.5" />
  </svg>
);

interface MealAllergensCalendarViewProps {
  onSelectDay: (day: MealAllergenDay) => void;
  initialDate?: Date;
  todayDate?: Date;
  highlightedDate?: string | null;
  enableSearch?: boolean;
  allEntries?: MealAllergenDay[];
  excludeDateFromSearchJump?: string;
  refreshTrigger?: number;
  testIdPrefix?: string;
}

export const MealAllergensCalendarView: React.FC<MealAllergensCalendarViewProps> = ({
  onSelectDay,
  initialDate,
  todayDate,
  highlightedDate = null,
  enableSearch = false,
  allEntries = [],
  excludeDateFromSearchJump,
  refreshTrigger = 0,
  testIdPrefix = 'meal-allergens',
}) => {
  const { token } = useAuth();
  const isMobile = useIsMobile();

  const [selectedYearMonth, setSelectedYearMonth] = useState<{ year: number; month: number }>(() => {
    const base = initialDate || getEffectiveTodayForMealCalendar();
    return getMonthForDateIn5WeekGrid(base);
  });

  const [selectedMonday, setSelectedMonday] = useState<Date>(() => {
    const base = initialDate || getEffectiveTodayForMealCalendar();
    return getMondayOfWeek(base);
  });

  useEffect(() => {
    if (!initialDate) return;
    setSelectedYearMonth(getMonthForDateIn5WeekGrid(initialDate));
    setSelectedMonday(getMondayOfWeek(initialDate));
  }, [initialDate]);

  const visibleDates = useMemo(() => {
    if (isMobile) {
      return getWeekDays(selectedMonday);
    }
    return getMonth5WeeksFlatDays(selectedYearMonth.year, selectedYearMonth.month);
  }, [isMobile, selectedMonday, selectedYearMonth]);

  const startDateKey = formatDateKey(visibleDates[0]);
  const endDateKey = formatDateKey(visibleDates[visibleDates.length - 1]);
  const rangeCacheKey = `/api/meal-allergens?start_date=${encodeURIComponent(startDateKey)}&end_date=${encodeURIComponent(endDateKey)}`;

  const [daysMap, setDaysMap] = useState<Record<string, MealAllergenDay>>(
    () => getCachedData<Record<string, MealAllergenDay>>(rangeCacheKey) || {}
  );
  const [globalNextCookingDate, setGlobalNextCookingDate] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(() => !hasCachedData(rangeCacheKey));
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [activeJumpedDate, setActiveJumpedDate] = useState<string | null>(null);

  const todayObj = todayDate || new Date();
  const todayKey = formatDateKey(todayObj);
  const effectiveTodayObj = useMemo(() => getEffectiveTodayForMealCalendar(todayObj), [todayObj]);
  const effectiveTodayKey = formatDateKey(effectiveTodayObj);

  useEffect(() => {
    let ignore = false;
    const fetchAllForNextCooking = async () => {
      try {
        const headers: Record<string, string> = {};
        if (token) {
          headers['Authorization'] = `Bearer ${token}`;
        }
        const data = await fetchWithSWR<MealAllergenDay[]>(
          '/api/meal-allergens?all=true',
          async () => {
            const res = await fetch('/api/meal-allergens?all=true', { headers });
            if (!res.ok) return [];
            return res.json();
          },
          { forceRefresh: true }
        );
        if (!ignore && Array.isArray(data)) {
          setGlobalNextCookingDate(findNextUserCookingDate(data, todayKey));
        }
      } catch {
        // ignore
      }
    };
    void fetchAllForNextCooking();
    return () => {
      ignore = true;
    };
  }, [token, refreshTrigger, todayKey]);

  useEffect(() => {
    const cached = getCachedData<Record<string, MealAllergenDay>>(rangeCacheKey);
    if (cached) {
      setDaysMap(cached);
      setLoading(false);
    } else {
      setLoading(true);
    }
    let ignore = false;
    const fetchRange = async () => {
      try {
        const headers: Record<string, string> = {};
        if (token) {
          headers['Authorization'] = `Bearer ${token}`;
        }
        const nextMap = await fetchWithSWR<Record<string, MealAllergenDay>>(
          rangeCacheKey,
          async () => {
            const res = await fetch(rangeCacheKey, { headers });
            if (!res.ok) {
              throw new Error(`Failed to fetch meal allergens (${res.status})`);
            }
            const data: MealAllergenDay[] = await res.json();
            const map: Record<string, MealAllergenDay> = {};
            for (const d of data) {
              map[d.date] = d;
            }
            return map;
          },
          { forceRefresh: true }
        );
        if (!ignore) {
          setDaysMap(nextMap);
          setLoading(false);
        }
      } catch (err) {
        if (!ignore) {
          console.error('Error loading meal allergens range:', err);
          setLoading(false);
        }
      }
    };

    void fetchRange();
    return () => {
      ignore = true;
    };
  }, [rangeCacheKey, token, refreshTrigger]);

  const handlePrevMonth = useCallback(() => {
    setSelectedYearMonth((prev) => {
      const d = new Date(prev.year, prev.month - 1, 1);
      return { year: d.getFullYear(), month: d.getMonth() };
    });
  }, []);

  const handleNextMonth = useCallback(() => {
    setSelectedYearMonth((prev) => {
      const d = new Date(prev.year, prev.month + 1, 1);
      return { year: d.getFullYear(), month: d.getMonth() };
    });
  }, []);

  const handlePrevWeek = useCallback(() => {
    setSelectedMonday((prev) => {
      const next = new Date(prev.getFullYear(), prev.getMonth(), prev.getDate() - 7);
      return next;
    });
  }, []);

  const handleNextWeek = useCallback(() => {
    setSelectedMonday((prev) => {
      const next = new Date(prev.getFullYear(), prev.getMonth(), prev.getDate() + 7);
      return next;
    });
  }, []);

  const handleJumpToday = useCallback(() => {
    const target = getEffectiveTodayForMealCalendar(todayDate || new Date());
    setSelectedYearMonth(getMonthForDateIn5WeekGrid(target));
    setSelectedMonday(getMondayOfWeek(target));
  }, [todayDate]);

  const handleConfirmSearchJump = useCallback(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed) return;

    // Combine allEntries and currently loaded daysMap
    const combinedMap = new Map<string, MealAllergenDay>();
    for (const entry of allEntries) {
      combinedMap.set(entry.date, entry);
    }
    for (const [k, v] of Object.entries(daysMap)) {
      combinedMap.set(k, v);
    }

    const match = findMostRecentMatchingDay(
      Array.from(combinedMap.values()),
      trimmed,
      excludeDateFromSearchJump
    );
    if (match) {
      const matchDate = parseDateKey(match.date);
      setSelectedYearMonth(getMonthForDateIn5WeekGrid(matchDate));
      setSelectedMonday(getMondayOfWeek(matchDate));
      setActiveJumpedDate(match.date);
    }
  }, [searchQuery, allEntries, daysMap, excludeDateFromSearchJump]);

  useEffect(() => {
    if (!highlightedDate) return;
    const el = document.querySelector<HTMLElement>(
      `[data-testid="${testIdPrefix}-day-box-${highlightedDate}"]`
    );
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [highlightedDate, testIdPrefix]);

  const { week: weekNo } = getISOWeekNumber(selectedMonday);
  const weekRangeStr = formatWeekRange(selectedMonday);
  const monthYearLabel = formatMonthYearLabel(selectedYearMonth.year, selectedYearMonth.month);

  const nextUserCookingDate = useMemo(() => {
    const candidates: Array<{ date: string; is_current_user_cooking?: boolean }> = [
      ...allEntries,
      ...Object.values(daysMap),
    ];
    if (globalNextCookingDate) {
      candidates.push({ date: globalNextCookingDate, is_current_user_cooking: true });
    }
    return findNextUserCookingDate(candidates, todayKey);
  }, [allEntries, daysMap, globalNextCookingDate, todayKey]);

  const weekdayHeaders =
    CURRENT_LOCALE === 'en'
      ? ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']
      : ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag'];

  return (
    <div className="meal-allergens-calendar-wrapper" data-testid={`${testIdPrefix}-calendar`}>
      <div className="meal-allergens-controls">
        <div className="meal-allergens-controls-left">
          {!isMobile ? (
            <div className="meal-allergens-selector" data-testid={`${testIdPrefix}-month-selector`}>
              <button
                type="button"
                className="meal-allergens-nav-arrow"
                onClick={handlePrevMonth}
                aria-label={t('previousMonth')}
                title={t('previousMonth')}
                data-testid={`${testIdPrefix}-prev-month`}
              >
                <ChevronLeft size={18} />
              </button>
              <div className="meal-allergens-period-label" data-testid={`${testIdPrefix}-month-label`}>
                {monthYearLabel}
              </div>
              <button
                type="button"
                className="meal-allergens-nav-arrow"
                onClick={handleNextMonth}
                aria-label={t('nextMonth')}
                title={t('nextMonth')}
                data-testid={`${testIdPrefix}-next-month`}
              >
                <ChevronRight size={18} />
              </button>
            </div>
          ) : (
            <div className="meal-allergens-selector" data-testid={`${testIdPrefix}-week-selector`}>
              <button
                type="button"
                className="meal-allergens-nav-arrow"
                onClick={handlePrevWeek}
                aria-label={t('previousWeek')}
                title={t('previousWeek')}
                data-testid={`${testIdPrefix}-prev-week`}
              >
                <ChevronLeft size={18} />
              </button>
              <div className="meal-allergens-period-label" data-testid={`${testIdPrefix}-week-label`}>
                {t('calendarWeek')} {weekNo} ({weekRangeStr})
              </div>
              <button
                type="button"
                className="meal-allergens-nav-arrow"
                onClick={handleNextWeek}
                aria-label={t('nextWeek')}
                title={t('nextWeek')}
                data-testid={`${testIdPrefix}-next-week`}
              >
                <ChevronRight size={18} />
              </button>
            </div>
          )}

          <button
            type="button"
            className="meal-allergens-today-btn"
            onClick={handleJumpToday}
            data-testid={`${testIdPrefix}-today-btn`}
          >
            {t('today')}
          </button>
        </div>

        {enableSearch && (
          <div className="meal-allergens-search-bar">
            <div className="meal-allergens-search-input-wrap">
              <input
                type="text"
                className="meal-allergens-search-input"
                placeholder={t('copySearchPlaceholder')}
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setActiveJumpedDate(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleConfirmSearchJump();
                  }
                }}
                data-testid={`${testIdPrefix}-search-input`}
              />
            </div>
            <button
              type="button"
              className="meal-allergens-nav-arrow"
              onClick={handleConfirmSearchJump}
              title={t('copySearchJumpBtn')}
              aria-label={t('copySearchJumpBtn')}
              data-testid={`${testIdPrefix}-search-confirm`}
            >
              <Search size={16} />
            </button>
          </div>
        )}
      </div>

      <div className="meal-allergens-calendar-sheet" data-testid={`${testIdPrefix}-calendar-sheet`}>
        {!isMobile && (
          <div className="meal-allergens-weekday-headers" data-testid={`${testIdPrefix}-weekday-headers`}>
            {weekdayHeaders.map((dayLabel) => (
              <div key={dayLabel} className="meal-allergens-weekday-header">
                {dayLabel}
              </div>
            ))}
          </div>
        )}

        <div
          className={`meal-allergens-grid ${isMobile ? 'mobile-week-stack' : ''}`}
          data-testid={`${testIdPrefix}-grid`}
          data-loading={loading}
        >
        {visibleDates.map((dateObj) => {
          const dateKey = formatDateKey(dateObj);
          const dayData = daysMap[dateKey] || createEmptyMealAllergenDay(dateKey);
          const bgVariant = getDayBgVariant(dayData, todayKey);
          const allergensBadgeState = getAllergensBadgeState(dayData);
          const showAllergensBadge = allergensBadgeState !== 'none';
          const { dayName, dateStr } = formatDayHeader(dateObj);
          const isMatched = enableSearch && doesDayMatchSearch(dayData, searchQuery);
          const isHighlighted = highlightedDate === dateKey;
          const isActiveJump = enableSearch && activeJumpedDate === dateKey;
          const isOutsideMonth = !isMobile && dateObj.getMonth() !== selectedYearMonth.month;
          const isToday = dateKey === effectiveTodayKey;
          const isUserCooking = Boolean(dayData.is_current_user_cooking);
          const isNextUserCooking = isUserCooking && nextUserCookingDate === dateKey;

          const cookName = dayData.plan_cook_name || dayData.cook_display_name || '';
          const kochplanComponents =
            dayData.plan_meal_components && dayData.plan_meal_components.length > 0
              ? dayData.plan_meal_components
              : (dayData.meal_components || []).map((c) => c.name).filter((n) => n && n.trim() !== '');

          const distinctAllergens = getDistinctAllergens(
            dayData.has_allergen_record ? dayData.meal_components : []
          );

          return (
            <button
              key={dateKey}
              type="button"
              className={[
                'meal-allergen-day-box',
                `bg-${bgVariant}`,
                isToday ? 'is-today' : '',
                isUserCooking ? 'is-user-cooking' : '',
                isNextUserCooking ? 'is-next-user-cooking' : '',
                isHighlighted ? 'is-highlighted' : '',
                isMatched ? 'search-match' : '',
                isActiveJump ? 'search-active-match' : '',
                isOutsideMonth ? 'outside-month' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              data-testid={`${testIdPrefix}-day-box-${dateKey}`}
              data-date={dateKey}
              data-bg-variant={bgVariant}
              data-status={dayData.status}
              data-has-allergens-badge={showAllergensBadge ? 'true' : 'false'}
              data-allergens-badge-state={allergensBadgeState}
              data-is-today={isToday ? 'true' : 'false'}
              data-is-user-cooking={isUserCooking ? 'true' : 'false'}
              data-is-next-user-cooking={isNextUserCooking ? 'true' : 'false'}
              data-is-highlighted={isHighlighted ? 'true' : 'false'}
              data-search-match={isMatched ? 'true' : 'false'}
              data-search-active-match={isActiveJump ? 'true' : 'false'}
              aria-current={isToday ? 'date' : undefined}
              onClick={() => onSelectDay(dayData)}
            >
              <div className="meal-allergen-day-header">
                <span className="meal-allergen-day-date">
                  {isMobile ? `${dayName}, ${dateStr}` : dateStr}
                </span>
                <span className="meal-allergen-day-cook" data-testid={`${testIdPrefix}-day-cook-${dateKey}`}>
                  {cookName || '–'}
                </span>
              </div>

              {isNextUserCooking && (
                <div
                  className="meal-allergen-next-cooking-badge"
                  data-testid={`${testIdPrefix}-next-cooking-badge-${dateKey}`}
                >
                  <Utensils size={12} />
                  <span>{t('nextCookingDutyBadge')}</span>
                </div>
              )}

              {kochplanComponents.length > 0 ? (
                <ul className="meal-allergen-day-components" data-testid={`${testIdPrefix}-day-components-${dateKey}`}>
                  {kochplanComponents.map((name, idx) => (
                    <li key={`${name}-${idx}`} className="meal-allergen-day-component-item">
                      <span>{name?.trim() || t('unnamedComponent')}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="meal-allergen-empty-text">{t('noMealsPlanned')}</div>
              )}

              {(showAllergensBadge || distinctAllergens.length > 0) && (
                <div
                  className="meal-allergen-day-allergens-row"
                  data-testid={`${testIdPrefix}-day-allergens-${dateKey}`}
                >
                  {showAllergensBadge && (
                    <span
                      className={`meal-allergen-status-badge status-${allergensBadgeState}`}
                      data-testid={`${testIdPrefix}-allergens-badge-${dateKey}`}
                      data-badge-state={allergensBadgeState}
                    >
                      {allergensBadgeState === 'finalized' ? (
                        <Check size={12} strokeWidth={2.5} />
                      ) : (
                        <AllergensInProgressIcon size={12} />
                      )}
                      <span>{t('allergensEnteredBadge')}</span>
                    </span>
                  )}
                  {distinctAllergens.map((allergen) => (
                    <span
                      key={allergen}
                      className="meal-allergen-mini-badge"
                      data-testid={`${testIdPrefix}-mini-badge-${dateKey}-${allergen}`}
                    >
                      {getAllergenShortLabel(allergen)}
                    </span>
                  ))}
                </div>
              )}
            </button>
          );
        })}
        </div>
      </div>
    </div>
  );
};
