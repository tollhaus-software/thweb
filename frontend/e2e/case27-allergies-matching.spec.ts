import { test, expect } from '@playwright/test';
import {
  allergensMatch,
  findMatchingGroupsForComponentAllergen,
  findMatchingComponentsForAllergy,
  abbreviateComponentName,
  type AllergiesMatchContext,
  type MealAllergenComponent,
} from '../src/utils/mealAllergens';

test.describe('Test Case 27: Allergen & Allergy Matching (MealAllergens Tab & Allergies Tab)', () => {
  test('unit tests: allergensMatch, group matching, and component matching (case-insensitive)', () => {
    // 1. Direct case-insensitivity
    expect(allergensMatch('tomaten', 'Tomaten')).toBe(true);
    expect(allergensMatch('TOMATEN', 'tomaten')).toBe(true);
    expect(allergensMatch('Erdbeeren', 'erdbeeren')).toBe(true);
    expect(allergensMatch('Sellerie', 'sellerie')).toBe(true);

    // 2. Main allergen key vs display label
    expect(allergensMatch('gluten', 'Glutenhaltiges Getreide')).toBe(true);
    expect(allergensMatch('Glutenhaltiges Getreide', 'gluten')).toBe(true);
    expect(allergensMatch('laktose', 'Milch/Laktose')).toBe(true);
    expect(allergensMatch('Milch/Laktose', 'laktose')).toBe(true);
    expect(allergensMatch('erdnuesse', 'Erdnüsse')).toBe(true);
    expect(allergensMatch('Erdnüsse', 'erdnuesse')).toBe(true);
    expect(allergensMatch('sulfite', 'Sulphite/Schwefeldioxid')).toBe(true);

    // 3. Category icon key aliases
    expect(allergensMatch('Milch', 'Laktose')).toBe(true);
    expect(allergensMatch('Weizen', 'Gluten')).toBe(true);
    expect(allergensMatch('Erdnuss', 'Erdnüsse')).toBe(true);

    // 4. Non-matching allergens
    expect(allergensMatch('Tomaten', 'Sellerie')).toBe(false);
    expect(allergensMatch('gluten', 'erdnuesse')).toBe(false);

    // 5. findMatchingGroupsForComponentAllergen
    const context: AllergiesMatchContext = {
      date: '2026-10-30',
      groups: [
        {
          group_id: 1,
          group_name: 'Kleine Gruppe',
          allergies: ['Milch/Laktose', 'Tomaten'],
        },
        {
          group_id: 2,
          group_name: 'Große Gruppe',
          allergies: ['Sellerie'],
        },
        {
          group_id: 3,
          group_name: 'Hort',
          allergies: [],
        },
      ],
      employees: ['Erdnüsse', 'Hausstaub'],
    };

    expect(findMatchingGroupsForComponentAllergen('laktose', context)).toEqual(['Kleine Gruppe']);
    expect(findMatchingGroupsForComponentAllergen('TOMATEN', context)).toEqual(['Kleine Gruppe']);
    expect(findMatchingGroupsForComponentAllergen('sellerie', context)).toEqual(['Große Gruppe']);
    expect(findMatchingGroupsForComponentAllergen('erdnuesse', context)).toEqual(['Mitarbeitende']);
    expect(findMatchingGroupsForComponentAllergen('fisch', context)).toEqual([]);

    // 6. findMatchingComponentsForAllergy
    const components: MealAllergenComponent[] = [
      { name: 'Pfannkuchen', allergens: ['gluten', 'laktose'] },
      { name: 'Kartoffelsuppe', allergens: ['sellerie'] },
      { name: 'Snack', allergens: ['erdnuesse', 'tomaten'] },
    ];

    expect(findMatchingComponentsForAllergy('Milch/Laktose', components)).toEqual(['Pfannkuchen']);
    expect(findMatchingComponentsForAllergy('sellerie', components)).toEqual(['Kartoffelsuppe']);
    expect(findMatchingComponentsForAllergy('Tomaten', components)).toEqual(['Snack']);
    expect(findMatchingComponentsForAllergy('Erdnüsse', components)).toEqual(['Snack']);
    expect(findMatchingComponentsForAllergy('Fisch', components)).toEqual([]);

    // 7. abbreviateComponentName
    expect(abbreviateComponentName('Suppe')).toBe('Suppe');
    expect(abbreviateComponentName('1234567890123456')).toBe('1234567890123456');
    expect(abbreviateComponentName('12345678901234567')).toBe('1234567890123456...');
    expect(abbreviateComponentName('Kartoffelpuffer mit Apfelmus')).toBe('Kartoffelpuffer...');
  });

  test('E2E: warning popups in mealAllergens tab and meal component warnings in dashboard Allergies tab', async ({
    request,
    page,
  }) => {
    // 1. Reset database state
    const resetRes = await request.post('/api/test/reset');
    expect(resetRes.ok()).toBeTruthy();

    const authHeaders = { Authorization: 'Bearer developer@example.com' };
    const formatLocalKey = (d: Date) => {
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${y}-${m}-${day}`;
    };
    const initBriefRes = await request.get('/api/dashboard/daily-brief', { headers: authHeaders });
    const initBriefData = initBriefRes.ok() ? await initBriefRes.json() : null;
    let todayMidnight: Date;
    if (initBriefData?.date) {
      const [by, bm, bd] = initBriefData.date.split('T')[0].split('-').map(Number);
      todayMidnight = new Date(by, bm - 1, bd);
    } else {
      const now = new Date();
      todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    }
    const dow = todayMidnight.getDay(); // 0=Sun, 1=Mon, ..., 6=Sat
    // Ensure both targetDate and the day before it are weekdays (Mon-Fri) visible in the 5-day calendar grid
    const targetDate = new Date(todayMidnight);
    if (dow === 0) {
      // Sunday -> use Friday of the current week (-2 days)
      targetDate.setDate(targetDate.getDate() - 2);
    } else if (dow === 6) {
      // Saturday -> use Friday of the current week (-1 day)
      targetDate.setDate(targetDate.getDate() - 1);
    } else if (dow === 1) {
      // Monday -> use Tuesday of the current week (+1 day) so previous day is Monday
      targetDate.setDate(targetDate.getDate() + 1);
    }
    const prevDate = new Date(targetDate.getFullYear(), targetDate.getMonth(), targetDate.getDate() - 1);
    const todayStr = formatLocalKey(targetDate);
    const yesterdayKey = formatLocalKey(prevDate);
    const diffFromRealToday = Math.round(
      (targetDate.getTime() - todayMidnight.getTime()) / (24 * 60 * 60 * 1000)
    );

    // 2. Create family and child in database with allergies in Group 1
    const famRes = await request.post('/api/families', {
      headers: authHeaders,
      data: {
        parents: [
          {
            first_name: 'Anna',
            last_name: 'Schmidt',
          },
        ],
      },
    });
    expect(famRes.ok()).toBeTruthy();
    const createdFam = await famRes.json();
    const familyId = createdFam.id;

    const childId = crypto.randomUUID();
    const childRes = await request.put(`/api/children/${childId}`, {
      headers: authHeaders,
      data: {
        id: childId,
        family_id: familyId,
        first_name: 'Felix',
        last_name: 'Schmidt',
        birth_date: '2021-06-10',
        allergies: [
          { name: 'Milch/Laktose', category: 'lebensmittel' },
          { name: 'Tomaten', category: 'lebensmittel' },
        ],
      },
    });
    expect(childRes.ok()).toBeTruthy();

    // Group change: Felix is in Gruppe 1 (Kleine Gruppe)
    const addGcRes = await request.post(`/api/children/${childId}/group_changes`, {
      headers: authHeaders,
      data: {
        child_id: childId,
        change_date: todayStr,
        target_group: 1,
      },
    });
    expect(addGcRes.ok()).toBeTruthy();

    // 3. Create employee with allergy "Erdnüsse"
    const empRes = await request.post('/api/employees', {
      headers: authHeaders,
      data: {
        first_name: 'Julia',
        last_name: 'Betreuerin',
        employee_type: 'caregiver',
        allergies: [
          { name: 'Erdnüsse', category: 'lebensmittel' },
        ],
      },
    });
    expect(empRes.ok()).toBeTruthy();

    // 4. Authenticate as developer
    await page.addInitScript(() => {
      localStorage.setItem('token', 'developer@example.com');
    });

    // 5. Navigate to mealPlan (Essen/Kochplan) tab
    await page.goto('/#mealPlan');
    await page.waitForLoadState('networkidle');

    // Click today's box in the calendar view
    const todayBox = page.locator(`[data-testid="meal-allergens-day-box-${todayStr}"]`);
    await expect(todayBox).toBeVisible();
    await todayBox.click();

    // Verify Meal Allergens Editor is open and metadata is loaded
    const editor = page.getByTestId('meal-allergens-editor');
    await expect(editor).toBeVisible();
    await expect(editor).toHaveAttribute('data-loaded', 'true');
    await expect(page.getByTestId('components-empty-dropzone')).toHaveCount(0);

    // Add component: "Suppe"
    const addCompBtn = page.getByTestId('add-meal-component-btn').first();
    await addCompBtn.click();

    const nameInput = page.getByTestId('meal-component-name-input-0');
    await expect(nameInput).toBeVisible();
    await nameInput.fill('Suppe');
    await page.getByTestId('component-step-next-btn').click();

    // In the allergen picker panel:
    // Check that laktose option displays the warning "Kleine Gruppe"
    const laktoseWarning = page.getByTestId('allergen-picker-warning-0-laktose');
    await expect(laktoseWarning).toBeVisible();
    await expect(laktoseWarning).toContainText('Kleine Gruppe');

    // Check that erdnuesse option displays the warning "Mitarbeitende"
    const erdnuesseWarning = page.getByTestId('allergen-picker-warning-0-erdnuesse');
    await expect(erdnuesseWarning).toBeVisible();
    await expect(erdnuesseWarning).toContainText('Mitarbeitende');

    // Click "laktose" to select it
    const laktoseOption = page.getByTestId('allergen-option-0-laktose');
    await laktoseOption.click();

    // Also add custom allergen "tomaten" (case-insensitive test: user enters lowercase)
    const customInput = page.getByTestId('custom-allergen-input-0');
    const customAddBtn = page.getByTestId('custom-allergen-add-btn-0');
    await customInput.fill('tomaten');
    await customAddBtn.click();

    // Close the popover
    const popoverDoneBtn = page.getByTestId('popover-done-btn');
    await popoverDoneBtn.click();
    await expect(page.locator('.meal-component-popover')).toHaveCount(0);

    // Verify in meal component card:
    // 1. Next to "Milch/Laktose", warning says "Kleine Gruppe"
    const laktoseMatchWarning = page.getByTestId('allergen-match-warning-0-laktose');
    await expect(laktoseMatchWarning).toBeVisible();
    await expect(laktoseMatchWarning).toContainText('Kleine Gruppe');
    // High contrast dark font color in light mode:
    await expect(laktoseMatchWarning).toHaveCSS('color', 'rgb(69, 26, 3)');

    // Verify dark mode styling applies light amber text:
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
    await expect(laktoseMatchWarning).toHaveCSS('color', 'rgb(254, 240, 138)');
    await page.evaluate(() => document.documentElement.removeAttribute('data-theme'));
    await expect(laktoseMatchWarning).toHaveCSS('color', 'rgb(69, 26, 3)');

    // 2. Next to "tomaten", warning says "Kleine Gruppe"
    const tomatenMatchWarning = page.getByTestId('allergen-match-warning-0-tomaten');
    await expect(tomatenMatchWarning).toBeVisible();
    await expect(tomatenMatchWarning).toContainText('Kleine Gruppe');

    // Add another component "Dessert" with allergen "erdnuesse"
    const addCompBtn2 = page.getByTestId('add-meal-component-btn').first();
    await addCompBtn2.click();

    const nameInput1 = page.getByTestId('meal-component-name-input-1');
    await expect(nameInput1).toBeVisible();
    await nameInput1.fill('Dessert');
    await page.getByTestId('component-step-next-btn').click();

    const erdnuesseOption = page.getByTestId('allergen-option-1-erdnuesse');
    await erdnuesseOption.click();

    const popoverDoneBtn2 = page.getByTestId('popover-done-btn');
    await popoverDoneBtn2.click();
    await expect(page.locator('.meal-component-popover')).toHaveCount(0);

    // Verify next to "Erdnüsse", warning says "Mitarbeitende"
    const erdnuesseMatchWarning = page.getByTestId('allergen-match-warning-1-erdnuesse');
    await expect(erdnuesseMatchWarning).toBeVisible();
    await expect(erdnuesseMatchWarning).toContainText('Mitarbeitende');

    // 6. Now navigate to Dashboard -> Allergies tab
    const dashboardTab = page.locator('.tabs').getByRole('button', { name: 'Kochansicht' });
    await dashboardTab.click();
    await expect(dashboardTab).toHaveClass(/active/);

    const embeddedPage = page.locator('.kiosk-tablet-page.embedded');
    await expect(embeddedPage).toBeVisible();

    const navigateDashboardByOffset = async (offset: number) => {
      const headerEl = embeddedPage.locator('.kiosk-header-date');
      if (offset < 0) {
        const prevBtn = embeddedPage.locator('.kiosk-header-nav-btn.left');
        for (let i = 0; i < Math.abs(offset); i++) {
          const prevText = await headerEl.innerText();
          await prevBtn.click();
          await expect(headerEl).not.toHaveText(prevText);
        }
      } else if (offset > 0) {
        const nextBtn = embeddedPage.locator('.kiosk-header-nav-btn.right');
        for (let i = 0; i < offset; i++) {
          const prevText = await headerEl.innerText();
          await nextBtn.click();
          await expect(headerEl).not.toHaveText(prevText);
        }
      }
    };

    await navigateDashboardByOffset(diffFromRealToday);

    // Toggle to Allergies view -> Gruppen-Übersicht sub-tab
    const toggleAllergiesBtn = embeddedPage.locator('.kiosk-nav-btn', { hasText: 'Allergien' });
    await expect(toggleAllergiesBtn).toBeVisible();
    await toggleAllergiesBtn.click();
    await embeddedPage.getByTestId('kiosk-allergies-subtab-groups').click();

    const allergiesView = embeddedPage.locator('.kiosk-allergies-view');
    await expect(allergiesView).toBeVisible();

    // 7. Verify Group 1 (Kleine Gruppe) shows red header + exclamation icon & orange warning banner;
    // Group 2 (no matching allergen) has neutral header without exclamation icon
    const expectedPrefix = diffFromRealToday === 0 ? 'Heute:' : 'An diesem Tag:';
    const group1Header = page.getByTestId('group-card-header-1');
    await expect(group1Header).toHaveAttribute('data-has-match', 'true');
    await expect(group1Header.locator('.kiosk-card-header-icon')).toBeVisible();
    await expect(group1Header).toHaveCSS('color', 'rgb(225, 29, 72)');

    const group2Header = page.getByTestId('group-card-header-2');
    await expect(group2Header).toHaveAttribute('data-has-match', 'false');
    await expect(group2Header.locator('.kiosk-card-header-icon')).toHaveCount(0);

    const group1Warning = page.getByTestId('group-card-warning-1');
    await expect(group1Warning).toBeVisible();
    await expect(group1Warning).toContainText(`${expectedPrefix} Milch/Laktose, Tomaten in Suppe`);
    await expect(page.locator('.kiosk-allergy-match-warning')).toHaveCount(0);

    // 8. Verify Mitarbeitende shows red header + exclamation icon & orange warning banner under its header
    const empHeader = page.getByTestId('employee-card-header');
    await expect(empHeader).toHaveAttribute('data-has-match', 'true');
    await expect(empHeader.locator('.kiosk-card-header-icon')).toBeVisible();
    const empWarning = page.getByTestId('employee-card-warning');
    await expect(empWarning).toBeVisible();
    await expect(empWarning).toContainText(`${expectedPrefix} Erdnüsse in Dessert`);

    // Also verify Allergene / Komponenten tab shows allergen-only pills + affected groups below
    await embeddedPage.getByTestId('kiosk-allergies-subtab-components').click();
    const affectedSection = embeddedPage.getByTestId('kiosk-affected-groups-section');
    await expect(affectedSection).toBeVisible();
    await expect(affectedSection.getByTestId('affected-group-row-group-1')).toContainText('Kleine Gruppe');
    await expect(affectedSection.getByTestId('affected-group-allergen-group-1-laktose')).toContainText('Milch/Laktose');
    await expect(affectedSection.getByTestId('affected-group-row-employees')).toContainText('Mitarbeitende');
    await expect(affectedSection.getByTestId('affected-group-allergen-employees-erdnuesse')).toContainText('Erdnüsse');
    await expect(embeddedPage.locator('[data-testid^="allergen-match-warning-"]')).toHaveCount(0);

    // Test multi-component warning formatting on Gruppen-Übersicht (add a 2nd component with Laktose for Group 1 via API)
    const addSecondRes = await request.put(`/api/meal-allergens/${todayStr}`, {
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      data: {
        meal_components: [
          { name: 'Suppe', allergens: ['laktose', 'Tomaten'] },
          { name: 'Dessert', allergens: ['erdnuesse'] },
          { name: 'Pudding', allergens: ['laktose'] },
        ],
      },
    });
    expect(addSecondRes.ok()).toBeTruthy();

    await embeddedPage.getByTestId('kiosk-allergies-subtab-groups').click();
    const group1MultiWarning = page.getByTestId('group-card-warning-1');
    await expect(group1MultiWarning).toBeVisible();
    await expect(group1MultiWarning).toContainText(expectedPrefix);
    const multiItems = group1MultiWarning.locator('ul.kiosk-group-match-banner-list li');
    await expect(multiItems).toHaveCount(2);
    await expect(multiItems.nth(0)).toHaveText('Milch/Laktose, Tomaten in Suppe');
    await expect(multiItems.nth(1)).toHaveText('Milch/Laktose in Pudding');

    // Switch back to Home view via the bottom navigation bar
    const homeBtn = embeddedPage.getByTestId('kiosk-home-btn');
    await expect(homeBtn).toBeVisible();
    await homeBtn.click();
    await expect(embeddedPage.locator('[data-testid="kiosk-allergies-section"]')).toHaveCount(0);

    // 9. Verify editing allergens on a date before child's enrollment start date (yesterday):
    // Child is not yet started on yesterday, so child group warning does not appear.
    // Employee warning does appear because employees are active.
    const kochenTab = page.getByRole('button', { name: 'Kochen', exact: true });
    if (await kochenTab.isVisible()) {
      await kochenTab.click();
    }
    const mealAllergensTab = page.locator('.tabs').getByRole('button', { name: 'Essen/Kochplan' });
    await mealAllergensTab.click();
    await expect(mealAllergensTab).toHaveClass(/active/);

    await expect(page.getByTestId('meal-allergens-grid')).toBeVisible();

    // Select yesterday's box
    const yesterdayBox = page.getByTestId(`meal-allergens-day-box-${yesterdayKey}`);
    await expect(yesterdayBox).toBeVisible();
    await yesterdayBox.click();

    // Wait for the editor to load on yesterday's date
    await expect(page.getByTestId('meal-allergens-editor')).toBeVisible();
    await expect(page.getByTestId('meal-allergens-editor')).toHaveAttribute('data-loaded', 'true');

    // Add component "Käsebrot mit Spezialbelag" (> 16 chars) with "laktose" and "erdnuesse"
    const addCompBtnYesterday = page.getByTestId('add-meal-component-btn').first();
    await addCompBtnYesterday.click();

    const compNameInput = page.getByTestId('meal-component-name-input-0');
    await expect(compNameInput).toBeVisible();
    await compNameInput.fill('Käsebrot mit Spezialbelag');
    await page.getByTestId('component-step-next-btn').click();

    const laktoseYesterday = page.getByTestId('allergen-option-0-laktose');
    await laktoseYesterday.click();
    const erdnuesseYesterday = page.getByTestId('allergen-option-0-erdnuesse');
    await erdnuesseYesterday.click();

    const popoverDoneBtnYesterday = page.getByTestId('popover-done-btn');
    await popoverDoneBtnYesterday.click();
    await expect(page.locator('.meal-component-popover')).toHaveCount(0);

    // Verify on yesterday's date:
    // - Laktose warning for child (Kleine Gruppe) does NOT appear because Felix has not yet started
    const laktoseYesterdayWarning = page.getByTestId('allergen-match-warning-0-laktose');
    await expect(laktoseYesterdayWarning).toHaveCount(0);

    // - Erdnüsse warning for employee ("Mitarbeitende") DOES appear
    const erdnuesseYesterdayWarning = page.getByTestId('allergen-match-warning-0-erdnuesse');
    await expect(erdnuesseYesterdayWarning).toBeVisible();
    await expect(erdnuesseYesterdayWarning).toContainText('Mitarbeitende');

    // 10. Navigate back to Dashboard -> navigate to yesterday -> switch to Allergies tab -> verify component abbreviation
    await dashboardTab.click();
    await expect(dashboardTab).toHaveClass(/active/);
    await navigateDashboardByOffset(diffFromRealToday - 1);
    await toggleAllergiesBtn.click();
    await expect(toggleAllergiesBtn).toHaveClass(/active/);
    await embeddedPage.getByTestId('kiosk-allergies-subtab-groups').click();
    await expect(allergiesView).toBeVisible();

    // Verify employee allergy warning banner shows full component name under header
    const empWarningYesterday = page.getByTestId('employee-card-warning');
    await expect(empWarningYesterday).toBeVisible();
    await expect(empWarningYesterday).toContainText('Erdnüsse in Käsebrot mit Spezialbelag');

    // Switch back to Home tab via bottom navigation bar
    await embeddedPage.getByTestId('kiosk-home-btn').click();
    await expect(page.locator('[data-testid="kiosk-allergies-section"]')).toHaveCount(0);
  });
});
