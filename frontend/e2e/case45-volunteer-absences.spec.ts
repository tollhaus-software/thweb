import { test, expect } from '@playwright/test';

test.describe('Test Case 45: Volunteer Absences (Abwesenheit Freiwillige)', () => {
  test('verifies permissions scoping, calendar/list view, overlap validation, and CRUD operations', async ({ request, page }) => {
    // Step 1: Reset database state
    const resetRes = await request.post('/api/test/reset');
    expect(resetRes.ok()).toBeTruthy();

    // Step 2: Seed reader user (volunteers.absences.read ONLY)
    const readerRes = await request.post('/api/admin/users', {
      headers: { Authorization: 'Bearer developer@example.com' },
      data: {
        email: 'volunteer-reader@example.com',
        roles: [],
        permissions: ['volunteers.absences.read'],
      },
    });
    expect(readerRes.ok()).toBeTruthy();

    // Step 3: Seed writer user (volunteers.absences.write ONLY)
    const writerRes = await request.post('/api/admin/users', {
      headers: { Authorization: 'Bearer developer@example.com' },
      data: {
        email: 'volunteer-writer@example.com',
        roles: [],
        permissions: ['volunteers.absences.write'],
      },
    });
    expect(writerRes.ok()).toBeTruthy();

    // =========================================================================
    // Part 1: Verify as Unauthorized User (viewer@example.com)
    // =========================================================================
    const unauthorizedPage = await page.context().newPage();
    await unauthorizedPage.addInitScript(() => {
      localStorage.setItem('token', 'viewer@example.com');
    });

    await unauthorizedPage.goto('/#volunteerAbsences');
    // Tab "Abwesenheit Freiwillige" should NOT be accessible or visible
    await expect(unauthorizedPage.getByRole('button', { name: /Abwesenheit Freiwillige/i })).toBeHidden();
    await unauthorizedPage.close();

    // =========================================================================
    // Part 2: Verify as Reader User (volunteers.absences.read)
    // =========================================================================
    const readerPage = await page.context().newPage();
    await readerPage.addInitScript(() => {
      localStorage.setItem('token', 'volunteer-reader@example.com');
    });

    await readerPage.goto('/');
    // Check PA section or direct navigation
    await readerPage.goto('/#volunteerAbsences');
    await expect(readerPage.getByTestId('volunteer-absences-tab')).toBeVisible();

    // Verify "+ Abwesenheit eintragen" is NOT visible for read-only user
    await expect(readerPage.getByRole('button', { name: /(Abwesenheit eintragen|Add Absence)/i })).toBeHidden();
    // Verify "BuFDI Name(n) (für Kochansicht):" text is present, and edit pencil is hidden for read-only user
    await expect(readerPage.getByTestId('va-bufdi-name-display')).toBeVisible();
    await expect(readerPage.getByTestId('va-bufdi-name-edit-btn')).toBeHidden();
    await readerPage.close();

    // =========================================================================
    // Part 3: Verify as Writer User (volunteers.absences.write)
    // =========================================================================
    await page.addInitScript(() => {
      localStorage.setItem('token', 'volunteer-writer@example.com');
    });

    await page.goto('/#volunteerAbsences');
    await expect(page.getByTestId('volunteer-absences-tab')).toBeVisible();

    // Verify search bar and Undo/Redo are hidden on this view, and old sub-header is removed
    await expect(page.locator('.controls-row')).toBeHidden();
    await expect(page.locator('button[title="Undo"]')).toBeHidden();
    await expect(page.locator('.va-header-title')).toHaveCount(0);

    // Verify "BuFDI Name(n) (für Kochansicht):" is displayed as text with a pencil icon on desktop,
    // and clicking the pencil icon opens the popover with OK/Cancel icons after the edit box
    await expect(page.getByTestId('va-bufdi-name-display')).toHaveText('BuFDI');
    const bufdiEditBtn = page.getByTestId('va-bufdi-name-edit-btn');
    await expect(bufdiEditBtn).toBeVisible();
    await bufdiEditBtn.click();

    const bufdiNameInput = page.getByTestId('va-bufdi-name-input');
    await expect(bufdiNameInput).toBeVisible();
    await expect(bufdiNameInput).toBeEnabled();
    await bufdiNameInput.fill('Max');
    const bufdiSaveBtn = page.getByTestId('va-bufdi-name-save-btn');
    const bufdiCancelBtn = page.getByTestId('va-bufdi-name-cancel-btn');
    await expect(bufdiSaveBtn).toBeVisible();
    await expect(bufdiCancelBtn).toBeVisible();
    await bufdiSaveBtn.click();
    await expect(bufdiNameInput).toBeHidden();
    await expect(page.getByTestId('va-bufdi-name-saved-badge')).toBeVisible();
    await expect(page.getByTestId('va-bufdi-name-display')).toHaveText('Max');

    // Verify period selector and Today button are right above the calendar (below the header)
    const headerBox = await page.locator('.va-header').boundingBox();
    const periodBarBox = await page.getByTestId('va-period-bar').boundingBox();
    const calBox = await page.locator('.va-calendar-card').boundingBox();
    expect(headerBox).not.toBeNull();
    expect(periodBarBox).not.toBeNull();
    expect(calBox).not.toBeNull();
    if (headerBox && periodBarBox && calBox) {
      expect(periodBarBox.y).toBeGreaterThanOrEqual(headerBox.y + headerBox.height - 2);
      expect(calBox.y).toBeGreaterThanOrEqual(periodBarBox.y + periodBarBox.height - 2);
    }
    // Compute current month/year dynamically so assertions remain valid regardless of test date
    const now = new Date();
    const currentYear = now.getFullYear();
    const currentMonthIdx = now.getMonth(); // 0..11
    const monthPad = String(currentMonthIdx + 1).padStart(2, '0');
    const monthNamesDE = [
      'Januar', 'Februar', 'März', 'April', 'Mai', 'Juni',
      'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember',
    ];
    const shortMonthNamesDE = [
      'Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun',
      'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez',
    ];
    const expectedMonthLabelDesktop = `${monthNamesDE[currentMonthIdx]} ${currentYear}`;
    const expectedMonthLabelMobile = `${shortMonthNamesDE[currentMonthIdx]} ${currentYear}`;
    const absenceStartDE = `10.${monthPad}.${currentYear}`;
    const absenceEndDE = `15.${monthPad}.${currentYear}`;
    const absenceRangeDE = `${absenceStartDE} – ${absenceEndDE}`;
    const rangeStartDE = `23.${monthPad}.${currentYear}`;
    const rangeEndDE = `26.${monthPad}.${currentYear}`;
    const overlapStartDE = `12.${monthPad}.${currentYear}`;
    const overlapEndDE = `18.${monthPad}.${currentYear}`;

    // Pick a guaranteed weekday and weekend day outside the 10..15 absence range (within 16..28 so valid in all months)
    let okWeekdayDay = 16;
    let weekendDay = 16;
    for (let d = 16; d <= 28; d++) {
      const dow = new Date(currentYear, currentMonthIdx, d).getDay();
      if (dow >= 1 && dow <= 5) {
        okWeekdayDay = d;
        break;
      }
    }
    for (let d = 16; d <= 28; d++) {
      const dow = new Date(currentYear, currentMonthIdx, d).getDay();
      if (dow === 0 || dow === 6) {
        weekendDay = d;
        break;
      }
    }
    const dayCell = (day: number) =>
      page.locator('.va-day-cell', {
        has: page.locator('.va-day-number', { hasText: new RegExp(`^${day}$`) }),
      }).first();

    // On desktop in Calendar view, full month name is displayed
    await expect(page.getByTestId('va-period-label')).toHaveText(expectedMonthLabelDesktop);

    // Verify "+ Abwesenheit eintragen" IS visible
    const addBtn = page.getByRole('button', { name: /(Abwesenheit eintragen|Add Absence)/i });
    await expect(addBtn).toBeVisible();

    // Open add modal
    await addBtn.click();
    await expect(page.getByRole('heading', { name: /(Abwesenheit eintragen|Add Absence)/i })).toBeVisible();

    // Fill form: 10..15 of current month, Note "Bufdi Seminar A"
    const startInput = page.locator('.va-modal input[placeholder="TT.MM.JJJJ"]').first();
    const endInput = page.locator('.va-modal input[placeholder="TT.MM.JJJJ"]').nth(1);
    const noteInput = page.locator('#va-note-input');

    await startInput.fill(absenceStartDE);
    await endInput.fill(absenceEndDE);
    await noteInput.fill('Bufdi Seminar A');

    // Save
    await page.locator('.va-modal').getByRole('button', { name: /(Speichern|Save)/i }).click();
    await expect(page.getByRole('heading', { name: /(Abwesenheit eintragen|Add Absence)/i })).toBeHidden();

    // Switch to List view (Desktop)
    await page.getByRole('button', { name: /(Liste|List)/i }).click();
    // In List view, the selector is a year selector showing the current year
    await expect(page.getByTestId('va-period-label')).toHaveText(String(currentYear));
    await expect(page.locator('.va-desktop-table')).toBeVisible();
    await expect(page.locator('.va-mobile-cards')).toBeHidden();
    await expect(page.locator('.va-desktop-table').getByText(absenceRangeDE)).toBeVisible();
    await expect(page.locator('.va-desktop-table').getByText('Bufdi Seminar A')).toBeVisible();
    await expect(page.locator('.va-desktop-table').getByText(/6 (Tage|days)/i)).toBeVisible();

    // Navigating to previous year filters out the current-year absence; Today button restores current year
    await page.getByTestId('va-period-selector').getByRole('button', { name: 'Vorheriges Jahr' }).click();
    await expect(page.getByTestId('va-period-label')).toHaveText(String(currentYear - 1));
    await expect(page.locator('.va-desktop-table')).toBeHidden();
    await page.locator('.va-today-btn').click();
    await expect(page.getByTestId('va-period-label')).toHaveText(String(currentYear));
    await expect(page.locator('.va-desktop-table').getByText('Bufdi Seminar A')).toBeVisible();

    // Switch back to Calendar view to test markings, colors, and hover
    await page.getByRole('button', { name: /(Kalender|Calendar)/i }).click();

    // Weekdays without absence should have greenish styling
    const okWeekdayCell = dayCell(okWeekdayDay);
    await expect(okWeekdayCell).toHaveClass(/is-weekday-ok/);

    // Weekends should have weekend class and not greenish
    const weekendCell = dayCell(weekendDay);
    await expect(weekendCell).toHaveClass(/is-weekend/);
    await expect(weekendCell).not.toHaveClass(/is-weekday-ok/);

    // Hover over existing absence (10..15)
    const day12 = dayCell(12);
    await day12.hover();
    await expect(day12).toHaveClass(/is-absence-hovered/);
    await expect(day12.locator('.va-hover-pencil')).toBeVisible();

    // Test Two-Click Range Selection Flow:
    // Click Day 23 (start date)
    const day23 = dayCell(23);
    await day23.click();

    // Selection bar appears with "Enddatum auswählen"
    const selectionBar = page.locator('.va-selection-bar');
    await expect(selectionBar).toBeVisible();
    await expect(selectionBar).toContainText(rangeStartDE);
    await expect(selectionBar).toContainText(/(Enddatum auswählen|Select end date)/i);

    // Hover Day 26 to test preview
    const day26 = dayCell(26);
    await day26.hover();
    await expect(day26).toHaveClass(/is-in-range/);

    // Click Day 26 to finalize range
    await day26.click();

    // Add Absence modal opens pre-filled with 23..26 of current month
    await expect(page.getByRole('heading', { name: /(Abwesenheit eintragen|Add Absence)/i })).toBeVisible();
    await expect(startInput).toHaveValue(rangeStartDE);
    await expect(endInput).toHaveValue(rangeEndDE);

    // Cancel modal
    await page.getByRole('button', { name: /(Abbrechen|Cancel)/i }).click();
    await expect(page.getByRole('heading', { name: /(Abwesenheit eintragen|Add Absence)/i })).toBeHidden();

    // Mobile viewport verification: badge text should be hidden in calendar, 3-letter month name shown, "..." menu edits BuFDI name, and cards shown in List view
    await page.setViewportSize({ width: 375, height: 667 });
    const mobileBadgeText = page.locator('.va-badge-type').first();
    await expect(mobileBadgeText).toBeHidden();
    await expect(page.getByTestId('va-period-label')).toHaveText(expectedMonthLabelMobile);

    // Test mobile "..." overflow menu -> BuFDI Name popover with OK/Cancel buttons
    const mobileOverflowBtn = page.getByTestId('va-mobile-overflow-btn');
    await expect(mobileOverflowBtn).toBeVisible();
    await mobileOverflowBtn.click();
    const overflowBufdiBtn = page.getByTestId('va-overflow-bufdi-name-btn');
    await expect(overflowBufdiBtn).toBeVisible();
    await overflowBufdiBtn.click();
    await expect(bufdiNameInput).toBeVisible();
    await expect(bufdiNameInput).toHaveValue('Max');
    await page.getByTestId('va-bufdi-name-cancel-btn').click();
    await expect(bufdiNameInput).toBeHidden();

    // In List view on mobile, year selector is shown, cards should be displayed and desktop table hidden
    await page.getByRole('button', { name: /(Liste|List)/i }).click();
    await expect(page.getByTestId('va-period-label')).toHaveText(String(currentYear));
    await expect(page.locator('.va-mobile-cards')).toBeVisible();
    await expect(page.locator('.va-desktop-table')).toBeHidden();
    const firstCard = page.locator('.va-card').first();
    await expect(firstCard).toBeVisible();
    await expect(firstCard).toContainText(absenceRangeDE);
    await expect(firstCard).toContainText('Bufdi Seminar A');

    // Switch back to Calendar view and restore desktop viewport
    await page.getByRole('button', { name: /(Kalender|Calendar)/i }).click();
    await page.setViewportSize({ width: 1280, height: 800 });

    // Try creating an overlapping absence
    await addBtn.click();

    // Verify Date Picker dropdown opens and marks existing absence in current month
    await page.locator('.va-picker-btn').first().click();
    await expect(page.locator('.easy-edit-calendar-dropdown')).toBeVisible();
    const markedDay = page.locator('.easy-edit-calendar-dropdown [title*="Bufdi Seminar A"]').first();
    await expect(markedDay).toBeVisible();
    // Close picker by clicking the button
    await page.locator('.va-picker-btn').first().click();

    await startInput.fill(overlapStartDE);
    await endInput.fill(overlapEndDE);
    await noteInput.fill('Overlap Test');
    await page.locator('.va-modal').getByRole('button', { name: /(Speichern|Save)/i }).click();

    // Should display overlap error
    await expect(page.getByText(/(überschneidet sich mit einer bestehenden Abwesenheit|overlaps with an existing absence)/i)).toBeVisible();

    // Cancel modal
    await page.getByRole('button', { name: /(Abbrechen|Cancel)/i }).click();
    await expect(page.getByRole('heading', { name: /(Abwesenheit eintragen|Add Absence)/i })).toBeHidden();

    // Switch to List view to edit and delete
    await page.getByRole('button', { name: /(Liste|List)/i }).click();

    // Edit the existing absence
    await page.locator('.va-icon-btn[title="Bearbeiten"]').first().click();
    await expect(page.getByRole('heading', { name: /(Abwesenheit bearbeiten|Edit Absence)/i })).toBeVisible();

    // Verify Delete button is present in the Edit dialog
    const deleteInEditBtn = page.locator('.va-modal .va-btn-delete');
    await expect(deleteInEditBtn).toBeVisible();

    await noteInput.fill('Bufdi Seminar A (Aktualisiert)');
    await page.locator('.va-modal').getByRole('button', { name: /(Speichern|Save)/i }).click();
    await expect(page.getByRole('heading', { name: /(Abwesenheit bearbeiten|Edit Absence)/i })).toBeHidden();
    await expect(page.locator('.va-desktop-table').getByText('Bufdi Seminar A (Aktualisiert)')).toBeVisible();

    // Reopen Edit dialog and delete directly from it!
    await page.locator('.va-icon-btn[title="Bearbeiten"]').first().click();
    await expect(page.getByRole('heading', { name: /(Abwesenheit bearbeiten|Edit Absence)/i })).toBeVisible();
    await deleteInEditBtn.click();
    await expect(page.getByRole('heading', { name: /(Abwesenheit löschen|Delete Absence)/i })).toBeVisible();
    await page.locator('.va-modal .va-btn-primary').click();
    await expect(page.getByRole('heading', { name: /(Abwesenheit löschen|Delete Absence)/i })).toBeHidden();

    // Verify it is removed
    await expect(page.locator('.va-desktop-table').getByText('Bufdi Seminar A (Aktualisiert)')).toBeHidden();
    await expect(page.locator('.va-mobile-cards').getByText('Bufdi Seminar A (Aktualisiert)')).toBeHidden();

    // Verify Audit log contains INSERT, UPDATE, DELETE for volunteer_absence
    const auditRes = await request.get('/api/audit-logs?limit=50', {
      headers: { Authorization: 'Bearer developer@example.com' },
    });
    expect(auditRes.ok()).toBeTruthy();
    const auditData = await auditRes.json();
    const logs = Array.isArray(auditData) ? auditData : auditData.logs;
    const volunteerLogs = logs.filter((l: any) => l.entity_type === 'volunteer_absence');
    expect(volunteerLogs.length).toBeGreaterThanOrEqual(3);
    const ops = volunteerLogs.map((l: any) => l.operation);
    expect(ops).toContain('INSERT');
    expect(ops).toContain('UPDATE');
    expect(ops).toContain('DELETE');
  });

  test('verifies dashboard/Kochansicht header displays volunteer absence notice with custom name', async ({ request, page }) => {
    // 1. Reset database state
    const resetRes = await request.post('/api/test/reset');
    expect(resetRes.ok()).toBeTruthy();

    await page.addInitScript(() => {
      localStorage.setItem('token', 'developer@example.com');
    });

    const now = new Date();
    const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

    // 2. Open dashboard initially (no absence active today) and verify Home warning is hidden + TODOs header is regular
    await page.goto('/#dashboard');
    await expect(page.locator('.kiosk-card-meal')).toBeVisible();
    await expect(page.getByTestId('kiosk-bufdi-absence-warning')).toHaveCount(0);

    await page.getByTestId('kiosk-todos-btn').click();
    const todosHeader = page.locator('.kiosk-card-todos .kiosk-card-header span');
    await expect(todosHeader).toBeVisible();
    await expect(todosHeader).toHaveText('Hinweise & Aufgaben');

    // 3. Configure BuFDI name in volunteer absences management
    await page.goto('/#volunteerAbsences');
    await expect(page.getByTestId('volunteer-absences-tab')).toBeVisible();

    await page.getByTestId('va-bufdi-name-edit-btn').click();
    const bufdiNameInput = page.getByTestId('va-bufdi-name-input');
    await expect(bufdiNameInput).toBeVisible();
    await bufdiNameInput.fill('Max Mustermann');
    await page.getByTestId('va-bufdi-name-save-btn').click();
    await expect(page.getByTestId('va-bufdi-name-saved-badge')).toBeVisible();
    await expect(page.getByTestId('va-bufdi-name-display')).toHaveText('Max Mustermann');

    // 4. Create a volunteer absence covering today
    const addBtn = page.getByRole('button', { name: /(Abwesenheit eintragen|Add Absence)/i });
    await addBtn.click();
    await expect(page.getByRole('heading', { name: /(Abwesenheit eintragen|Add Absence)/i })).toBeVisible();

    // Verify BuFDI name field in modal defaults to global name
    const modalBufdiName = page.getByTestId('va-modal-bufdi-name-input');
    await expect(modalBufdiName).toBeVisible();
    await expect(modalBufdiName).toHaveValue('Max Mustermann');

    const parts = todayStr.split('-');
    const todayDE = `${parts[2]}.${parts[1]}.${parts[0]}`;
    const startInput = page.locator('.va-modal input[placeholder="TT.MM.JJJJ"]').first();
    const endInput = page.locator('.va-modal input[placeholder="TT.MM.JJJJ"]').nth(1);
    const noteInput = page.locator('#va-note-input');

    await startInput.fill(todayDE);
    await endInput.fill(todayDE);
    await noteInput.fill('Krank');
    await page.locator('.va-modal').getByRole('button', { name: /(Speichern|Save)/i }).click();
    await expect(page.getByRole('heading', { name: /(Abwesenheit eintragen|Add Absence)/i })).toBeHidden();

    // 5. Navigate to dashboard - Home view must show warning under cook/food/allergens, and TODOs tab header must show absence notice
    await page.goto('/#dashboard');
    const mealCard = page.locator('.kiosk-card-meal');
    const homeWarning = page.getByTestId('kiosk-bufdi-absence-warning');
    await expect(mealCard).toBeVisible();
    await expect(homeWarning).toBeVisible();
    await expect(homeWarning.locator('svg')).toBeVisible();
    await expect(homeWarning).toHaveText('Max Mustermann heute nicht im Haus!');

    const mealBox = await mealCard.boundingBox();
    const warningBox = await homeWarning.boundingBox();
    expect(mealBox).not.toBeNull();
    expect(warningBox).not.toBeNull();
    if (mealBox && warningBox) {
      expect(warningBox.y).toBeGreaterThanOrEqual(mealBox.y + mealBox.height);
    }

    await page.getByTestId('kiosk-todos-btn').click();
    await expect(todosHeader).toBeVisible();
    await expect(todosHeader).toHaveText('Hinweise & Aufgaben - ! Max Mustermann nicht im Haus !');

    // 6. Update the absence's BuFDI name to "Lisa & Tom"
    await page.goto('/#volunteerAbsences');
    await expect(page.getByTestId('volunteer-absences-tab')).toBeVisible();
    await page.getByRole('button', { name: /(Liste|List)/i }).click();
    await page.locator('.va-icon-btn[title="Bearbeiten"]').first().click();
    await expect(page.getByRole('heading', { name: /(Abwesenheit bearbeiten|Edit Absence)/i })).toBeVisible();
    await expect(page.getByTestId('va-modal-bufdi-name-input')).toHaveValue('Max Mustermann');
    await page.getByTestId('va-modal-bufdi-name-input').fill('Lisa & Tom');
    await page.locator('.va-modal').getByRole('button', { name: /(Speichern|Save)/i }).click();
    await expect(page.getByRole('heading', { name: /(Abwesenheit bearbeiten|Edit Absence)/i })).toBeHidden();

    // 7. Verify dashboard immediately shows updated name from absence property on Home and TODOs
    await page.goto('/#dashboard');
    await expect(homeWarning).toBeVisible();
    await expect(homeWarning).toHaveText('Lisa & Tom heute nicht im Haus!');

    await page.getByTestId('kiosk-todos-btn').click();
    await expect(todosHeader).toBeVisible();
    await expect(todosHeader).toHaveText('Hinweise & Aufgaben - ! Lisa & Tom nicht im Haus !');

    // 8. Delete the absence and verify Home warning disappears and TODOs header reverts to regular "Hinweise & Aufgaben"
    await page.goto('/#volunteerAbsences');
    await page.getByRole('button', { name: /(Liste|List)/i }).click();
    await page.locator('.va-icon-btn[title="Bearbeiten"]').first().click();
    await page.locator('.va-modal .va-btn-delete').click();
    await page.locator('.va-modal .va-btn-primary').click();

    await page.goto('/#dashboard');
    await expect(page.locator('.kiosk-card-meal')).toBeVisible();
    await expect(homeWarning).toHaveCount(0);

    await page.getByTestId('kiosk-todos-btn').click();
    await expect(todosHeader).toBeVisible();
    await expect(todosHeader).toHaveText('Hinweise & Aufgaben');
  });
});
