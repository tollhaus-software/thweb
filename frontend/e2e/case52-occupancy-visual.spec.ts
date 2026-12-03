import { test, expect } from '@playwright/test';
import {
  getDefaultOccupancyTimespan,
  computeMonthlyOccupancy,
  computeOccupancyChartLayout,
  computeVisibleInlineLabels,
  CORE_MONTH_AREA_WIDTH,
  TRANSITION_AREA_WIDTH,
  CHILD_LINE_DISTANCE,
  GROUP_PADDING_Y,
  GROUP_VERTICAL_GAP,
  MIN_GROUP_SLOTS,
  MIN_ZOOM,
  MAX_ZOOM,
  BASE_VISUAL_SCALE,
  AXIS_LEFT_WIDTH,
  AXIS_TOP_HEIGHT,
  CONTENT_PADDING_X,
  CONTENT_PADDING_Y,
  MIN_VISIBLE_CONTENT_RATIO,
  MAX_TOP_LEFT_GAP_RATIO,
  clampZoom,
  getNextZoomLevel,
  clampPan,
  computeZoomAroundPoint,
  computeTwoFingerTransform,
  computeChildDisplayNames,
  computeChildColorMap,
  CHILD_LINE_COLORS,
  formatChildAgeAtMonthStart,
  formatChildHoverTitle,
  subtractHorizontalCutouts,
  findClosestMonthKey,
} from '../src/utils/occupancy';
import type { Family } from '../src/types/family';

