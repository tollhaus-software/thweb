import { test, expect } from '@playwright/test';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';

async function extractPdfPageTexts(pdfBuffer: Buffer): Promise<string[]> {
  const data = new Uint8Array(pdfBuffer);
  const loadingTask = pdfjsLib.getDocument({ data, useSystemFonts: true });
  const doc = await loadingTask.promise;
  const pageTexts: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    const text = content.items
      .map((item) => ('str' in item ? item.str : ''))
      .join(' ');
    pageTexts.push(text);
  }
  await loadingTask.destroy();
  return pageTexts;
}

test.describe('Test Case 47: Print Contact Data Per Group (Gruppenübersicht)', () => {
  test.beforeEach(async ({ request, page }) => {
    // 1. Reset database state
    const resetRes = await request.post('/api/test/reset');
    expect(resetRes.ok()).toBeTruthy();

    // 2. Authenticate as admin user
    await page.addInitScript(() => {
      localStorage.setItem('token', 'developer@example.com');
    });

    // 3. Load application directly at contacts overview
    await page.goto('/#contacts');
    await expect(page.locator('.sidebar-nav-item', { hasText: 'Kontakte' })).toBeVisible();
  });

  test('verifies print toolbar button, menu, options dialog, PDF preview pages and filtering', async ({ request, page }) => {
    // 1. Seed test families with parents and children in different groups and various phone types
    // Family 1: Child in Kleine Gruppe (Group 1) with 2 parents:
    //   Parent 1 (Marge) has Mobile and Festnetz
    //   Parent 2 (Homer) has Mobile and Job
    const fam1Res = await request.post('/api/families', {
      headers: { Authorization: 'Bearer developer@example.com' },
      data: {
        parents: [
          {
            first_name: 'Marge',
            last_name: 'Simpson',
            emails: [{ value: 'marge@example.com', address_list: true }],
            phones: [
              { value: '0171 111111', type: 'mobile', address_list: true },
              { value: '089 222222', type: 'landline', address_list: true },
              { value: '089 777777', type: 'landline', address_list: false },
            ],
          },
          {
            first_name: 'Homer',
            last_name: 'Simpson',
            emails: [{ value: 'homer@example.com', address_list: true }],
            phones: [
              { value: '0171 333333', type: 'mobile', address_list: true },
              { value: '089 444444', type: 'work', address_list: true },
              { value: '089 999999', type: 'work', address_list: false },
            ],
          },
        ],
      },
    });
    expect(fam1Res.ok()).toBeTruthy();
    const fam1 = await fam1Res.json();

    const maggieId = crypto.randomUUID();
    await request.post(`/api/families/${fam1.id}/children`, {
      headers: { Authorization: 'Bearer developer@example.com' },
      data: { id: maggieId, family_id: fam1.id, first_name: 'Maggie', last_name: 'Simpson', birth_date: '2022-01-01' },
    });
    await request.post(`/api/children/${maggieId}/group_changes`, {
      headers: { Authorization: 'Bearer developer@example.com' },
      data: { child_id: maggieId, change_date: '2024-01-01', target_group: 1 },
    });

    // Family 2: Child in Grosse Gruppe (Group 2)
    const fam2Res = await request.post('/api/families', {
      headers: { Authorization: 'Bearer developer@example.com' },
      data: {
        parents: [
          {
            first_name: 'Lois',
            last_name: 'Griffin',
            emails: [{ value: 'lois@example.com', address_list: true }],
            phones: [{ value: '0172 555555', type: 'mobile', address_list: true }],
          },
          {
            first_name: 'Peter',
            last_name: 'Griffin',
            emails: [{ value: 'peter@example.com', address_list: true }],
            phones: [{ value: '0172 666666', type: 'mobile', address_list: true }],
          },
        ],
      },
    });
    expect(fam2Res.ok()).toBeTruthy();
    const fam2 = await fam2Res.json();

    const stewieId = crypto.randomUUID();
    await request.post(`/api/families/${fam2.id}/children`, {
      headers: { Authorization: 'Bearer developer@example.com' },
      data: { id: stewieId, family_id: fam2.id, first_name: 'Stewie', last_name: 'Griffin', birth_date: '2021-01-01' },
    });
    await request.post(`/api/children/${stewieId}/group_changes`, {
      headers: { Authorization: 'Bearer developer@example.com' },
      data: { child_id: stewieId, change_date: '2024-01-01', target_group: 2 },
    });

    // Reload page to see new data in overview
    await page.reload();

    // 2. Verify Print icon button is present in the toolbar of the "Families" tab (icon only, no text)
    const printBtn = page.locator('[data-testid="print-toolbar-button"]');
    await expect(printBtn).toBeVisible();
    await expect(printBtn).toHaveAttribute('aria-label', 'Drucken');
    await expect(printBtn).toHaveText('');

    // Verify dark mode contrast on print button (background should use dark surface #292a2d -> rgb(41, 42, 45), not white)
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(printBtn).toHaveCSS('background-color', 'rgb(41, 42, 45)');
    await expect(printBtn).toHaveCSS('color', 'rgb(232, 234, 237)');
    await page.emulateMedia({ colorScheme: 'light' });

    // 3. When pressing the print button, a menu pops up with option "Gruppenübersicht"
    await printBtn.click();
    const groupOverviewMenuItem = page.locator('[data-testid="print-menu-item-group-overview"]');
    await expect(groupOverviewMenuItem).toBeVisible();
    await expect(groupOverviewMenuItem).toContainText('Gruppenübersicht');

    // 4. Click "Gruppenübersicht" -> Options Dialog opens
    await groupOverviewMenuItem.click();

    // Verify dialog header
    const dialogTitle = page.locator('#group-print-dialog-title');
    await expect(dialogTitle).toBeVisible();
    await expect(dialogTitle).toContainText('Gruppenübersicht');

    // Verify group checkboxes: Kleine Gruppe, Grosse Gruppe, Hort
    const group1Cb = page.locator('[data-testid="group-checkbox-1"]');
    const group2Cb = page.locator('[data-testid="group-checkbox-2"]');
    const group3Cb = page.locator('[data-testid="group-checkbox-3"]');
    await expect(group1Cb).toBeVisible();
    await expect(group2Cb).toBeVisible();
    await expect(group3Cb).toBeVisible();
    await expect(group1Cb).toBeChecked();
    await expect(group2Cb).toBeChecked();
    await expect(group3Cb).toBeChecked();

    // Verify phone type checkboxes: Mobile, Festnetz, Job
    const phoneMobileCb = page.locator('[data-testid="phone-type-checkbox-mobile"]');
    const phoneLandlineCb = page.locator('[data-testid="phone-type-checkbox-landline"]');
    const phoneWorkCb = page.locator('[data-testid="phone-type-checkbox-work"]');
    await expect(phoneMobileCb).toBeVisible();
    await expect(phoneLandlineCb).toBeVisible();
    await expect(phoneWorkCb).toBeVisible();
    // Default selection must be 'mobile' phone number only
    await expect(phoneMobileCb).toBeChecked();
    await expect(phoneLandlineCb).not.toBeChecked();
    await expect(phoneWorkCb).not.toBeChecked();

    // Select Festnetz and Job so all phone types are active
    await phoneLandlineCb.click();
    await phoneWorkCb.click();
    await expect(phoneLandlineCb).toBeChecked();
    await expect(phoneWorkCb).toBeChecked();

    // 5. Click "Continue/Weiter" -> Fetches server-side PDF & renders PDF preview
    const continueBtn = page.locator('[data-testid="print-options-continue"]');
    await expect(continueBtn).toBeVisible();

    const pdfResponsePromise = page.waitForResponse(
      (res) => res.url().includes('/api/contacts/group-overview.pdf') && res.status() === 200
    );
    await continueBtn.click();
    const pdfRes = await pdfResponsePromise;
    expect(pdfRes.headers()['content-type']).toContain('application/pdf');

    // Verify the generated PDF bytes & extracted text content for all 3 pages
    const pdfBuffer = await pdfRes.body();
    expect(pdfBuffer.subarray(0, 5).toString('utf8')).toBe('%PDF-');
    const pageTexts = await extractPdfPageTexts(pdfBuffer);
    expect(pageTexts).toHaveLength(3);

    // Page 1: Kleine Gruppe -> Maggie Simpson, Homer sorted before Marge, address_list=false excluded
    expect(pageTexts[0]).toContain('Kleine Gruppe');
    expect(pageTexts[0]).toContain('Maggie');
    expect(pageTexts[0]).toContain('Simpson');
    expect(pageTexts[0]).toContain('Homer Simpson');
    expect(pageTexts[0]).toContain('0171 333333');
    expect(pageTexts[0]).toContain('089 444444');
    expect(pageTexts[0]).toContain('Marge Simpson');
    expect(pageTexts[0]).toContain('0171 111111');
    expect(pageTexts[0]).toContain('089 222222');
    expect(pageTexts[0]).not.toContain('089 777777');
    expect(pageTexts[0]).not.toContain('089 999999');
    expect(pageTexts[0].indexOf('Homer Simpson')).toBeLessThan(pageTexts[0].indexOf('Marge Simpson'));

    // Page 2: Grosse Gruppe -> Stewie Griffin
    expect(pageTexts[1]).toContain('Grosse Gruppe');
    expect(pageTexts[1]).toContain('Stewie');
    expect(pageTexts[1]).toContain('Griffin');
    expect(pageTexts[1]).toContain('0172 555555');
    expect(pageTexts[1]).toContain('0172 666666');

    // Page 3: Hort -> empty message
    expect(pageTexts[2]).toContain('Hort');
    expect(pageTexts[2]).toContain('Keine Kinder in dieser Gruppe');

    // 6. Verify preview toolbar and 3 rendered PDF canvas pages
    const previewPrintBtn = page.locator('[data-testid="print-preview-print-button"]');
    const previewDownloadBtn = page.locator('[data-testid="print-preview-download-button"]');
    const previewBackBtn = page.locator('[data-testid="print-preview-back-button"]');
    const previewCloseBtn = page.locator('[data-testid="print-preview-close-button"]');
    await expect(previewPrintBtn).toBeVisible();
    await expect(previewPrintBtn).toBeEnabled();
    await expect(previewDownloadBtn).toBeVisible();
    await expect(previewDownloadBtn).toBeEnabled();
    await expect(previewBackBtn).toBeVisible();
    await expect(previewCloseBtn).toBeVisible();

    const renderedPages = page.locator('[data-testid^="group-overview-pdf-page-"]');
    await expect(renderedPages).toHaveCount(3);
    await expect(renderedPages.nth(0)).toBeVisible();

    // Verify rendered PDF page has A4 landscape aspect ratio (297 / 210 ≈ 1.414)
    const desktopPageBox = await renderedPages.nth(0).boundingBox();
    expect(desktopPageBox).not.toBeNull();
    const desktopAspect = desktopPageBox!.width / desktopPageBox!.height;
    expect(desktopAspect).toBeGreaterThan(1.35);
    expect(desktopAspect).toBeLessThan(1.48);

    // 7. Test Back navigation: Click "Zurück" -> Returns to options dialog
    await previewBackBtn.click();
    await expect(dialogTitle).toBeVisible();

    // 8. Test filtering: Only Kleine Gruppe + Mobile selected
    await group2Cb.click();
    await group3Cb.click();
    await expect(group2Cb).not.toBeChecked();
    await expect(group3Cb).not.toBeChecked();

    await phoneLandlineCb.click();
    await phoneWorkCb.click();
    await expect(phoneLandlineCb).not.toBeChecked();
    await expect(phoneWorkCb).not.toBeChecked();

    const filteredPdfPromise = page.waitForResponse(
      (res) => res.url().includes('/api/contacts/group-overview.pdf') && res.status() === 200
    );
    await continueBtn.click();
    const filteredRes = await filteredPdfPromise;

    const filteredTexts = await extractPdfPageTexts(await filteredRes.body());
    expect(filteredTexts).toHaveLength(1);
    expect(filteredTexts[0]).toContain('Kleine Gruppe');
    expect(filteredTexts[0]).toContain('0171 333333');
    expect(filteredTexts[0]).toContain('0171 111111');
    expect(filteredTexts[0]).not.toContain('089 444444');
    expect(filteredTexts[0]).not.toContain('089 222222');

    // Now only 1 PDF canvas page should be rendered
    await expect(page.locator('[data-testid^="group-overview-pdf-page-"]')).toHaveCount(1);

    // Verify clicking Print on desktop mounts the print host and triggers top-level window.print()
    // (never triggering a file download or popup window)
    let downloadTriggered = false;
    let popupTriggered = false;
    page.on('download', () => {
      downloadTriggered = true;
    });
    page.on('popup', () => {
      popupTriggered = true;
    });

    await page.evaluate(() => {
      (window as unknown as { __windowPrintCalls: number; __printHostPagesDuringPrint: number }).__windowPrintCalls = 0;
      (window as unknown as { __windowPrintCalls: number; __printHostPagesDuringPrint: number }).__printHostPagesDuringPrint = 0;
      window.print = () => {
        (window as unknown as { __windowPrintCalls: number }).__windowPrintCalls += 1;
        const host = document.querySelector('[data-testid="pdf-print-host"]');
        (window as unknown as { __printHostPagesDuringPrint: number }).__printHostPagesDuringPrint = host
          ? host.querySelectorAll('.pdf-print-page img').length
          : 0;
      };
    });

    await previewPrintBtn.click();
    await expect.poll(async () =>
      page.evaluate(() => (window as unknown as { __windowPrintCalls: number }).__windowPrintCalls)
    ).toBe(1);
    const pagesInPrintHost = await page.evaluate(
      () => (window as unknown as { __printHostPagesDuringPrint: number }).__printHostPagesDuringPrint
    );
    expect(pagesInPrintHost).toBe(1);
    expect(downloadTriggered).toBe(false);
    expect(popupTriggered).toBe(false);

    // Under @media print while print host is active, #root is hidden and print host is visible
    await page.emulateMedia({ media: 'print' });
    await expect(page.locator('#root')).toBeHidden();
    await expect(page.locator('[data-testid="pdf-print-host"]')).toBeVisible();
    await page.emulateMedia({ media: 'screen' });

    // Dispatching afterprint cleans up the temporary print host and style tag
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    await expect(page.locator('[data-testid="pdf-print-host"]')).toHaveCount(0);
    await expect(page.locator('style[data-pdf-print-style="true"]')).toHaveCount(0);

    // After cleanup, #root remains visible under @media print
    await page.emulateMedia({ media: 'print' });
    await expect(page.locator('#root')).toBeVisible();
    await page.emulateMedia({ media: 'screen' });

    // 9. Close preview
    await previewCloseBtn.click();
    await expect(page.locator('.print-preview-modal-overlay')).toHaveCount(0);
  });

  test('only shows print button and serves PDF to users with contacts.print.group_overview permission', async ({ page }) => {
    // 1. Simulate parent_default role (no contacts.print.group_overview) -> print button hidden & PDF endpoint returns 403
    const simParentRes = await page.request.post('/api/simulation', {
      headers: { Authorization: 'Bearer developer@example.com' },
      data: {
        mode: 'custom',
        roles: ['parent_default'],
        permissions: [],
      },
    });
    expect(simParentRes.ok()).toBeTruthy();

    await page.reload();
    await expect(page.locator('[data-testid="print-toolbar-button"]')).toHaveCount(0);

    const forbiddenPdfRes = await page.request.get('/api/contacts/group-overview.pdf?groups=1&phone_types=mobile', {
      headers: { Authorization: 'Bearer developer@example.com' },
    });
    expect(forbiddenPdfRes.status()).toBe(403);

    // 2. Simulate caregiver_default role (has contacts.print.group_overview) -> print button visible & PDF endpoint returns 200
    const simCaregiverRes = await page.request.post('/api/simulation', {
      headers: { Authorization: 'Bearer developer@example.com' },
      data: {
        mode: 'custom',
        roles: ['caregiver_default'],
        permissions: [],
      },
    });
    expect(simCaregiverRes.ok()).toBeTruthy();

    await page.reload();
    const printBtn = page.locator('[data-testid="print-toolbar-button"]');
    await expect(printBtn).toBeVisible();
    await expect(printBtn).toHaveText('');

    const allowedPdfRes = await page.request.get('/api/contacts/group-overview.pdf?groups=1&phone_types=mobile', {
      headers: { Authorization: 'Bearer developer@example.com' },
    });
    expect(allowedPdfRes.status()).toBe(200);
    expect(allowedPdfRes.headers()['content-type']).toContain('application/pdf');
  });

  test('renders print menu anchored to the print button on mobile instead of a bottom sheet', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await page.reload();

    const printBtn = page.locator('[data-testid="print-toolbar-button"]');
    await expect(printBtn).toBeVisible();
    const btnBox = await printBtn.boundingBox();
    expect(btnBox).not.toBeNull();
    // Print button itself must fit horizontally within the mobile viewport without scrolling
    expect(btnBox!.x + btnBox!.width).toBeLessThanOrEqual(375);

    await printBtn.click();

    const groupOverviewMenuItem = page.locator('[data-testid="print-menu-item-group-overview"]');
    await expect(groupOverviewMenuItem).toBeVisible();

    // Must not render as a mobile bottom sheet
    await expect(page.locator('.cell-popover-bottom-sheet')).toHaveCount(0);

    // Popover should be positioned directly below the print button with its right edge aligned to the button's right edge
    const popoverEl = page.locator('.glass-popup').filter({ has: groupOverviewMenuItem });
    const popoverBox = await popoverEl.boundingBox();
    expect(popoverBox).not.toBeNull();
    expect(popoverBox!.y).toBeGreaterThanOrEqual(btnBox!.y + btnBox!.height);
    expect(popoverBox!.y).toBeLessThan(btnBox!.y + btnBox!.height + 20);
    // Right edge of popover connects to right edge of the print button (within 2px rounding)
    expect(Math.abs((popoverBox!.x + popoverBox!.width) - (btnBox!.x + btnBox!.width))).toBeLessThanOrEqual(2);
    // Entire popover fits horizontally on screen
    expect(popoverBox!.x).toBeGreaterThanOrEqual(0);
    expect(popoverBox!.x + popoverBox!.width).toBeLessThanOrEqual(375);
  });

  test('renders scaled A4 landscape PDF preview on mobile and shares PDF via Web Share API on iOS PWA', async ({ request, page }) => {
    // Seed a family in Kleine Gruppe
    const famRes = await request.post('/api/families', {
      headers: { Authorization: 'Bearer developer@example.com' },
      data: {
        parents: [
          {
            first_name: 'Anna-Lena',
            last_name: 'Mustermann',
            emails: [{ value: 'anna@example.com', address_list: true }],
            phones: [{ value: '0171 12345678', type: 'mobile', address_list: true }],
          },
          {
            first_name: 'Christoph',
            last_name: 'Mustermann',
            emails: [{ value: 'christoph@example.com', address_list: true }],
            phones: [{ value: '0172 98765432', type: 'mobile', address_list: true }],
          },
        ],
      },
    });
    expect(famRes.ok()).toBeTruthy();
    const fam = await famRes.json();

    const childId = crypto.randomUUID();
    await request.post(`/api/families/${fam.id}/children`, {
      headers: { Authorization: 'Bearer developer@example.com' },
      data: { id: childId, family_id: fam.id, first_name: 'Maximilian', last_name: 'Mustermann', birth_date: '2022-05-01' },
    });
    await request.post(`/api/children/${childId}/group_changes`, {
      headers: { Authorization: 'Bearer developer@example.com' },
      data: { child_id: childId, change_date: '2024-01-01', target_group: 1 },
    });

    // Simulate iOS standalone PWA with Web Share API file support
    await page.addInitScript(() => {
      Object.defineProperty(window.navigator, 'userAgent', {
        get: () =>
          'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
        configurable: true,
      });
      Object.defineProperty(window.navigator, 'standalone', {
        get: () => true,
        configurable: true,
      });
      const sharedCalls: Array<{ fileName: string; fileType: string; fileSize: number; title?: string }> = [];
      (window as unknown as { __sharedPdfCalls: typeof sharedCalls }).__sharedPdfCalls = sharedCalls;
      Object.defineProperty(window.navigator, 'canShare', {
        value: (data?: ShareData) => Boolean(data?.files && data.files.length > 0),
        configurable: true,
      });
      Object.defineProperty(window.navigator, 'share', {
        value: async (data?: ShareData) => {
          const f = data?.files?.[0];
          sharedCalls.push({
            fileName: f ? f.name : '',
            fileType: f ? f.type : '',
            fileSize: f ? f.size : 0,
            title: data?.title,
          });
        },
        configurable: true,
      });
    });

    await page.setViewportSize({ width: 375, height: 667 });
    await page.reload();

    await page.locator('[data-testid="print-toolbar-button"]').click();
    await page.locator('[data-testid="print-menu-item-group-overview"]').click();
    await page.locator('[data-testid="print-options-continue"]').click();

    // Verify all preview toolbar buttons fit horizontally within 375px mobile viewport
    for (const testId of [
      'print-preview-back-button',
      'print-preview-download-button',
      'print-preview-print-button',
      'print-preview-close-button',
    ]) {
      const btn = page.locator(`[data-testid="${testId}"]`);
      await expect(btn).toBeVisible();
      const box = await btn.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(375);
    }

    // Verify rendered PDF page fits cleanly inside 375px with true A4 landscape aspect ratio
    const page1Canvas = page.locator('[data-testid="group-overview-pdf-page-1"]');
    await expect(page1Canvas).toBeVisible();
    const pageBox = await page1Canvas.boundingBox();
    expect(pageBox).not.toBeNull();
    expect(pageBox!.x).toBeGreaterThanOrEqual(0);
    expect(pageBox!.x + pageBox!.width).toBeLessThanOrEqual(375);
    const aspectRatio = pageBox!.width / pageBox!.height;
    expect(aspectRatio).toBeGreaterThan(1.35);
    expect(aspectRatio).toBeLessThan(1.48);

    // Zero horizontal overflow on preview canvas
    const overflow = await page.locator('.print-preview-canvas').evaluate((el) => ({
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
    }));
    expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth + 1);

    // Tap Print on iOS PWA -> must invoke Web Share API with the generated PDF File
    const printBtn = page.locator('[data-testid="print-preview-print-button"]');
    await expect(printBtn).toBeEnabled();
    await printBtn.click();

    const sharedCalls = await page.evaluate(
      () => (window as unknown as { __sharedPdfCalls: Array<{ fileName: string; fileType: string; fileSize: number }> }).__sharedPdfCalls
    );
    expect(sharedCalls).toHaveLength(1);
    expect(sharedCalls[0].fileType).toBe('application/pdf');
    expect(sharedCalls[0].fileName).toMatch(/^Gruppenuebersicht_.*\.pdf$/);
    expect(sharedCalls[0].fileSize).toBeGreaterThan(1000);
  });

  test('uses direct window.print() on Android instead of Share Sheet or download', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window.navigator, 'userAgent', {
        get: () =>
          'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
        configurable: true,
      });
      (window as unknown as { __androidPrintCalls: number; __androidShareCalls: number }).__androidPrintCalls = 0;
      (window as unknown as { __androidPrintCalls: number; __androidShareCalls: number }).__androidShareCalls = 0;
      Object.defineProperty(window.navigator, 'canShare', {
        value: () => true,
        configurable: true,
      });
      Object.defineProperty(window.navigator, 'share', {
        value: async () => {
          (window as unknown as { __androidShareCalls: number }).__androidShareCalls += 1;
        },
        configurable: true,
      });
      window.print = () => {
        (window as unknown as { __androidPrintCalls: number }).__androidPrintCalls += 1;
      };
    });

    await page.setViewportSize({ width: 412, height: 915 });
    await page.reload();

    await page.locator('[data-testid="print-toolbar-button"]').click();
    await page.locator('[data-testid="print-menu-item-group-overview"]').click();
    await page.locator('[data-testid="print-options-continue"]').click();
    await expect(page.locator('[data-testid="group-overview-pdf-page-1"]')).toBeVisible();

    await page.locator('[data-testid="print-preview-print-button"]').click();
    await expect.poll(async () =>
      page.evaluate(() => (window as unknown as { __androidPrintCalls: number }).__androidPrintCalls)
    ).toBe(1);
    const shareCalls = await page.evaluate(
      () => (window as unknown as { __androidShareCalls: number }).__androidShareCalls
    );
    expect(shareCalls).toBe(0);
  });
});
