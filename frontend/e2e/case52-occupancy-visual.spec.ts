import { test, expect } from '@playwright/test';
import { getDefaultOccupancyTimespan } from '../src/utils/occupancy';

test.describe('Test Case 52: MGA Occupancy (Visual)', () => {
  test('getDefaultOccupancyTimespan computes last/this September and next/this August accurately', () => {
    // November 2026 -> start: 2026-09 (last september), end: 2027-08 (next august)
    expect(getDefaultOccupancyTimespan(new Date(2026, 10, 30))).toEqual({
      startYear: 2026,
      startMonth: '09',
      endYear: 2027,
      endMonth: '08',
    });

    // September 2026 -> start: 2026-09 (this september), end: 2027-08 (next august)
    expect(getDefaultOccupancyTimespan(new Date(2026, 8, 15))).toEqual({
      startYear: 2026,
      startMonth: '09',
      endYear: 2027,
      endMonth: '08',
    });

    // August 2026 -> start: 2025-09 (last september), end: 2026-08 (this august)
    expect(getDefaultOccupancyTimespan(new Date(2026, 7, 10))).toEqual({
      startYear: 2025,
      startMonth: '09',
      endYear: 2026,
      endMonth: '08',
    });

    // March 2026 -> start: 2025-09 (last september), end: 2026-08 (next august)
    expect(getDefaultOccupancyTimespan(new Date(2026, 2, 10))).toEqual({
      startYear: 2025,
      startMonth: '09',
      endYear: 2026,
      endMonth: '08',
    });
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

    // Calculate current default Kita year so the test is date-independent
    const defaultSpan = getDefaultOccupancyTimespan(new Date());
    const yStart = defaultSpan.startYear;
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

    // 2. Anna (oldest active, enrolled previous year, transitions in March of yEnd)
    await createChildWithChanges('Anna', '2021-04-10', [
      { change_date: `${yStart - 1}-09-01T00:00:00Z`, target_group: 1 },
      { change_date: `${yEnd}-03-01T00:00:00Z`, target_group: 2 },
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

    // Verify Konva canvas is rendered and has non-zero dimensions
    const konvaCanvas = page.locator('.occupancy-canvas-container .konvajs-content canvas').first();
    await expect(konvaCanvas).toBeVisible();
    const box = await konvaCanvas.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThan(100);
    expect(box!.height).toBeGreaterThan(100);

    // Verify the rendered entries list (sorted oldest to youngest: Anna, Ben, Clara)
    const entryItems = page.getByTestId('occupancy-entry-item');
    await expect(entryItems).toHaveCount(3);
    await expect(entryItems.nth(0)).toHaveText(
      `Anna (10.04.2021) - Kleine Gr., 01.03.${yEnd} → Grosse Gr.`
    );
    await expect(entryItems.nth(1)).toHaveText('Ben (15.06.2022) - Kleine Gr.');
    await expect(entryItems.nth(2)).toHaveText(
      `Clara (20.01.2023) - –, 01.11.${yStart} → Kleine Gr.`
    );

    // Switch timespan to previous Kita year: 09/(yStart-1) to 08/yStart
    await page.getByTestId('occupancy-start-year').selectOption(String(yStart - 1));
    await page.getByTestId('occupancy-end-year').selectOption(String(yStart));

    await expect(entryItems).toHaveCount(2);
    await expect(entryItems.nth(0)).toHaveText(
      `David (01.02.2019) - Grosse Gr., 31.08.${yStart} → Austritt`
    );
    await expect(entryItems.nth(1)).toHaveText('Anna (10.04.2021) - Kleine Gr.');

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