test.describe('Test Case 52: MGA Occupancy (Visual)', () => {
  test('getDefaultOccupancyTimespan computes 24-month window (current + next childcare year) accurately', () => {
    // November 2026 -> start: 2026-09 (last september), end: 2028-08 (24 months)
    expect(getDefaultOccupancyTimespan(new Date(2026, 10, 30))).toEqual({
      startYear: 2026,
      startMonth: '09',
      endYear: 2028,
      endMonth: '08',
    });

    // September 2026 -> start: 2026-09 (this september), end: 2028-08 (24 months)
    expect(getDefaultOccupancyTimespan(new Date(2026, 8, 15))).toEqual({
      startYear: 2026,
      startMonth: '09',
      endYear: 2028,
      endMonth: '08',
    });

    // August 2026 -> start: 2025-09 (last september), end: 2027-08 (24 months)
    expect(getDefaultOccupancyTimespan(new Date(2026, 7, 10))).toEqual({
      startYear: 2025,
      startMonth: '09',
      endYear: 2027,
      endMonth: '08',
    });

    // March 2026 -> start: 2025-09 (last september), end: 2027-08 (24 months)
    expect(getDefaultOccupancyTimespan(new Date(2026, 2, 10))).toEqual({
      startYear: 2025,
      startMonth: '09',
      endYear: 2027,
      endMonth: '08',
    });
  });

  test('findClosestMonthKey picks hovered core month or closest month in transition period', () => {
    const layout = computeOccupancyChartLayout([], '2026-09', '2026-11');
    const [sep, oct, nov] = layout.months;

    expect(findClosestMonthKey([], 100)).toBeNull();
    // Inside September core area
    expect(findClosestMonthKey(layout.months, sep.coreStartX + 2)).toBe('2026-09');
    expect(findClosestMonthKey(layout.months, sep.coreCenterX)).toBe('2026-09');
    expect(findClosestMonthKey(layout.months, sep.coreEndX)).toBe('2026-09');

    // Transition between September and October
    const transMid = (sep.coreEndX + oct.coreStartX) / 2;
    expect(findClosestMonthKey(layout.months, sep.coreEndX + 2)).toBe('2026-09');
    expect(findClosestMonthKey(layout.months, transMid - 0.5)).toBe('2026-09');
    expect(findClosestMonthKey(layout.months, transMid)).toBe('2026-10');
    expect(findClosestMonthKey(layout.months, transMid + 0.5)).toBe('2026-10');
    expect(findClosestMonthKey(layout.months, oct.coreStartX - 2)).toBe('2026-10');

    // Inside November core area
    expect(findClosestMonthKey(layout.months, nov.coreCenterX)).toBe('2026-11');
  });

  test('computeOccupancyChartLayout computes monthly occupancy, sorting (younger up), sloped transitions, group changes, and start/end indicators', () => {
    const families: Family[] = [
      {
        id: 'fam-1',
        created_at: '2025-01-01T00:00:00Z',
        parents: [],
        children: [
          {
            id: 'anna',
            family_id: 'fam-1',
            first_name: 'Anna',
            last_name: 'Test',
            birth_date: '2021-04-10',
            group_changes: [
              { id: 'gc-a1', child: 'anna', change_date: '2025-09-01T00:00:00Z', target_group: 1, created_at: '', updated_at: '' },
              { id: 'gc-a2', child: 'anna', change_date: '2027-01-01T00:00:00Z', target_group: 2, created_at: '', updated_at: '' },
            ],
          },
          {
            id: 'ben',
            family_id: 'fam-1',
            first_name: 'Ben',
            last_name: 'Test',
            birth_date: '2022-06-15',
            group_changes: [
              { id: 'gc-b1', child: 'ben', change_date: '2026-11-01T00:00:00Z', target_group: 1, created_at: '', updated_at: '' },
              { id: 'gc-b2', child: 'ben', change_date: '2027-02-28T00:00:00Z', target_group: 0, created_at: '', updated_at: '' },
            ],
          },
          {
            id: 'clara',
            family_id: 'fam-1',
            first_name: 'Clara',
            last_name: 'Test',
            birth_date: '2023-01-20',
            group_changes: [
              { id: 'gc-c1', child: 'clara', change_date: '2026-12-01T00:00:00Z', target_group: 1, created_at: '', updated_at: '' },
            ],
          },
          {
            id: 'david',
            family_id: 'fam-1',
            first_name: 'David',
            last_name: 'Test',
            birth_date: '2018-05-01',
            group_changes: [
              { id: 'gc-d1', child: 'david', change_date: '2024-09-01T00:00:00Z', target_group: 3, created_at: '', updated_at: '' },
            ],
          },
        ],
      },
    ];

    // Range: 2026-11 to 2027-03 (5 months spanning 2026 -> 2027)
    const monthly = computeMonthlyOccupancy(families, '2026-11', '2027-03');
    expect(monthly.map((m) => m.month.key)).toEqual([
      '2026-11',
      '2026-12',
      '2027-01',
      '2027-02',
      '2027-03',
    ]);

    // In 2026-12: Group 1 has Clara (2023), Ben (2022), Anna (2021) -> younger children further up
    const decGroup1 = monthly[1].groups[1];
    expect(decGroup1.map((c) => c.childId)).toEqual(['clara', 'ben', 'anna']);
    expect(decGroup1.map((c) => c.birthDate)).toEqual(['2023-01-20', '2022-06-15', '2021-04-10']);

    const layout = computeOccupancyChartLayout(families, '2026-11', '2027-03');

    // Year spans: 2026 (2 months) and 2027 (3 months)
    expect(layout.yearSpans.map((y) => ({ year: y.year, start: y.startMonthIndex, end: y.endMonthIndex }))).toEqual([
      { year: 2026, start: 0, end: 1 },
      { year: 2027, start: 2, end: 4 },
    ]);

    // Month column spacing uses CORE_MONTH_AREA_WIDTH and TRANSITION_AREA_WIDTH
    expect(layout.months[0].coreEndX - layout.months[0].coreStartX).toBe(CORE_MONTH_AREA_WIDTH);
    expect(layout.months[1].coreStartX - layout.months[0].coreEndX).toBe(TRANSITION_AREA_WIDTH);

    // Group bands: Kleine Gruppe (1) top, Große Gruppe (2) middle, Hort (3) bottom with GROUP_VERTICAL_GAP between them
    // Short axis labels: KlGr, GrGr, Hort; minimum vertical child line slots: 10, 15, 16
    expect(layout.groupBands.map((b) => b.groupId)).toEqual([1, 2, 3]);
    expect(layout.groupBands.map((b) => b.shortLabel)).toEqual(['KlGr', 'GrGr', 'Hort']);
    expect(layout.groupBands.map((b) => b.slotCount)).toEqual([10, 15, 16]);
    expect(layout.groupBands[0].height).toBe(GROUP_PADDING_Y * 2 + (MIN_GROUP_SLOTS[1] - 1) * CHILD_LINE_DISTANCE);
    expect(layout.groupBands[1].height).toBe(GROUP_PADDING_Y * 2 + (MIN_GROUP_SLOTS[2] - 1) * CHILD_LINE_DISTANCE);
    expect(layout.groupBands[2].height).toBe(GROUP_PADDING_Y * 2 + (MIN_GROUP_SLOTS[3] - 1) * CHILD_LINE_DISTANCE);
    expect(layout.groupBands[1].topY - layout.groupBands[0].bottomY).toBe(GROUP_VERTICAL_GAP);
    expect(layout.groupBands[2].topY - layout.groupBands[1].bottomY).toBe(GROUP_VERTICAL_GAP);

    // If a group has more children than its minimum slots (e.g. 12 children in Kleine Gruppe), it expands to fit them
    const crowdedFamily: Family = {
      id: 'fam-crowded',
      created_at: '',
      parents: [],
      children: Array.from({ length: 12 }, (_, idx) => ({
        id: `kid-${idx}`,
        family_id: 'fam-crowded',
        first_name: `Kid${idx}`,
        last_name: 'Test',
        birth_date: `2024-01-${String(idx + 1).padStart(2, '0')}`,
        group_changes: [
          {
            id: `gc-k-${idx}`,
            child: `kid-${idx}`,
            change_date: '2026-09-01T00:00:00Z',
            target_group: 1,
            created_at: '',
            updated_at: '',
          },
        ],
      })),
    };
    const crowdedLayout = computeOccupancyChartLayout([crowdedFamily], '2026-09', '2026-10');
    expect(crowdedLayout.groupBands[0].slotCount).toBe(12);
    expect(crowdedLayout.groupBands[0].height).toBe(GROUP_PADDING_Y * 2 + 11 * CHILD_LINE_DISTANCE);

    // In 2026-12, Clara (slot 0), Ben (slot 1), Anna (slot 2) are spaced by CHILD_LINE_DISTANCE
    const decClara = layout.coreMonthSegments.find((s) => s.childId === 'clara' && s.monthKey === '2026-12')!;
    const decBen = layout.coreMonthSegments.find((s) => s.childId === 'ben' && s.monthKey === '2026-12')!;
    const decAnna = layout.coreMonthSegments.find((s) => s.childId === 'anna' && s.monthKey === '2026-12')!;
    expect(decBen.y - decClara.y).toBe(CHILD_LINE_DISTANCE);
    expect(decAnna.y - decBen.y).toBe(CHILD_LINE_DISTANCE);

    // Transition segment for Anna from 2026-12 (Group 1) to 2027-01 (Group 2) connects across groups
    // and defines the chart's maximum transition slope (spanning the full transition width)
    const annaGroupChange = layout.transitionSegments.find(
      (s) => s.childId === 'anna' && s.fromMonthKey === '2026-12' && s.toMonthKey === '2027-01'
    )!;
    expect(annaGroupChange.fromGroupId).toBe(1);
    expect(annaGroupChange.toGroupId).toBe(2);
    expect(annaGroupChange.y2).toBeGreaterThan(annaGroupChange.y1);
    const maxDy = Math.abs(annaGroupChange.y2 - annaGroupChange.y1);
    expect(layout.transitionSlope).toBeCloseTo(maxDy / TRANSITION_AREA_WIDTH, 6);
    expect(annaGroupChange.points).toEqual([
      annaGroupChange.x1,
      annaGroupChange.y1,
      annaGroupChange.x2,
      annaGroupChange.y2,
    ]);

    // Transition segment for Ben from 2026-11 to 2026-12 slopes downward because younger Clara joined above him.
    // Its smaller vertical delta is split into left horizontal + constant-slope middle + right horizontal parts.
    const benShift = layout.transitionSegments.find(
      (s) => s.childId === 'ben' && s.fromMonthKey === '2026-11' && s.toMonthKey === '2026-12'
    )!;
    expect(benShift.y2 - benShift.y1).toBe(CHILD_LINE_DISTANCE);
    expect(benShift.x2 - benShift.x1).toBe(TRANSITION_AREA_WIDTH);
    expect(benShift.points).toHaveLength(8);
    const [bx1, by1, bSlopeStartX, by1Mid, bSlopeEndX, by2Mid, bx2, by2] = benShift.points;
    expect(bx1).toBe(benShift.x1);
    expect(by1).toBe(benShift.y1);
    expect(by1Mid).toBe(benShift.y1);
    expect(by2Mid).toBe(benShift.y2);
    expect(bx2).toBe(benShift.x2);
    expect(by2).toBe(benShift.y2);
    // Equal horizontal parts left and right
    expect(bSlopeStartX - bx1).toBeGreaterThan(0);
    expect(bSlopeStartX - bx1).toBeCloseTo(bx2 - bSlopeEndX, 6);
    // Middle part matches the shared constant slope
    expect(Math.abs(by2 - by1) / (bSlopeEndX - bSlopeStartX)).toBeCloseTo(layout.transitionSlope, 6);

    // Purely horizontal transition (David staying in Hort) remains a 2-point horizontal line
    const davidFlat = layout.transitionSegments.find(
      (s) => s.childId === 'david' && s.fromMonthKey === '2026-11' && s.toMonthKey === '2026-12'
    )!;
    expect(davidFlat.y1).toBe(davidFlat.y2);
    expect(davidFlat.points).toEqual([davidFlat.x1, davidFlat.y1, davidFlat.x2, davidFlat.y2]);

    // Start indicators: Ben starts in 2026-11, Clara starts in 2026-12; Anna & David started before range (no start indicators)
    const startIndicators = layout.indicators.filter((i) => i.kind === 'start');
    expect(startIndicators.map((i) => `${i.childId}@${i.monthKey}`)).toEqual([
      'ben@2026-11',
      'clara@2026-12',
    ]);

    // End indicators: Ben exits 2027-02-28 -> end indicator at end of 2027-02; others continue past 2027-03
    const endIndicators = layout.indicators.filter((i) => i.kind === 'end');
    expect(endIndicators.map((i) => `${i.childId}@${i.monthKey}`)).toEqual(['ben@2027-02']);

    // Group-change transition carries the exact change_date
    expect(annaGroupChange.groupChangeDate).toBe('2027-01-01T00:00:00Z');

    // Inline labels are generated on flat runs (at most once per child) and NEVER overlap any sloped transition segment
    expect(CHILD_LINE_DISTANCE).toBe(14);
    expect(layout.inlineLabels.length).toBeGreaterThan(0);
    const labelChildIds = layout.inlineLabels.map((l) => l.childId);
    expect(new Set(labelChildIds).size).toBe(labelChildIds.length);
    const slopedTransitions = layout.transitionSegments.filter((t) => t.y1 !== t.y2);
    for (const lbl of layout.inlineLabels) {
      const lblLeft = lbl.x - lbl.width / 2;
      const lblRight = lbl.x + lbl.width / 2;
      for (const tr of slopedTransitions) {
        if (tr.childId !== lbl.childId) continue;
        const overlapsX = lblRight > tr.x1 && lblLeft < tr.x2;
        expect(overlapsX).toBe(false);
      }
    }

    // Viewport-aware visible inline labels: at most once per child within the currently visible part of their line
    const fullYearLayout = computeOccupancyChartLayout(families, '2026-09', '2027-08');
    const fullVisibleLabels = computeVisibleInlineLabels(
      fullYearLayout.flatRuns,
      fullYearLayout.months,
      {
        minX: fullYearLayout.months[0].coreStartX - 10,
        maxX: fullYearLayout.months[fullYearLayout.months.length - 1].coreEndX + 10,
        minY: fullYearLayout.groupBands[0].topY - 10,
        maxY: fullYearLayout.groupBands[fullYearLayout.groupBands.length - 1].bottomY + 10,
      }
    );
    // All 4 children (Anna, Ben, Clara, David) get exactly 1 label each across the 12-month chart
    expect(fullVisibleLabels).toHaveLength(4);
    expect(new Set(fullVisibleLabels.map((l) => l.childId)).size).toBe(4);

    // Narrow horizontal viewport (only first ~5 months visible): labels stay inside the visible X range
    const earlyMinX = fullYearLayout.months[0].coreStartX;
    const earlyMaxX = fullYearLayout.months[4].coreEndX;
    const earlyLabels = computeVisibleInlineLabels(
      fullYearLayout.flatRuns,
      fullYearLayout.months,
      {
        minX: earlyMinX,
        maxX: earlyMaxX,
        minY: fullYearLayout.groupBands[0].topY - 10,
        maxY: fullYearLayout.groupBands[fullYearLayout.groupBands.length - 1].bottomY + 10,
      }
    );
    const davidEarly = earlyLabels.find((l) => l.childId === 'david')!;
    expect(davidEarly).toBeDefined();
    expect(davidEarly.x - davidEarly.width / 2).toBeGreaterThanOrEqual(earlyMinX);
    expect(davidEarly.x + davidEarly.width / 2).toBeLessThanOrEqual(earlyMaxX);

    // Pan horizontal viewport to later months (months 7..11): David's single label moves into the later visible portion
    const lateMinX = fullYearLayout.months[7].coreStartX;
    const lateMaxX = fullYearLayout.months[11].coreEndX;
    const lateLabels = computeVisibleInlineLabels(
      fullYearLayout.flatRuns,
      fullYearLayout.months,
      {
        minX: lateMinX,
        maxX: lateMaxX,
        minY: fullYearLayout.groupBands[0].topY - 10,
        maxY: fullYearLayout.groupBands[fullYearLayout.groupBands.length - 1].bottomY + 10,
      }
    );
    const davidLate = lateLabels.find((l) => l.childId === 'david')!;
    expect(davidLate).toBeDefined();
    expect(davidLate.x).toBeGreaterThan(davidEarly.x);
    expect(davidLate.x - davidLate.width / 2).toBeGreaterThanOrEqual(lateMinX);
    expect(davidLate.x + davidLate.width / 2).toBeLessThanOrEqual(lateMaxX);
    // Ben exited in Feb 2027 (month index 5), so Ben has 0 labels in months 7..11
    expect(lateLabels.find((l) => l.childId === 'ben')).toBeUndefined();

    // Vertical viewport filtering: when only Group 2 is visible vertically, Anna's single label renders on her Group 2 run
    const group2Band = fullYearLayout.groupBands[1];
    const group2OnlyLabels = computeVisibleInlineLabels(
      fullYearLayout.flatRuns,
      fullYearLayout.months,
      {
        minX: fullYearLayout.months[0].coreStartX - 10,
        maxX: fullYearLayout.months[fullYearLayout.months.length - 1].coreEndX + 10,
        minY: group2Band.topY,
        maxY: group2Band.bottomY,
      }
    );
    expect(group2OnlyLabels).toHaveLength(1);
    expect(group2OnlyLabels[0].childId).toBe('anna');
    expect(group2OnlyLabels[0].groupId).toBe(2);
  });

  test('disambiguates duplicate first names, formats age rounded down to full months, and interrupts lines cleanly', () => {
    const families: Family[] = [
      {
        id: 'f1',
        created_at: '',
        parents: [],
        children: [
          { id: 'c1', family_id: 'f1', first_name: 'Anna', last_name: 'Alpha', birth_date: '2022-01-01' },
          { id: 'c2', family_id: 'f1', first_name: 'Clara', last_name: 'Müller', birth_date: '2023-07-15' },
          { id: 'c3', family_id: 'f1', first_name: 'Clara', last_name: 'Meyer', birth_date: '2023-08-01' },
          { id: 'c4', family_id: 'f1', first_name: 'Clara', last_name: 'Schmidt', birth_date: '2023-08-05' },
          { id: 'c5', family_id: 'f1', first_name: 'Max', last_name: 'Li', birth_date: '2022-05-01' },
          { id: 'c6', family_id: 'f1', first_name: 'Max', last_name: 'Lindner', birth_date: '2022-05-01' },
        ],
      },
    ];

    const names = computeChildDisplayNames(families);
    expect(names.get('c1')).toBe('Anna');
    expect(names.get('c2')).toBe('Clara Mü.');
    expect(names.get('c3')).toBe('Clara Me.');
    expect(names.get('c4')).toBe('Clara S.');
    expect(names.get('c5')).toBe('Max Li');
    expect(names.get('c6')).toBe('Max Lin.');

    // Age rounded down to full months at beginning of month (YYYY-MM-01)
    expect(formatChildAgeAtMonthStart('2023-07-15', '2027-01')).toBe('3j5m');
    expect(formatChildAgeAtMonthStart('2023-08-01', '2027-01')).toBe('3j5m');
    expect(formatChildAgeAtMonthStart('2023-08-05', '2027-01')).toBe('3j4m');
    expect(formatChildAgeAtMonthStart('2021-04-10', '2026-04')).toBe('4j11m');
    expect(formatChildAgeAtMonthStart('2021-04-10', '2026-05')).toBe('5j0m');
    expect(formatChildHoverTitle('Clara Mü.', '2023-07-15', '2027-01')).toBe('Clara Mü. (3j5m)');

    // Horizontal line interruption around cutout intervals
    expect(subtractHorizontalCutouts(100, 200, [{ left: 130, right: 160 }])).toEqual([
      [100, 130],
      [160, 200],
    ]);
    expect(subtractHorizontalCutouts(100, 200, [{ left: 90, right: 210 }])).toEqual([]);

    // Curated 30-color palette & stable name-hash colors with adjacent collision avoidance for 50 children
    expect(CHILD_LINE_COLORS).toHaveLength(30);
    expect(new Set(CHILD_LINE_COLORS).size).toBe(30);

    const fiftyFamily: Family = {
      id: 'fam-50',
      created_at: '',
      parents: [],
      children: Array.from({ length: 50 }, (_, idx) => {
        const year = 2018 + Math.floor(idx / 10);
        const month = String((idx % 10) + 1).padStart(2, '0');
        return {
          id: `child-50-${idx}`,
          family_id: 'fam-50',
          first_name: `Kind${idx}`,
          last_name: `Nachname${idx}`,
          birth_date: `${year}-${month}-15`,
          group_changes: [
            {
              id: `gc-50-${idx}`,
              child: `child-50-${idx}`,
              change_date: idx < 25 ? '2025-09-01T00:00:00Z' : '2026-09-01T00:00:00Z',
              target_group: idx < 17 ? 3 : idx < 34 ? 2 : 1,
              created_at: '',
              updated_at: '',
            },
          ],
        };
      }),
    };

    const colorMap1 = computeChildColorMap([fiftyFamily]);
    const colorMap2 = computeChildColorMap([fiftyFamily]);
    expect(colorMap1).toEqual(colorMap2);

    // Adjacent children in birth-date order never share the exact same color
    const layout50 = computeOccupancyChartLayout([fiftyFamily], '2026-09', '2026-10');
    const sepGroups = layout50.monthlyOccupancy[0].groups;
    for (const gId of [1, 2, 3] as const) {
      const kids = sepGroups[gId];
      for (let i = 1; i < kids.length; i++) {
        expect(colorMap1.get(kids[i].childId)).not.toBe(colorMap1.get(kids[i - 1].childId));
      }
    }

    // Colors remain invariant when switching timespans
    const earlierLayout = computeOccupancyChartLayout([fiftyFamily], '2025-09', '2025-10');
    const earlierSeg = earlierLayout.coreMonthSegments.find((s) => s.childId === 'child-50-0')!;
    const laterSeg = layout50.coreMonthSegments.find((s) => s.childId === 'child-50-0')!;
    expect(earlierSeg.color).toBe(laterSeg.color);
  });

  test('zoom and pan utilities support clamping, preset steps, cursor-anchored zoom, and two-finger pinch/swipe', () => {
    expect(clampZoom(0.05)).toBe(MIN_ZOOM);
    expect(clampZoom(10)).toBe(MAX_ZOOM);
    expect(clampZoom(1.5)).toBe(1.5);

    expect(getNextZoomLevel(1, 'in')).toBe(1.25);
    expect(getNextZoomLevel(1, 'out')).toBe(0.75);
    expect(getNextZoomLevel(1.1, 'in')).toBe(1.25);
    expect(getNextZoomLevel(1.1, 'out')).toBe(1);
    expect(getNextZoomLevel(MAX_ZOOM, 'in')).toBe(MAX_ZOOM);
    expect(getNextZoomLevel(MIN_ZOOM, 'out')).toBe(MIN_ZOOM);

    // Zooming 2x around focal point (200, 100) keeps world coordinate (200, 100) pinned at (200, 100)
    const zoomed = computeZoomAroundPoint(1, 2, { x: 0, y: 0 }, { x: 200, y: 100 });
    expect(zoomed.zoom).toBe(2);
    expect(zoomed.pan).toEqual({ x: -200, y: -100 });

    // Pure two-finger swipe (distance unchanged, midpoint shifted by +35, -20)
    const swiped = computeTwoFingerTransform(
      { x: 100, y: 100 },
      { x: 200, y: 100 },
      { x: 135, y: 80 },
      { x: 235, y: 80 },
      1.5,
      { x: 10, y: -5 }
    );
    expect(swiped.zoom).toBeCloseTo(1.5, 6);
    expect(swiped.pan.x).toBeCloseTo(45, 6);
    expect(swiped.pan.y).toBeCloseTo(-25, 6);

    // Pure two-finger pinch-out (distance doubled from 100 -> 200 around midpoint (150, 100))
    const pinched = computeTwoFingerTransform(
      { x: 100, y: 100 },
      { x: 200, y: 100 },
      { x: 50, y: 100 },
      { x: 250, y: 100 },
      1,
      { x: 0, y: 0 }
    );
    expect(pinched.zoom).toBeCloseTo(2, 6);
    expect(pinched.pan.x).toBeCloseTo(-150, 6);
    expect(pinched.pan.y).toBeCloseTo(-100, 6);

    // Default 100% zoom uses BASE_VISUAL_SCALE = 1.5625 (125% of previous 1.25 baseline)
    expect(BASE_VISUAL_SCALE).toBe(1.5625);
    expect(MAX_TOP_LEFT_GAP_RATIO).toBe(0.03);

    // Pan clamping constrains dragging so at least 10% of child-line contents stays visible (horizontally & vertically)
    const bounds = { relLeft: 10, relRight: 610, relTop: 10, relBottom: 310 }; // width 600, height 300
    const scale = 1.5625; // scaled width = 937.5 (10% = 93.75), scaled height = 468.75 (10% = 46.875)
    const clampedTopLeft = clampPan({ x: -5000, y: -5000 }, scale, bounds, 1000, 700);
    expect(clampedTopLeft.x).toBeCloseTo(MIN_VISIBLE_CONTENT_RATIO * 937.5 - 610 * scale, 6);
    expect(clampedTopLeft.y).toBeCloseTo(MIN_VISIBLE_CONTENT_RATIO * 468.75 - 310 * scale, 6);
    // Right edge of scaled content sits at exactly +10% inside left viewport edge
    expect(clampedTopLeft.x + bounds.relRight * scale).toBeCloseTo(93.75, 6);
    expect(clampedTopLeft.y + bounds.relBottom * scale).toBeCloseTo(46.875, 6);

    const clampedBottomRight = clampPan({ x: 5000, y: 5000 }, scale, bounds, 1000, 700);
    // Dragging down/right allows at most 3% blank gap around the top-left corner (30px horizontal, 21px vertical)
    expect(clampedBottomRight.x + bounds.relLeft * scale).toBeCloseTo(
      MAX_TOP_LEFT_GAP_RATIO * 1000,
      6
    );
    expect(clampedBottomRight.y + bounds.relTop * scale).toBeCloseTo(
      MAX_TOP_LEFT_GAP_RATIO * 700,
      6
    );
  });

  test('renders Belegung (visuell) tab with timespan selector and Konva canvas listing active children by birth date', async ({
    request,
    page,
  }) => {
    const resetRes = await request.post('/api/test/reset');
    expect(resetRes.ok()).toBeTruthy();

    const authHeaders = { Authorization: 'Bearer developer@example.com' };

    // Create a family
    const famRes = await request.post('/api/families', {
      headers: authHeaders,
      data: {
        parents: [{ first_name: 'Julia', last_name: 'Tester' }],
      },
    });
    expect(famRes.ok()).toBeTruthy();
    const family = await famRes.json();

    // Calculate current default 24-month Kita window so the test is date-independent
    const defaultSpan = getDefaultOccupancyTimespan(new Date());
    const yStart = defaultSpan.startYear;
    const yMid = yStart + 1;
    const yEnd = defaultSpan.endYear;

    // Helper to create child and group changes
    const createChildWithChanges = async (
      firstName: string,
      birthDate: string,
      changes: Array<{ change_date: string; target_group: number }>
    ) => {
      const childId = crypto.randomUUID();
      const cRes = await request.post(`/api/families/${family.id}/children`, {
        headers: authHeaders,
        data: {
          id: childId,
          family_id: family.id,
          first_name: firstName,
          last_name: 'Tester',
          birth_date: birthDate,
        },
      });
      expect(cRes.ok()).toBeTruthy();

      for (const chg of changes) {
        const gcRes = await request.post(`/api/children/${childId}/group_changes`, {
          headers: authHeaders,
          data: { child_id: childId, ...chg },
        });
        expect(gcRes.ok()).toBeTruthy();
      }
      return childId;
    };

    // 1. Clara (youngest active, enters mid-year)
    await createChildWithChanges('Clara', '2023-01-20', [
      { change_date: `${yStart}-11-01T00:00:00Z`, target_group: 1 },
    ]);

    // 2. Anna (oldest active, enrolled previous year, transitions in March of yMid)
    await createChildWithChanges('Anna', '2021-04-10', [
      { change_date: `${yStart - 1}-09-01T00:00:00Z`, target_group: 1 },
      { change_date: `${yMid}-03-01T00:00:00Z`, target_group: 2 },
    ]);

    // 3. Ben (middle active, starts on yStart-09-01)
    await createChildWithChanges('Ben', '2022-06-15', [
      { change_date: `${yStart}-09-01T00:00:00Z`, target_group: 1 },
    ]);

    // 4. David (exited before default timeframe on (yStart)-08-31)
    await createChildWithChanges('David', '2019-02-01', [
      { change_date: `${yStart - 2}-09-01T00:00:00Z`, target_group: 2 },
      { change_date: `${yStart}-08-31T00:00:00Z`, target_group: 0 },
    ]);

    // 5. Eva (starts after default timeframe on (yEnd)-09-01)
    await createChildWithChanges('Eva', '2024-08-05', [
      { change_date: `${yEnd}-09-01T00:00:00Z`, target_group: 1 },
    ]);

    await page.addInitScript(() => {
      localStorage.setItem('token', 'developer@example.com');
    });

    await page.goto('/#mga');
    await page.waitForLoadState('networkidle');

    // Navigate to Belegung (visuell) via sidebar subtab
    const subtabBtn = page.getByTestId('sidebar-subtab-occupancyVisual');
    await expect(subtabBtn).toBeVisible();
    await expect(subtabBtn).toHaveText('Belegung (visuell)');
    await subtabBtn.click();

    await expect(page).toHaveURL(/.*#occupancyVisual/);
    await expect(page.getByTestId('occupancy-visual-tab')).toBeVisible();

    // Verify default timespan values
    await expect(page.getByTestId('occupancy-start-month')).toHaveValue('09');
    await expect(page.getByTestId('occupancy-start-year')).toHaveValue(String(yStart));
    await expect(page.getByTestId('occupancy-end-month')).toHaveValue('08');
    await expect(page.getByTestId('occupancy-end-year')).toHaveValue(String(yEnd));

    // Verify Konva canvas is rendered and has non-zero dimensions and drawn child line content
    const canvasContainer = page.getByTestId('occupancy-canvas-container');
    const konvaCanvas = page.locator('.occupancy-canvas-container .konvajs-content canvas').first();
    await expect(konvaCanvas).toBeVisible();
    const box = await konvaCanvas.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThan(100);
    expect(box!.height).toBeGreaterThan(100);

    // Default 24-month window: Anna (24m), Ben (24m, starts Sep), Clara (22m, starts Nov)
    await expect(canvasContainer).toHaveAttribute('data-months-count', '24');
    await expect(canvasContainer).toHaveAttribute('data-core-segments-count', '70');
    await expect(canvasContainer).toHaveAttribute('data-transition-segments-count', '67');
    await expect(canvasContainer).toHaveAttribute('data-start-indicators-count', '2');
    await expect(canvasContainer).toHaveAttribute('data-end-indicators-count', '0');
    // Each of the 3 visible active children (Anna, Ben, Clara) gets at most one inline label in the visible viewport
    await expect(canvasContainer).toHaveAttribute('data-inline-labels-count', '3');
    await expect(canvasContainer).toHaveAttribute('data-hovered-month', '');

    // Verify hover tooltip on Anna's group-change transition (yMid-02 -> yMid-03, Kleine Gruppe -> Große Gruppe on 01.03.yMid)
    // Month indices: 0=yStart-09 .. 5=yMid-02, 6=yMid-03.
    const defaultBox = (await konvaCanvas.boundingBox())!;
    const group1Height = GROUP_PADDING_Y * 2 + (MIN_GROUP_SLOTS[1] - 1) * CHILD_LINE_DISTANCE;
    const annaFromRelY = CONTENT_PADDING_Y + GROUP_PADDING_Y + 2 * CHILD_LINE_DISTANCE; // slot 2 of Group 1
    const annaToRelY = CONTENT_PADDING_Y + group1Height + GROUP_VERTICAL_GAP + GROUP_PADDING_Y; // slot 0 of Group 2
    const annaTransWorldRelX =
      CONTENT_PADDING_X +
      6 * CORE_MONTH_AREA_WIDTH +
      5 * TRANSITION_AREA_WIDTH +
      TRANSITION_AREA_WIDTH / 2;
    const annaTransWorldRelY = (annaFromRelY + annaToRelY) / 2;
    const annaScreenX = Math.ceil(
      defaultBox.x + AXIS_LEFT_WIDTH + annaTransWorldRelX * BASE_VISUAL_SCALE
    );
    const annaScreenY = defaultBox.y + AXIS_TOP_HEIGHT + annaTransWorldRelY * BASE_VISUAL_SCALE;
    await page.mouse.move(annaScreenX, annaScreenY);
    const hoverTooltip = page.getByTestId('occupancy-hover-tooltip');
    await expect(hoverTooltip).toBeVisible();
    await expect(hoverTooltip).toHaveAttribute('data-pinned', 'false');
    await expect(canvasContainer).toHaveAttribute('data-hovered-month', `${yMid}-03`);
    const expectedAnnaAge = formatChildAgeAtMonthStart('2021-04-10', `${yMid}-03`)!;
    await expect(hoverTooltip).toContainText(`Anna (${expectedAnnaAge})`);
    await expect(hoverTooltip).toContainText('Wechsel in Große Gruppe');
    await expect(hoverTooltip).toContainText(`Zum 01.03.${yMid}`);

    // Click while hovering Anna's transition -> tooltip stays pinned even when moving mouse away or clicking inside it
    await page.mouse.click(annaScreenX, annaScreenY);
    await expect(hoverTooltip).toHaveAttribute('data-pinned', 'true');

    // Move mouse away -> pinned tooltip stays open with Anna's details and month stays highlighted
    await page.mouse.move(defaultBox.x + 10, defaultBox.y + 10);
    await expect(hoverTooltip).toBeVisible();
    await expect(hoverTooltip).toContainText(`Anna (${expectedAnnaAge})`);
    await expect(canvasContainer).toHaveAttribute('data-hovered-month', `${yMid}-03`);

    // Click inside the tooltip -> stays pinned
    await hoverTooltip.click();
    await expect(hoverTooltip).toBeVisible();
    await expect(hoverTooltip).toHaveAttribute('data-pinned', 'true');

    // Click on blank canvas area outside the tooltip -> dismisses tooltip and clears month highlight
    await page.mouse.click(defaultBox.x + defaultBox.width - 20, defaultBox.y + defaultBox.height - 20);
    await expect(hoverTooltip).toHaveCount(0);
    await expect(canvasContainer).toHaveAttribute('data-hovered-month', '');

    // Verify hover tooltip & month highlight on Clara's core month segment (month index 3 = yStart-12, slot 0 of Group 1)
    const claraCoreWorldRelX =
      CONTENT_PADDING_X + 3 * (CORE_MONTH_AREA_WIDTH + TRANSITION_AREA_WIDTH) + CORE_MONTH_AREA_WIDTH / 2;
    const claraCoreWorldRelY = CONTENT_PADDING_Y + 14;
    const claraScreenX = defaultBox.x + AXIS_LEFT_WIDTH + claraCoreWorldRelX * BASE_VISUAL_SCALE;
    const claraScreenY = defaultBox.y + AXIS_TOP_HEIGHT + claraCoreWorldRelY * BASE_VISUAL_SCALE;
    await page.mouse.move(claraScreenX, claraScreenY);
    const expectedClaraAge = formatChildAgeAtMonthStart('2023-01-20', `${yStart}-12`)!;
    await expect(hoverTooltip).toHaveText(`Clara (${expectedClaraAge})`);
    await expect(canvasContainer).toHaveAttribute('data-hovered-month', `${yStart}-12`);

    // Move along Clara's transition from yStart-12 -> yMid-01: left half highlights yStart-12, right half highlights yMid-01
    const claraTransStartRelX =
      CONTENT_PADDING_X + 4 * CORE_MONTH_AREA_WIDTH + 3 * TRANSITION_AREA_WIDTH;
    await page.mouse.move(
      defaultBox.x + AXIS_LEFT_WIDTH + (claraTransStartRelX + 4) * BASE_VISUAL_SCALE,
      claraScreenY
    );
    await expect(canvasContainer).toHaveAttribute('data-hovered-month', `${yStart}-12`);
    await page.mouse.move(
      defaultBox.x +
        AXIS_LEFT_WIDTH +
        (claraTransStartRelX + TRANSITION_AREA_WIDTH - 4) * BASE_VISUAL_SCALE,
      claraScreenY
    );
    await expect(canvasContainer).toHaveAttribute('data-hovered-month', `${yMid}-01`);

    // Move back to Clara's core segment and click to pin, then click outside the canvas (timespan toolbar) to dismiss
    await page.mouse.move(claraScreenX, claraScreenY);
    await expect(canvasContainer).toHaveAttribute('data-hovered-month', `${yStart}-12`);
    await page.mouse.click(claraScreenX, claraScreenY);
    await expect(hoverTooltip).toHaveAttribute('data-pinned', 'true');
    await page.getByTestId('occupancy-timespan-selector').click({ position: { x: 5, y: 5 } });
    await expect(hoverTooltip).toHaveCount(0);

    // Move mouse off canvas so tooltip and month highlight clear before later steps
    await page.mouse.move(defaultBox.x + 10, defaultBox.y + 10);
    await expect(canvasContainer).toHaveAttribute('data-hovered-month', '');

    // Verify canvas actually has non-transparent drawn pixels
    const hasDrawnPixels = await konvaCanvas.evaluate((el) => {
      const canvas = el as HTMLCanvasElement;
      const ctx = canvas.getContext('2d');
      if (!ctx) return false;
      const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
      for (let i = 3; i < data.length; i += 4) {
        if (data[i] > 0) return true;
      }
      return false;
    });
    expect(hasDrawnPixels).toBe(true);

    // Verify the rendered entries list (sorted oldest to youngest: Anna, Ben, Clara)
    const entryItems = page.getByTestId('occupancy-entry-item');
    await expect(entryItems).toHaveCount(3);
    await expect(entryItems.nth(0)).toHaveText(
      `Anna (10.04.2021) - Kleine Gr., 01.03.${yMid} → Grosse Gr.`
    );
    await expect(entryItems.nth(1)).toHaveText('Ben (15.06.2022) - Kleine Gr.');
    await expect(entryItems.nth(2)).toHaveText(
      `Clara (20.01.2023) - –, 01.11.${yStart} → Kleine Gr.`
    );

    // Edit Clara's group changes directly via the pinned popup -> opens GroupChangesPopover and updates visual chart live
    await page.mouse.click(claraScreenX, claraScreenY);
    await expect(hoverTooltip).toHaveAttribute('data-pinned', 'true');
    const editGroupChangesBtn = page.getByTestId('occupancy-edit-group-changes-btn');
    await expect(editGroupChangesBtn).toBeVisible();
    await editGroupChangesBtn.click();

    const groupPopover = page.locator('.glass-popup').first();
    await expect(groupPopover).toBeVisible();
    await expect(groupPopover).toContainText(`01.11.${yStart}`);
    // Pinned tooltip stays open while interacting with the GroupChangesPopover
    await expect(hoverTooltip).toBeVisible();

    // Add a new group change for Clara: default date should be 01.12.yStart (first day of popup's month)
    await groupPopover.getByTitle('Gruppenwechsel hinzufügen').click();
    const newDateInput = groupPopover.locator('input[type="text"]');
    await expect(newDateInput).toHaveValue(`01.12.${yStart}`);
    await newDateInput.fill(`01.05.${yMid}`);
    await groupPopover.locator('select').selectOption('2');
    await groupPopover.getByTitle('Speichern').click();

    await expect(entryItems.nth(2)).toHaveText(
      `Clara (20.01.2023) - –, 01.11.${yStart} → Kleine Gr., 01.05.${yMid} → Grosse Gr.`
    );
    await expect(groupPopover).toContainText(`01.05.${yMid}`);

    // Delete the newly added group change and verify live revert
    const addedRow = groupPopover.locator('tbody tr', { hasText: `01.05.${yMid}` });
    page.once('dialog', (dialog) => dialog.accept());
    await addedRow.locator('button[title="Löschen"]').click();
    await expect(entryItems.nth(2)).toHaveText(
      `Clara (20.01.2023) - –, 01.11.${yStart} → Kleine Gr.`
    );

    // First Escape closes GroupChangesPopover while keeping pinned tooltip; second Escape dismisses pinned tooltip
    await page.keyboard.press('Escape');
    await expect(groupPopover).toHaveCount(0);
    await expect(hoverTooltip).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(hoverTooltip).toHaveCount(0);

    // Switch timespan to previous Kita year: 09/(yStart-1) to 08/yStart
    await page.getByTestId('occupancy-start-year').selectOption(String(yStart - 1));
    await page.getByTestId('occupancy-end-year').selectOption(String(yStart));

    await expect(entryItems).toHaveCount(2);
    await expect(entryItems.nth(0)).toHaveText(
      `David (01.02.2019) - Grosse Gr., 31.08.${yStart} → Austritt`
    );
    await expect(entryItems.nth(1)).toHaveText('Anna (10.04.2021) - Kleine Gr.');

    // Previous Kita year (12 months): David (12m, exits Aug 31 -> 1 end indicator), Anna (12m, starts Sep -> 1 start indicator)
    await expect(canvasContainer).toHaveAttribute('data-months-count', '12');
    await expect(canvasContainer).toHaveAttribute('data-core-segments-count', '24');
    await expect(canvasContainer).toHaveAttribute('data-transition-segments-count', '22');
    await expect(canvasContainer).toHaveAttribute('data-start-indicators-count', '1');
    await expect(canvasContainer).toHaveAttribute('data-end-indicators-count', '1');

    // Verify zoom controls default to 100% and step with + / - / select
    const zoomSelect = page.getByTestId('occupancy-zoom-select');
    const zoomInBtn = page.getByTestId('occupancy-zoom-in');
    const zoomOutBtn = page.getByTestId('occupancy-zoom-out');
    const zoomResetBtn = page.getByTestId('occupancy-zoom-reset');

    // Verify default 100% zoom renders at BASE_VISUAL_SCALE (1.56) effective scale and viewport fills horizontal space
    const tabBox = (await page.getByTestId('occupancy-visual-tab').boundingBox())!;
    const containerBox = (await canvasContainer.boundingBox())!;
    expect(containerBox.width).toBeGreaterThanOrEqual(tabBox.width - 4);
    await expect(zoomSelect).toHaveValue('100');
    await expect(canvasContainer).toHaveAttribute('data-zoom', '100');
    await expect(canvasContainer).toHaveAttribute('data-effective-scale', BASE_VISUAL_SCALE.toFixed(2));
    await expect(canvasContainer).toHaveAttribute('data-pan-x', '0');
    await expect(canvasContainer).toHaveAttribute('data-pan-y', '0');

    await zoomInBtn.click();
    await expect(zoomSelect).toHaveValue('125');
    await expect(canvasContainer).toHaveAttribute('data-zoom', '125');

    await zoomOutBtn.click();
    await expect(zoomSelect).toHaveValue('100');
    await zoomOutBtn.click();
    await expect(zoomSelect).toHaveValue('75');

    await zoomSelect.selectOption('200');
    await expect(canvasContainer).toHaveAttribute('data-zoom', '200');
    await expect(canvasContainer).toHaveAttribute(
      'data-effective-scale',
      (2 * BASE_VISUAL_SCALE).toFixed(2)
    );

    // Verify Ctrl + mouse wheel zooms in further
    const canvasBox = (await konvaCanvas.boundingBox())!;
    await page.mouse.move(canvasBox.x + AXIS_LEFT_WIDTH + 120, canvasBox.y + AXIS_TOP_HEIGHT + 80);
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -100);
    await page.keyboard.up('Control');
    const zoomAfterWheel = Number(await canvasContainer.getAttribute('data-zoom'));
    expect(zoomAfterWheel).toBeGreaterThan(200);

    // Reset back to 100% / (0, 0)
    await zoomResetBtn.click();
    await expect(canvasContainer).toHaveAttribute('data-zoom', '100');
    await expect(canvasContainer).toHaveAttribute('data-pan-x', '0');
    await expect(canvasContainer).toHaveAttribute('data-pan-y', '0');

    // Verify mouse scroll wheel & laptop touchpad two-finger vertical and horizontal pan (without Ctrl/Meta)
    await expect(canvasContainer).toHaveCSS('overscroll-behavior', 'none');
    await page.mouse.move(canvasBox.x + AXIS_LEFT_WIDTH + 120, canvasBox.y + AXIS_TOP_HEIGHT + 80);
    await page.mouse.wheel(0, 50);
    await expect(canvasContainer).toHaveAttribute('data-zoom', '100');
    await expect(canvasContainer).toHaveAttribute('data-pan-x', '0');
    await expect(canvasContainer).toHaveAttribute('data-pan-y', '-50');

    // Touchpad two-finger diagonal/horizontal pan (deltaX + deltaY)
    await page.mouse.wheel(45, 25);
    await expect(canvasContainer).toHaveAttribute('data-zoom', '100');
    await expect(canvasContainer).toHaveAttribute('data-pan-x', '-45');
    await expect(canvasContainer).toHaveAttribute('data-pan-y', '-75');

    // Shift + vertical mouse wheel also pans horizontally
    await page.keyboard.down('Shift');
    await page.mouse.wheel(0, 30);
    await page.keyboard.up('Shift');
    await expect(canvasContainer).toHaveAttribute('data-zoom', '100');
    await expect(canvasContainer).toHaveAttribute('data-pan-x', '-75');
    await expect(canvasContainer).toHaveAttribute('data-pan-y', '-75');

    // Reset back to 100% / (0, 0) before sticky-axis drag checks
    await zoomResetBtn.click();
    await expect(canvasContainer).toHaveAttribute('data-zoom', '100');
    await expect(canvasContainer).toHaveAttribute('data-pan-x', '0');
    await expect(canvasContainer).toHaveAttribute('data-pan-y', '0');

    // Verify sticky axes: horizontal drag left moves top month axis X but leaves left group axis Y unchanged
    const initialMonthX = Number(await canvasContainer.getAttribute('data-first-month-screen-x'));
    const initialGroupY = Number(await canvasContainer.getAttribute('data-first-group-screen-y'));
    const blankX = canvasBox.x + canvasBox.width - 40;
    const blankY = canvasBox.y + canvasBox.height - 40;
    await page.mouse.move(blankX, blankY);
    await page.mouse.down();
    await page.mouse.move(blankX - 60, blankY, { steps: 4 });
    await page.mouse.up();
    expect(Number(await canvasContainer.getAttribute('data-pan-x'))).toBe(-60);
    expect(Number(await canvasContainer.getAttribute('data-pan-y'))).toBe(0);
    expect(Number(await canvasContainer.getAttribute('data-first-month-screen-x'))).toBe(initialMonthX - 60);
    expect(Number(await canvasContainer.getAttribute('data-first-group-screen-y'))).toBe(initialGroupY);

    // Verify sticky axes: vertical drag up moves left group axis Y but leaves top month axis X unchanged
    await page.mouse.move(blankX, blankY);
    await page.mouse.down();
    await page.mouse.move(blankX, blankY - 40, { steps: 4 });
    await page.mouse.up();
    expect(Number(await canvasContainer.getAttribute('data-pan-x'))).toBe(-60);
    expect(Number(await canvasContainer.getAttribute('data-pan-y'))).toBe(-40);
    expect(Number(await canvasContainer.getAttribute('data-first-month-screen-x'))).toBe(initialMonthX - 60);
    expect(Number(await canvasContainer.getAttribute('data-first-group-screen-y'))).toBe(initialGroupY - 40);

    // Verify one-finger touch panning on blank space (and that dragging on a child line does NOT pan)
    await expect(canvasContainer).toHaveCSS('touch-action', 'none');
    await zoomResetBtn.click();
    await expect(canvasContainer).toHaveAttribute('data-pan-x', '0');
    await expect(canvasContainer).toHaveAttribute('data-pan-y', '0');

    // Helper to dispatch single-finger touch gestures on the Konva canvas element
    const dispatchSingleFingerTouch = async (
      startX: number,
      startY: number,
      endX: number,
      endY: number,
      steps: number = 3
    ) => {
      await konvaCanvas.evaluate(
        (canvas, { sx, sy, ex, ey, numSteps }) => {
          const makeTouch = (x: number, y: number) =>
            new Touch({
              identifier: 10,
              target: canvas,
              clientX: x,
              clientY: y,
              pageX: x,
              pageY: y,
            });
          const startTouch = makeTouch(sx, sy);
          canvas.dispatchEvent(
            new TouchEvent('touchstart', {
              touches: [startTouch],
              targetTouches: [startTouch],
              changedTouches: [startTouch],
              bubbles: true,
              cancelable: true,
            })
          );
          let lastTouch = startTouch;
          for (let i = 1; i <= numSteps; i++) {
            const t = i / numSteps;
            lastTouch = makeTouch(sx + (ex - sx) * t, sy + (ey - sy) * t);
            canvas.dispatchEvent(
              new TouchEvent('touchmove', {
                touches: [lastTouch],
                targetTouches: [lastTouch],
                changedTouches: [lastTouch],
                bubbles: true,
                cancelable: true,
              })
            );
          }
          canvas.dispatchEvent(
            new TouchEvent('touchend', {
              touches: [],
              targetTouches: [],
              changedTouches: [lastTouch],
              bubbles: true,
              cancelable: true,
            })
          );
        },
        { sx: startX, sy: startY, ex: endX, ey: endY, numSteps: steps }
      );
    };

    // 1. One-finger drag on blank space pans both X and Y and moves sticky axes
    await dispatchSingleFingerTouch(blankX, blankY, blankX - 55, blankY - 35);
    expect(Number(await canvasContainer.getAttribute('data-pan-x'))).toBe(-55);
    expect(Number(await canvasContainer.getAttribute('data-pan-y'))).toBe(-35);
    expect(Number(await canvasContainer.getAttribute('data-first-month-screen-x'))).toBe(initialMonthX - 55);
    expect(Number(await canvasContainer.getAttribute('data-first-group-screen-y'))).toBe(initialGroupY - 35);

    // 2. One-finger tap on Anna's child line (slot 0 of Group 1) pins tooltip, and one-finger drag starting on Anna's line does NOT pan
    await zoomResetBtn.click();
    const annaLineWorldRelX =
      CONTENT_PADDING_X +
      3 * (CORE_MONTH_AREA_WIDTH + TRANSITION_AREA_WIDTH) +
      CORE_MONTH_AREA_WIDTH / 2;
    const annaLineWorldRelY = CONTENT_PADDING_Y + GROUP_PADDING_Y;
    const annaLineScreenX = canvasBox.x + AXIS_LEFT_WIDTH + annaLineWorldRelX * BASE_VISUAL_SCALE;
    const annaLineScreenY = canvasBox.y + AXIS_TOP_HEIGHT + annaLineWorldRelY * BASE_VISUAL_SCALE;

    // Drag starting on Anna's line -> viewport stays at (0, 0)
    await dispatchSingleFingerTouch(annaLineScreenX, annaLineScreenY, annaLineScreenX - 50, annaLineScreenY - 30);
    expect(Number(await canvasContainer.getAttribute('data-pan-x'))).toBe(0);
    expect(Number(await canvasContainer.getAttribute('data-pan-y'))).toBe(0);

    // Tap on Anna's line -> pins tooltip
    await dispatchSingleFingerTouch(annaLineScreenX, annaLineScreenY, annaLineScreenX, annaLineScreenY, 0);
    await expect(hoverTooltip).toBeVisible();
    await expect(hoverTooltip).toHaveAttribute('data-pinned', 'true');
    await expect(hoverTooltip).toContainText('Anna');

    // One-finger pan on blank space dismisses pinned tooltip and pans
    await dispatchSingleFingerTouch(blankX, blankY, blankX - 30, blankY - 20);
    await expect(hoverTooltip).toHaveCount(0);
    expect(Number(await canvasContainer.getAttribute('data-pan-x'))).toBe(-30);
    expect(Number(await canvasContainer.getAttribute('data-pan-y'))).toBe(-20);

    // 3. Starting one-finger pan on blank space and adding a second finger transitions cleanly to pinch-zoom
    await zoomResetBtn.click();
    await konvaCanvas.evaluate(
      (canvas, { axisLeft, axisTop }) => {
        const container = canvas.closest('.occupancy-canvas-container')!;
        const rect = container.getBoundingClientRect();
        const makeTouch = (id: number, cx: number, cy: number) =>
          new Touch({
            identifier: id,
            target: canvas,
            clientX: rect.left + axisLeft + cx,
            clientY: rect.top + axisTop + cy,
            pageX: rect.left + axisLeft + cx,
            pageY: rect.top + axisTop + cy,
          });
        // Start single finger on blank space (bottom-right area of content viewport)
        const blankCx = Math.max(120, rect.width - axisLeft - 40);
        const blankCy = Math.max(120, rect.height - axisTop - 40);
        const f1Start = makeTouch(1, blankCx, blankCy);
        canvas.dispatchEvent(
          new TouchEvent('touchstart', {
            touches: [f1Start],
            targetTouches: [f1Start],
            changedTouches: [f1Start],
            bubbles: true,
            cancelable: true,
          })
        );
        const f1Moved = makeTouch(1, blankCx - 20, blankCy);
        canvas.dispatchEvent(
          new TouchEvent('touchmove', {
            touches: [f1Moved],
            targetTouches: [f1Moved],
            changedTouches: [f1Moved],
            bubbles: true,
            cancelable: true,
          })
        );
        // Add second finger 100px to the left -> transition to two-finger gesture
        const f2Start = makeTouch(2, blankCx - 120, blankCy);
        canvas.dispatchEvent(
          new TouchEvent('touchstart', {
            touches: [f1Moved, f2Start],
            targetTouches: [f1Moved, f2Start],
            changedTouches: [f2Start],
            bubbles: true,
            cancelable: true,
          })
        );
        // Spread fingers from 100px -> 150px
        const f1Pinch = makeTouch(1, blankCx + 5, blankCy);
        const f2Pinch = makeTouch(2, blankCx - 145, blankCy);
        canvas.dispatchEvent(
          new TouchEvent('touchmove', {
            touches: [f1Pinch, f2Pinch],
            targetTouches: [f1Pinch, f2Pinch],
            changedTouches: [f1Pinch, f2Pinch],
            bubbles: true,
            cancelable: true,
          })
        );
        // Lift second finger, then move first finger -> should NOT jump/pan
        canvas.dispatchEvent(
          new TouchEvent('touchend', {
            touches: [f1Pinch],
            targetTouches: [f1Pinch],
            changedTouches: [f2Pinch],
            bubbles: true,
            cancelable: true,
          })
        );
        const f1AfterLift = makeTouch(1, blankCx - 50, blankCy);
        canvas.dispatchEvent(
          new TouchEvent('touchmove', {
            touches: [f1AfterLift],
            targetTouches: [f1AfterLift],
            changedTouches: [f1AfterLift],
            bubbles: true,
            cancelable: true,
          })
        );
        canvas.dispatchEvent(
          new TouchEvent('touchend', {
            touches: [],
            targetTouches: [],
            changedTouches: [f1AfterLift],
            bubbles: true,
            cancelable: true,
          })
        );
      },
      { axisLeft: AXIS_LEFT_WIDTH, axisTop: AXIS_TOP_HEIGHT }
    );
    expect(Number(await canvasContainer.getAttribute('data-zoom'))).toBe(150);

    // Verify two-finger touch pinch-out & swipe pan (content-local coordinates offset by axis sizes)
    await zoomResetBtn.click();
    await canvasContainer.evaluate(
      (el, { axisLeft, axisTop }) => {
        const rect = el.getBoundingClientRect();
        const makeTouch = (id: number, cx: number, cy: number) =>
          new Touch({
            identifier: id,
            target: el,
            clientX: rect.left + axisLeft + cx,
            clientY: rect.top + axisTop + cy,
            pageX: rect.left + axisLeft + cx,
            pageY: rect.top + axisTop + cy,
          });
        const t0Start = makeTouch(1, 120, 100);
        const t1Start = makeTouch(2, 220, 100);
        el.dispatchEvent(
          new TouchEvent('touchstart', {
            touches: [t0Start, t1Start],
            targetTouches: [t0Start, t1Start],
            changedTouches: [t0Start, t1Start],
            bubbles: true,
            cancelable: true,
          })
        );
        // Pinch out (100px -> 150px) and swipe midpoint right by +20px
        const t0Move = makeTouch(1, 115, 100);
        const t1Move = makeTouch(2, 265, 100);
        el.dispatchEvent(
          new TouchEvent('touchmove', {
            touches: [t0Move, t1Move],
            targetTouches: [t0Move, t1Move],
            changedTouches: [t0Move, t1Move],
            bubbles: true,
            cancelable: true,
          })
        );
        el.dispatchEvent(
          new TouchEvent('touchend', {
            touches: [],
            targetTouches: [],
            changedTouches: [t0Move, t1Move],
            bubbles: true,
            cancelable: true,
          })
        );
      },
      { axisLeft: AXIS_LEFT_WIDTH, axisTop: AXIS_TOP_HEIGHT }
    );
    expect(Number(await canvasContainer.getAttribute('data-zoom'))).toBe(150);
    expect(Number(await canvasContainer.getAttribute('data-pan-x'))).toBe(-65);

    // Simulate non-admin MGA role (which has families.all.read but NOT occupancy.visual.read)
    const simRes = await page.request.post('/api/simulation', {
      headers: authHeaders,
      data: { mode: 'custom', roles: ['mga'] },
    });
    expect(simRes.ok()).toBeTruthy();

    await page.goto('/#mga');
    await page.reload();
    await page.waitForLoadState('networkidle');
    await expect(page.getByTestId('sidebar-subtab-occupancyVisual')).toHaveCount(0);
    await expect(
      page.getByTestId('category-landing-mga').getByRole('listitem', { name: 'Belegung (visuell)' })
    ).toHaveCount(0);
  });
});
