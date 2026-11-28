import { test, expect } from '@playwright/test';

test.describe('Test Case 9: Adaptive Cards & Bottom-Sheet Popovers for Parents, Children, and Families Tabs', () => {
  test('renders cards with labeled rows on mobile and opens popovers as bottom-sheets', async ({ request, page }) => {
    // 1. Reset DB state
    const resetRes = await request.post('/api/test/reset');
    expect(resetRes.ok()).toBeTruthy();

    // 2. Create family with parent and child
    const createFamRes = await request.post('/api/families', {
      headers: { Authorization: 'Bearer developer@example.com' },
      data: {
        parents: [
          {
            first_name: 'Sabine',
            last_name: 'Müller',
            address: 'Hauptstraße 15, 70173 Stuttgart',
            emails: [
              {
                value: 'sabine.mueller@example.com',
                identifier_email: true,
                address_list: true,
              },
            ],
            phones: [
              {
                value: '0171 9988776',
                address_list: true,
              },
            ],
          },
        ],
      },
    });
    expect(createFamRes.ok()).toBeTruthy();
    const fam = await createFamRes.json();

    const timChildId = crypto.randomUUID();
    const createTimRes = await request.post(`/api/families/${fam.id}/children`, {
      headers: { Authorization: 'Bearer developer@example.com' },
      data: {
        id: timChildId,
        family_id: fam.id,
        first_name: 'Tim',
        last_name: 'Müller',
        birth_date: '2020-05-12',
      },
    });
    expect(createTimRes.ok()).toBeTruthy();

    const todayStr = new Date().toISOString().split('T')[0];
    const addGcRes = await request.post(`/api/children/${timChildId}/group_changes`, {
      headers: { Authorization: 'Bearer developer@example.com' },
      data: {
        child_id: timChildId,
        change_date: todayStr,
        target_group: 2,
      },
    });
    expect(addGcRes.ok()).toBeTruthy();

    // 3. Set mobile viewport and authenticate
    await page.addInitScript(() => {
      localStorage.setItem('token', 'developer@example.com');
    });

    await page.setViewportSize({ width: 500, height: 800 });
    await page.goto('/#parents');

    // -------------------------------------------------------------
    // Test Parents Tab on Mobile
    // -------------------------------------------------------------
    const parentsTab = page.getByRole('button', { name: 'Eltern(MGA)', exact: true });
    await expect(parentsTab).toBeVisible();
    await parentsTab.click();
    await expect(parentsTab).toHaveClass(/active/);
    await page.waitForLoadState('networkidle');

    // Verify parents table thead is hidden on mobile
    const parentsThead = page.locator('.parents-table thead');
    await expect(parentsThead).toBeHidden();

    // Verify parent row is rendered as a flex-column card
    const sabineRow = page.locator('.parents-table tbody tr:not(.family-group-row)', { hasText: 'Sabine' });
    await expect(sabineRow).toBeVisible();
    const sabineDisplay = await sabineRow.evaluate((el) => getComputedStyle(el).display);
    const sabineFlexDirection = await sabineRow.evaluate((el) => getComputedStyle(el).flexDirection);
    expect(sabineDisplay).toBe('flex');
    expect(sabineFlexDirection).toBe('column');

    // Verify parent card header with full person name in bold
    const parentCardHeader = sabineRow.locator('.card-person-header');
    await expect(parentCardHeader).toBeVisible();
    await expect(parentCardHeader).toHaveText('Sabine Müller');
    const pWeight = await parentCardHeader.evaluate((el) => getComputedStyle(el).fontWeight);
    expect(parseInt(pWeight, 10)).toBeGreaterThanOrEqual(700);

    // Verify data-label attributes are set on cells
    const firstNameCell = sabineRow.locator('td[data-column-id="first_name"]');
    await expect(firstNameCell).toHaveAttribute('data-label', /Vorname/i);
    await expect(firstNameCell).toHaveClass(/sticky-col/);

    const emailCell = sabineRow.locator('td[data-column-id="emails"]');
    await expect(emailCell).toHaveAttribute('data-label', /E-Mail/i);

    const phoneCell = sabineRow.locator('td[data-column-id="phones"]');
    await expect(phoneCell).toHaveAttribute('data-label', 'Tel.');

    const membershipCell = sabineRow.locator('td[data-column-id="th_membership"]');
    await expect(membershipCell).toHaveAttribute('data-label', 'Mitglied');

    // Verify pencil buttons in parent card are consistently sized (13x13) and horizontally aligned
    const parentPencilButtons = sabineRow.locator('.cell-edit-pencil-btn, .easy-edit-view-button-wrapper button');
    const parentPencilCount = await parentPencilButtons.count();
    expect(parentPencilCount).toBeGreaterThanOrEqual(4);
    const parentRightEdges: number[] = [];
    for (let i = 0; i < parentPencilCount; i++) {
      const btn = parentPencilButtons.nth(i);
      await expect(btn).toBeVisible();
      await btn.scrollIntoViewIfNeeded();
      const rect = await btn.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.x, width: r.width };
      });
      parentRightEdges.push(rect.x + rect.width);
      const svg = btn.locator('svg');
      await expect(svg).toHaveAttribute('width', '13');
      await expect(svg).toHaveAttribute('height', '13');
    }
    // Verify all pencil buttons align at the exact same right horizontal coordinate
    for (let i = 1; i < parentRightEdges.length; i++) {
      expect(Math.abs(parentRightEdges[i] - parentRightEdges[0])).toBeLessThan(3);
    }

    // Verify field values in parent card (given name Vorname, surname Nachname, emails, etc.) are horizontally aligned at the exact same left coordinate
    const parentFnVal = sabineRow.locator('td[data-column-id="first_name"] span').first();
    const parentLnVal = sabineRow.locator('td[data-column-id="last_name"] .easy-edit-value, td[data-column-id="last_name"] span').first();
    const parentEmailVal = sabineRow.locator('td[data-column-id="emails"] span').first();
    await expect(parentFnVal).toBeVisible();
    await expect(parentLnVal).toBeVisible();
    await expect(parentEmailVal).toBeVisible();
    const fnBox = await parentFnVal.boundingBox();
    const lnBox = await parentLnVal.boundingBox();
    const emailBox = await parentEmailVal.boundingBox();
    expect(fnBox).not.toBeNull();
    expect(lnBox).not.toBeNull();
    expect(emailBox).not.toBeNull();
    if (fnBox && lnBox && emailBox) {
      expect(Math.abs(fnBox.x - lnBox.x)).toBeLessThan(1.5);
      expect(Math.abs(fnBox.x - emailBox.x)).toBeLessThan(1.5);
    }

    // Verify streamlined single-row mobile toolbar on Parents tab:
    // Left: Search icon, Filter icon, Undo, Redo
    // Right: Impf. button, ... overflow menu button (containing Spalten, Sortierung, Familie hinzufügen)
    const parentsSearchBtn = page.getByTestId('overview-mobile-search-btn');
    const parentsFilterBtn = page.locator('.lifecycle-filter-button.mobile-only');
    const parentsOverflowBtn = page.getByTestId('mga-mobile-overflow-btn');
    await expect(parentsSearchBtn).toBeVisible();
    await expect(parentsFilterBtn).toBeVisible();
    await expect(parentsOverflowBtn).toBeVisible();
    await expect(parentsSearchBtn).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('.search-input')).not.toBeVisible();

    // Pressing Ctrl+F on mobile expands the search drawer and focuses the input
    await page.keyboard.press('Control+f');
    await expect(parentsSearchBtn).toHaveAttribute('aria-expanded', 'true');
    const searchInput = page.locator('.search-input');
    await expect(searchInput).toBeVisible();
    await expect(searchInput).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(parentsSearchBtn).toHaveAttribute('aria-expanded', 'false');
    await expect(searchInput).not.toBeVisible();

    // Verify Impfstatus button label is abbreviated "Impf." on mobile
    const impfBtn = page.locator('.vaccination-status-btn.mobile-only, .vaccination-controls-slot.mobile-only .vaccination-status-btn');
    await expect(impfBtn).toBeVisible();
    await expect(impfBtn).toHaveText('Impf.');

    // In cards view: verify "..." overflow button is to the right of the "Impf." button on the same single row
    const pSearchBtnBox = await parentsSearchBtn.boundingBox();
    const impfBox = await impfBtn.boundingBox();
    const pOverflowBox = await parentsOverflowBtn.boundingBox();
    expect(pSearchBtnBox).not.toBeNull();
    expect(impfBox).not.toBeNull();
    expect(pOverflowBox).not.toBeNull();
    if (pSearchBtnBox && impfBox && pOverflowBox) {
      expect(pOverflowBox.x).toBeGreaterThan(impfBox.x);
      expect(Math.abs(pOverflowBox.y - impfBox.y)).toBeLessThan(6);
      expect(Math.abs(pSearchBtnBox.y - impfBox.y)).toBeLessThan(6);
    }

    // Test opening "..." overflow menu and then column selector on mobile
    await parentsOverflowBtn.click();
    const overflowSheet = page.locator('.cell-popover-bottom-sheet');
    await expect(overflowSheet).toBeVisible();
    await expect(page.getByTestId('mga-overflow-columns-btn')).toBeVisible();
    await expect(page.getByTestId('mga-overflow-sort-btn')).toBeVisible();
    await expect(page.getByTestId('mga-overflow-add-family-btn')).toBeVisible();
    await page.getByTestId('mga-overflow-columns-btn').click();

    const colSheet = page.locator('.cell-popover-bottom-sheet');
    await expect(colSheet).toBeVisible();
    await expect(colSheet).toContainText(/Spalten.*ausblenden/i);
    await page.keyboard.press('Escape');
    await expect(colSheet).toBeHidden();

    // In cards view: clicking field text does NOT open bottom sheet, tapping pencil opens it
    await emailCell.click();
    await expect(page.locator('.cell-popover-mobile-backdrop')).toBeHidden();
    await emailCell.locator('.cell-edit-pencil-btn').click();

    const mobileBackdrop = page.locator('.cell-popover-mobile-backdrop');
    await expect(mobileBackdrop).toBeVisible();

    const bottomSheet = page.locator('.cell-popover-bottom-sheet');
    await expect(bottomSheet).toBeVisible();
    await expect(bottomSheet).toContainText('sabine.mueller@example.com');

    // Verify bottom sheet touches the bottom edge and spans full width
    const sheetBox = await bottomSheet.boundingBox();
    expect(sheetBox).not.toBeNull();
    if (sheetBox) {
      expect(sheetBox.width).toBeCloseTo(500, 0);
      expect(Math.round(sheetBox.y + sheetBox.height)).toBeGreaterThanOrEqual(790);
    }

    // Close bottom sheet by clicking backdrop
    await mobileBackdrop.click({ position: { x: 20, y: 20 } });
    await expect(bottomSheet).toBeHidden();

    // Edit in mobile card view opens popover
    const editBtn = firstNameCell.locator('.easy-edit-button').first();
    await editBtn.click();
    const nameInput = page.locator('input.first-name-input');
    await expect(nameInput).toBeVisible();
    await nameInput.fill('Sabina');
    await nameInput.press('Enter');
    await expect(sabineRow).toContainText('Sabina');
    await expect(parentCardHeader).toHaveText('Sabina Müller');

    // -------------------------------------------------------------
    // Test Children Tab on Mobile
    // -------------------------------------------------------------
    const childrenTab = page.getByRole('button', { name: 'Kinder(MGA)', exact: true });
    await expect(childrenTab).toBeVisible();
    await childrenTab.click();
    await expect(childrenTab).toHaveClass(/active/);
    await page.waitForLoadState('networkidle');

    // In cards view: verify "..." overflow button is to the right of the "Impf." button on the same single row in Children tab
    const cSearchBtn = page.getByTestId('overview-mobile-search-btn');
    const cImpfBtn = page.locator('.vaccination-controls-slot.mobile-only .vaccination-status-btn');
    const childrenOverflowBtn = page.getByTestId('mga-mobile-overflow-btn');
    await expect(cSearchBtn).toBeVisible();
    await expect(cImpfBtn).toBeVisible();
    await expect(cImpfBtn).toHaveText('Impf.');
    await expect(childrenOverflowBtn).toBeVisible();
    const cSearchBox = await cSearchBtn.boundingBox();
    const cImpfBox = await cImpfBtn.boundingBox();
    const cOverflowBox = await childrenOverflowBtn.boundingBox();
    expect(cSearchBox).not.toBeNull();
    expect(cImpfBox).not.toBeNull();
    expect(cOverflowBox).not.toBeNull();
    if (cSearchBox && cImpfBox && cOverflowBox) {
      expect(cOverflowBox.x).toBeGreaterThan(cImpfBox.x);
      expect(Math.abs(cOverflowBox.y - cImpfBox.y)).toBeLessThan(6);
      expect(Math.abs(cSearchBox.y - cImpfBox.y)).toBeLessThan(6);
    }

    // Verify child row renders as a card
    const timRow = page.locator('.children-table tbody tr:not(.family-group-row)', { hasText: 'Tim' });
    await expect(timRow).toBeVisible();
    const timDisplay = await timRow.evaluate((el) => getComputedStyle(el).display);
    expect(timDisplay).toBe('flex');

    // Verify child card header with full person name in bold
    const childCardHeader = timRow.locator('.card-person-header');
    await expect(childCardHeader).toBeVisible();
    await expect(childCardHeader).toHaveText('Tim Müller');
    const cWeight = await childCardHeader.evaluate((el) => getComputedStyle(el).fontWeight);
    expect(parseInt(cWeight, 10)).toBeGreaterThanOrEqual(700);

    const childFirstNameCell = timRow.locator('td[data-column-id="first_name"]');
    await expect(childFirstNameCell).toHaveClass(/sticky-col/);

    // Verify child card field values are horizontally aligned (Vorname, Nachname, Geb., etc.)
    const childFnVal = timRow.locator('td[data-column-id="first_name"] span').first();
    const childLnVal = timRow.locator('td[data-column-id="last_name"] .easy-edit-value, td[data-column-id="last_name"] span').first();
    const childBdVal = timRow.locator('td[data-column-id="birth_date"] .easy-edit-value, td[data-column-id="birth_date"] span').first();
    await expect(childFnVal).toBeVisible();
    await expect(childLnVal).toBeVisible();
    await expect(childBdVal).toBeVisible();
    const cFnBox = await childFnVal.boundingBox();
    const cLnBox = await childLnVal.boundingBox();
    const cBdBox = await childBdVal.boundingBox();
    expect(cFnBox).not.toBeNull();
    expect(cLnBox).not.toBeNull();
    expect(cBdBox).not.toBeNull();
    if (cFnBox && cLnBox && cBdBox) {
      expect(Math.abs(cFnBox.x - cLnBox.x)).toBeLessThan(1.5);
      expect(Math.abs(cFnBox.x - cBdBox.x)).toBeLessThan(1.5);
    }

    const childBirthDateCell = timRow.locator('td[data-column-id="birth_date"]');
    await expect(childBirthDateCell).toHaveAttribute('data-label', 'Geb.');
    const birthDateLabelText = await childBirthDateCell.evaluate((el) => getComputedStyle(el, '::before').content);
    expect(birthDateLabelText.replace(/"/g, '')).toBe('Geb.');

    const childStartDateCell = timRow.locator('td[data-column-id="start_date"]');
    await expect(childStartDateCell).toHaveAttribute('data-label', 'Start');
    const startDateLabelText = await childStartDateCell.evaluate((el) => getComputedStyle(el, '::before').content);
    expect(startDateLabelText.replace(/"/g, '')).toBe('Start');

    const groupCell = timRow.locator('td[data-column-id="group"]');
    await expect(groupCell).toHaveAttribute('data-label', /Gruppe/i);

    // Tap pencil button to open GroupChanges bottom sheet
    await groupCell.locator('.cell-edit-pencil-btn').click();
    await expect(page.locator('.cell-popover-mobile-backdrop')).toBeVisible();
    const groupBottomSheet = page.locator('.cell-popover-bottom-sheet');
    await expect(groupBottomSheet).toBeVisible();
    await expect(groupBottomSheet).toContainText('Grosse Gruppe');

    const mobileStartDateWrapper = timRow.locator('td[data-column-id="start_date"] .startdatum-cell-wrapper');
    const mobileGroupWrapper = groupCell.locator('.child-group-cell-wrapper');
    await expect(mobileStartDateWrapper).toHaveCSS('background-color', /rgba\(170, 59, 255, 0\.1\)|rgba\(192, 132, 252, 0\.15\)/);
    await expect(mobileGroupWrapper).toHaveCSS('background-color', /rgba\(170, 59, 255, 0\.1\)|rgba\(192, 132, 252, 0\.15\)/);

    // Close bottom sheet via Escape
    await page.keyboard.press('Escape');
    await expect(groupBottomSheet).toBeHidden();
    await expect(mobileStartDateWrapper).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(mobileGroupWrapper).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');

    // Tap pencil button on start date to open GroupChanges bottom sheet in mobile card
    const startDateCell = timRow.locator('td[data-column-id="start_date"]');
    await startDateCell.locator('.cell-edit-pencil-btn').click();
    await expect(groupBottomSheet).toBeVisible();

    // Verify both start date and group are highlighted when opened from start date pencil icon on mobile card
    await expect(mobileStartDateWrapper).toHaveCSS('background-color', /rgba\(170, 59, 255, 0\.1\)|rgba\(192, 132, 252, 0\.15\)/);
    await expect(mobileGroupWrapper).toHaveCSS('background-color', /rgba\(170, 59, 255, 0\.1\)|rgba\(192, 132, 252, 0\.15\)/);

    await page.keyboard.press('Escape');
    await expect(groupBottomSheet).toBeHidden();

    // Verify pencil buttons in child card are consistently sized (13x13) and horizontally aligned
    const childPencilButtons = timRow.locator('.cell-edit-pencil-btn, .easy-edit-view-button-wrapper button');
    const childPencilCount = await childPencilButtons.count();
    expect(childPencilCount).toBeGreaterThanOrEqual(4);
    const childRightEdges: number[] = [];
    for (let i = 0; i < childPencilCount; i++) {
      const btn = childPencilButtons.nth(i);
      await expect(btn).toBeVisible();
      await btn.scrollIntoViewIfNeeded();
      const rect = await btn.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.x, width: r.width };
      });
      childRightEdges.push(rect.x + rect.width);
      const svg = btn.locator('svg');
      await expect(svg).toHaveAttribute('width', '13');
      await expect(svg).toHaveAttribute('height', '13');
    }
    // Verify all pencil buttons align at the exact same right horizontal coordinate
    for (let i = 1; i < childRightEdges.length; i++) {
      expect(Math.abs(childRightEdges[i] - childRightEdges[0])).toBeLessThan(3);
    }

    // -------------------------------------------------------------
    // Test Families Tab on Mobile
    // -------------------------------------------------------------
    const familiesTab = page.getByRole('button', { name: 'Familien(MGA)', exact: true });
    await expect(familiesTab).toBeVisible();
    await familiesTab.click();
    await expect(familiesTab).toHaveClass(/active/);
    await page.waitForLoadState('networkidle');

    // Verify single-row toolbar in Families tab on mobile (and no accidental Print button)
    const fSearchBtn = page.getByTestId('overview-mobile-search-btn');
    const familiesOverflowBtn = page.getByTestId('mga-mobile-overflow-btn');
    await expect(fSearchBtn).toBeVisible();
    await expect(familiesOverflowBtn).toBeVisible();
    await expect(page.getByTestId('print-toolbar-button-mga')).toHaveCount(0);
    const fSearchBox = await fSearchBtn.boundingBox();
    const fOverflowBox = await familiesOverflowBtn.boundingBox();
    expect(fSearchBox).not.toBeNull();
    expect(fOverflowBox).not.toBeNull();
    if (fSearchBox && fOverflowBox) {
      expect(Math.abs(fOverflowBox.y - fSearchBox.y)).toBeLessThan(6);
    }

    // Verify families table renders family row as a card
    const famRow = page.locator('.families-table tbody tr', { hasText: 'Müller' });
    await expect(famRow).toBeVisible();
    const famDisplay = await famRow.evaluate((el) => getComputedStyle(el).display);
    expect(famDisplay).toBe('flex');

    // 1. Family name
    const familyNameCell = famRow.locator('td[data-column-id="family_name"]');
    await expect(familyNameCell).toContainText('Müller');

    // 2. Parents cell
    const parentsCell = famRow.locator('td[data-column-id="parents"]');
    await expect(parentsCell).toContainText('Sabina Müller');

    // 3. Children cell with child name, birthdate, and group
    const childrenCell = famRow.locator('td[data-column-id="children"]');
    await expect(childrenCell).toContainText('Tim Müller');
    await expect(childrenCell).toContainText('12.05.2020');
    await expect(childrenCell).toContainText(/Grosse Gr\./);

    // Verify children data color in dark mode matches the text color in children-table (var(--text))
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
    const childrenColorDark = await childrenCell.evaluate((el) => getComputedStyle(el).color);
    expect(childrenColorDark).toBe('rgb(232, 234, 237)');
    await page.evaluate(() => document.documentElement.removeAttribute('data-theme'));

    // -------------------------------------------------------------
    // Test Switch back to Desktop Viewport
    // -------------------------------------------------------------
    await page.setViewportSize({ width: 1200, height: 800 });

    // Verify "Add family" is next to search box on desktop
    const dtAddFamilyBtn = page.getByRole('button', { name: 'Familie hinzufügen' });
    const dtSearchInput = page.locator('.search-input');
    await expect(dtAddFamilyBtn).toBeVisible();
    await expect(dtSearchInput).toBeVisible();
    const dtAddBox = await dtAddFamilyBtn.boundingBox();
    const dtSearchBox = await dtSearchInput.boundingBox();
    expect(dtAddBox).not.toBeNull();
    expect(dtSearchBox).not.toBeNull();
    if (dtAddBox && dtSearchBox) {
      expect(dtAddBox.y).toBeGreaterThan(dtSearchBox.y);
    }

    // Pressing Ctrl+F on desktop focuses the search input
    await page.keyboard.press('Control+f');
    await expect(dtSearchInput).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dtSearchInput).not.toBeFocused();

    // In table view on desktop: "Columns" is next to the zoom selector in the controls row
    const dtThead = page.locator('.families-table thead');
    await expect(dtThead).toBeVisible();
    await expect(dtThead.getByRole('button', { name: 'Spalten' })).toHaveCount(0);
    const zoomContainer = page.locator('.table-zoom-control-container');
    await expect(zoomContainer.getByTestId('table-zoom-button')).toBeVisible();
    const desktopColumnsBtn = zoomContainer.getByRole('button', { name: 'Spalten' });
    await expect(desktopColumnsBtn).toBeVisible();
    await desktopColumnsBtn.click();
    const dtColPopover = page.locator('.glass-popup');
    await expect(dtColPopover).toBeVisible();
    await expect(dtColPopover).toContainText(/Spalten.*ausblenden/i);
    await page.keyboard.press('Escape');
    await expect(dtColPopover).toBeHidden();

    const dtFamRow = page.locator('.families-table tbody tr', { hasText: 'Müller' });
    await expect(dtFamRow).toBeVisible();
    const dtFamDisplay = await dtFamRow.evaluate((el) => getComputedStyle(el).display);
    expect(dtFamDisplay).toBe('table-row');

    // Switch to parents tab on desktop and verify card-person-header is hidden and first_name is sticky
    const dtParentsTab = page.getByRole('button', { name: 'Eltern(MGA)', exact: true });
    await dtParentsTab.click();
    await expect(page.locator('.parents-table .card-person-header')).toBeHidden();
    await expect(page.locator('.parents-table tbody tr:not(.family-group-row) td[data-column-id="first_name"]').first()).toHaveClass(/sticky-col/);

    // Verify hovering on first_name does NOT highlight unrelated pencil buttons (address, emails, phones, memberships)
    const dtParentRow = page.locator('.parents-table tbody tr:not(.family-group-row)', { hasText: 'Sabine' });
    await expect(dtParentRow).toBeVisible();
    const dtParentFirstNameCell = dtParentRow.locator('td[data-column-id="first_name"]');
    await dtParentFirstNameCell.hover();
    const parentPencils = dtParentRow.locator('.cell-edit-pencil-btn');
    const dtParentPencilCount = await parentPencils.count();
    expect(dtParentPencilCount).toBeGreaterThanOrEqual(2);
    for (let i = 0; i < dtParentPencilCount; i++) {
      const btn = parentPencils.nth(i);
      await expect.poll(async () => await btn.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgba(0, 0, 0, 0)');
    }

    // Switch to children tab on desktop and verify hovering on birth_date does NOT highlight unrelated pencil buttons
    const dtChildrenTab = page.getByRole('button', { name: 'Kinder(MGA)', exact: true });
    await dtChildrenTab.click();
    const dtChildRow = page.locator('.children-table tbody tr:not(.family-group-row)', { hasText: 'Müller' });
    await expect(dtChildRow).toBeVisible();
    const dtBirthDateCell = dtChildRow.locator('td[data-column-id="birth_date"]');
    await dtBirthDateCell.hover();

    const childPencils = dtChildRow.locator('.cell-edit-pencil-btn');
    const dtChildPencilCount = await childPencils.count();
    expect(dtChildPencilCount).toBeGreaterThanOrEqual(3);
    for (let i = 0; i < dtChildPencilCount; i++) {
      const btn = childPencils.nth(i);
      await expect.poll(async () => await btn.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgba(0, 0, 0, 0)');
    }

    // Hovering directly over a specific pencil button highlights ONLY that button
    const firstChildPencil = childPencils.first();
    await firstChildPencil.hover();
    await expect.poll(async () => await firstChildPencil.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)');
    // Remaining pencil buttons in the row stay unhighlighted
    for (let i = 1; i < dtChildPencilCount; i++) {
      const btn = childPencils.nth(i);
      await expect.poll(async () => await btn.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgba(0, 0, 0, 0)');
    }

    // In Children tab on desktop table layout: clicking edit pencil on "start date" highlights BOTH "start date" and "group"
    const dtChildStartDateWrapper = dtChildRow.locator('td[data-column-id="start_date"] .startdatum-cell-wrapper');
    const dtChildGroupWrapper = dtChildRow.locator('td[data-column-id="group"] .child-group-cell-wrapper');
    const dtChildStartDatePencil = dtChildRow.locator('td[data-column-id="start_date"] .cell-edit-pencil-btn');

    await dtChildStartDatePencil.click();
    await expect(page.locator('.glass-popup')).toBeVisible();

    await expect(dtChildStartDateWrapper).toHaveCSS('background-color', /rgba\(170, 59, 255, 0\.1\)|rgba\(192, 132, 252, 0\.15\)/);
    await expect(dtChildGroupWrapper).toHaveCSS('background-color', /rgba\(170, 59, 255, 0\.1\)|rgba\(192, 132, 252, 0\.15\)/);

    await page.keyboard.press('Escape');
    await expect(page.locator('.glass-popup')).toBeHidden();
    await expect(dtChildStartDateWrapper).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(dtChildGroupWrapper).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');

    // In Children tab on desktop table layout: clicking edit pencil on "group" also highlights BOTH "start date" and "group"
    const dtChildGroupPencil = dtChildRow.locator('td[data-column-id="group"] .cell-edit-pencil-btn');
    await dtChildGroupPencil.click();
    await expect(page.locator('.glass-popup')).toBeVisible();

    await expect(dtChildStartDateWrapper).toHaveCSS('background-color', /rgba\(170, 59, 255, 0\.1\)|rgba\(192, 132, 252, 0\.15\)/);
    await expect(dtChildGroupWrapper).toHaveCSS('background-color', /rgba\(170, 59, 255, 0\.1\)|rgba\(192, 132, 252, 0\.15\)/);

    await page.keyboard.press('Escape');
    await expect(page.locator('.glass-popup')).toBeHidden();

    // Verify in-cell editors for first_name, last_name, birth_date on desktop do NOT expand cell width or shift table
    const dtChildBirthDateTd = dtChildRow.locator('td[data-column-id="birth_date"]');
    const dtChildFirstNameTd = dtChildRow.locator('td[data-column-id="first_name"]');
    const bDateBoxBefore = await dtChildBirthDateTd.boundingBox();
    const fNameBoxBefore = await dtChildFirstNameTd.boundingBox();
    expect(bDateBoxBefore).not.toBeNull();
    expect(fNameBoxBefore).not.toBeNull();

    // Open birth_date inline editor
    await dtChildBirthDateTd.locator('.easy-edit-button').click();
    const bDateInput = dtChildBirthDateTd.locator('input');
    await expect(bDateInput).toBeVisible();
    const bDateBoxAfter = await dtChildBirthDateTd.boundingBox();
    expect(bDateBoxAfter).not.toBeNull();
    // Layout must not shift: cell width must remain unchanged
    expect(Math.abs(bDateBoxAfter!.width - bDateBoxBefore!.width)).toBeLessThan(1);
    // Editor styling consistency
    await expect(bDateInput).toHaveCSS('box-sizing', 'border-box');
    await expect(bDateInput).toHaveCSS('border-radius', '4px');
    await expect(bDateInput).toHaveCSS('height', '28px');

    await page.keyboard.press('Escape');
    await expect(bDateInput).toBeHidden();

    // Open first_name popover editor
    await dtChildFirstNameTd.locator('.easy-edit-button').click();
    const fNameInput = page.locator('input.first-name-input');
    await expect(fNameInput).toBeVisible();
    const addrListNameInput = page.locator('input.address-list-name-input');
    await expect(addrListNameInput).toBeVisible();
    const fNameBoxAfter = await dtChildFirstNameTd.boundingBox();
    expect(fNameBoxAfter).not.toBeNull();
    expect(Math.abs(fNameBoxAfter!.width - fNameBoxBefore!.width)).toBeLessThan(1);

    await page.keyboard.press('Escape');
    await expect(fNameInput).toBeHidden();

    // Verify group column rendering of planned group changes (and removal of duration)
    const dtChildGroupTd = dtChildRow.locator('td[data-column-id="group"]');
    await expect(dtChildGroupTd).toContainText('Grosse Gr.');
    await expect(dtChildGroupTd).toContainText('seit');
    await expect(dtChildGroupTd).not.toContainText(/J.*M/);
    await expect(dtChildGroupTd).not.toContainText('->');

    // Add a planned non-exit group change in the future (Kleine Gruppe)
    const addFutureRes = await request.post(`/api/children/${timChildId}/group_changes`, {
      headers: { Authorization: 'Bearer developer@example.com' },
      data: {
        child_id: timChildId,
        change_date: '2028-09-01',
        target_group: 1,
      },
    });
    expect(addFutureRes.ok()).toBeTruthy();
    const futureGc = await addFutureRes.json();

    // Switch tab to trigger on-demand refetch of fresh data
    const dtParentsTabBtn = page.getByRole('button', { name: 'Eltern(MGA)', exact: true });
    const dtChildrenTabBtn = page.getByRole('button', { name: 'Kinder(MGA)', exact: true });
    await dtParentsTabBtn.click();
    await dtChildrenTabBtn.click();
    await page.waitForLoadState('networkidle');
    const dtChildRowUpdated = page.locator('.children-table tbody tr:not(.family-group-row)', { hasText: 'Tim' });
    const dtGroupUpdated = dtChildRowUpdated.locator('td[data-column-id="group"]');
    await expect(dtGroupUpdated).toContainText('(-> Kleine Gr. ab 01.09.2028)');
    await expect(dtGroupUpdated).not.toContainText(/J.*M/);

    // Update the future group change to exit (target_group: 0)
    const updateFutureRes = await request.put(`/api/children_group_changes/${futureGc.id}`, {
      headers: { Authorization: 'Bearer developer@example.com' },
      data: {
        change_date: '2028-09-01',
        target_group: 0,
      },
    });
    expect(updateFutureRes.ok()).toBeTruthy();

    await dtParentsTabBtn.click();
    await dtChildrenTabBtn.click();
    await page.waitForLoadState('networkidle');
    const dtChildRowExit = page.locator('.children-table tbody tr:not(.family-group-row)', { hasText: 'Tim' });
    const dtGroupExit = dtChildRowExit.locator('td[data-column-id="group"]');
    await expect(dtGroupExit).toContainText('(-> bis 01.09.2028)');
    await expect(dtGroupExit).not.toContainText(/J.*M/);
  });

  test('renders one card per family with alternating backgrounds on small screens in MGA > Families', async ({ request, page }) => {
    // 1. Reset DB state
    const resetRes = await request.post('/api/test/reset');
    expect(resetRes.ok()).toBeTruthy();

    // 2. Create family 1: Müller with child Tim
    const createFam1Res = await request.post('/api/families', {
      headers: { Authorization: 'Bearer developer@example.com' },
      data: {
        parents: [
          {
            first_name: 'Sabine',
            last_name: 'Müller',
            emails: [{ value: 'sabine@example.com', identifier_email: true, address_list: true }],
          },
        ],
      },
    });
    expect(createFam1Res.ok()).toBeTruthy();
    const fam1 = await createFam1Res.json();

    const timId = crypto.randomUUID();
    await request.post(`/api/families/${fam1.id}/children`, {
      headers: { Authorization: 'Bearer developer@example.com' },
      data: {
        id: timId,
        family_id: fam1.id,
        first_name: 'Tim',
        last_name: 'Müller',
        birth_date: '2020-05-12',
      },
    });

    // 3. Create family 2: Schneider with child Lena
    const createFam2Res = await request.post('/api/families', {
      headers: { Authorization: 'Bearer developer@example.com' },
      data: {
        parents: [
          {
            first_name: 'Frank',
            last_name: 'Schneider',
            emails: [{ value: 'frank@example.com', identifier_email: true, address_list: true }],
          },
        ],
      },
    });
    expect(createFam2Res.ok()).toBeTruthy();
    const fam2 = await createFam2Res.json();

    const lenaId = crypto.randomUUID();
    await request.post(`/api/families/${fam2.id}/children`, {
      headers: { Authorization: 'Bearer developer@example.com' },
      data: {
        id: lenaId,
        family_id: fam2.id,
        first_name: 'Lena',
        last_name: 'Schneider',
        birth_date: '2021-08-20',
      },
    });

    // 4. Set mobile viewport and authenticate
    await page.addInitScript(() => {
      localStorage.setItem('token', 'developer@example.com');
    });
    await page.setViewportSize({ width: 500, height: 800 });
    await page.goto('/#families');

    const familiesTab = page.getByRole('button', { name: 'Familien(MGA)', exact: true });
    await expect(familiesTab).toBeVisible();
    await expect(familiesTab).toHaveClass(/active/);
    await page.waitForLoadState('networkidle');

    // Verify exactly one card per family
    const familyCards = page.locator('.families-table tbody.family-card');
    await expect(familyCards).toHaveCount(2);

    const card0 = familyCards.nth(0);
    const card1 = familyCards.nth(1);

    await expect(card0).toHaveClass(/family-card-even/);
    await expect(card1).toHaveClass(/family-card-odd/);

    // Card header is the family name
    await expect(card0.locator('td[data-column-id="family_name"]')).toContainText('Müller');
    await expect(card1.locator('td[data-column-id="family_name"]')).toContainText('Schneider');

    // Children of that family are within that card
    await expect(card0.locator('td[data-column-id="children"]')).toContainText('Tim Müller');
    await expect(card1.locator('td[data-column-id="children"]')).toContainText('Lena Schneider');

    // Verify alternating background colors (almost white and light gray in light layout)
    const bg0 = await card0.evaluate((el) => getComputedStyle(el).backgroundColor);
    const bg1 = await card1.evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(bg0).not.toBe(bg1);
  });
});

