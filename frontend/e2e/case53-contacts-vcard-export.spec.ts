import { test, expect, type Download } from '@playwright/test';
import { readFile } from 'node:fs/promises';

async function readDownloadText(download: Download): Promise<string> {
  const filePath = await download.path();
  expect(filePath).toBeTruthy();
  return readFile(filePath!, 'utf-8');
}

function unfoldVCardLines(content: string): string {
  return content.replace(/\r\n[ \t]/g, '');
}

test.describe('Test Case 53: Export Contacts as vCard (.vcf)', () => {
  test.beforeEach(async ({ request, page }) => {
    const resetRes = await request.post('/api/test/reset');
    expect(resetRes.ok()).toBeTruthy();

    await page.addInitScript(() => {
      localStorage.setItem('token', 'developer@example.com');
    });
  });

  test('exports single contact and multi-selected contacts (parents & caregivers) as valid vCard 3.0 on desktop and mobile', async ({
    request,
    page,
  }) => {
    // 1. Seed a family with 2 parents and 2 children in DIFFERENT groups (so parents appear twice in group view)
    const fam1Res = await request.post('/api/families', {
      headers: { Authorization: 'Bearer developer@example.com' },
      data: {
        parents: [
          {
            first_name: 'Johannes',
            first_name_for_address_list: 'Hansi',
            last_name: 'Müller',
            address: 'Königstraße 10, 70173 Stuttgart',
            emails: [
              { value: 'hansi.mueller@example.com', identifier_email: true, address_list: true },
              { value: 'hidden.hansi@example.com', identifier_email: false, address_list: false },
            ],
            phones: [
              { value: '+49 171 1112233', type: 'mobile', address_list: true },
              { value: '0711 223344', type: 'landline', address_list: true },
              { value: '0711 998877', type: 'work', address_list: true },
              { value: '0171 0000000', type: 'mobile', address_list: false },
            ],
          },
          {
            first_name: 'Laura',
            last_name: 'Müller',
            address: 'Königstraße 10\n70173 Stuttgart',
            emails: [{ value: 'laura.mueller@example.com', identifier_email: true, address_list: true }],
            phones: [{ value: '0172 4445566', type: 'mobile', address_list: true }],
          },
        ],
      },
    });
    expect(fam1Res.ok()).toBeTruthy();
    const fam1 = await fam1Res.json();
    const hansiParent = fam1.parents.find((p: any) => p.last_name === 'Müller' && p.first_name === 'Johannes');
    const lauraParent = fam1.parents.find((p: any) => p.first_name === 'Laura');
    expect(hansiParent).toBeTruthy();
    expect(lauraParent).toBeTruthy();

    const todayStr = new Date().toISOString().split('T')[0];

    const miaId = crypto.randomUUID();
    await request.post(`/api/families/${fam1.id}/children`, {
      headers: { Authorization: 'Bearer developer@example.com' },
      data: { id: miaId, family_id: fam1.id, first_name: 'Mia', last_name: 'Müller', birth_date: '2022-03-01' },
    });
    await request.post(`/api/children/${miaId}/group_changes`, {
      headers: { Authorization: 'Bearer developer@example.com' },
      data: { child_id: miaId, change_date: todayStr, target_group: 1 },
    });

    const leoId = crypto.randomUUID();
    await request.post(`/api/families/${fam1.id}/children`, {
      headers: { Authorization: 'Bearer developer@example.com' },
      data: { id: leoId, family_id: fam1.id, first_name: 'Leo', last_name: 'Müller', birth_date: '2020-03-01' },
    });
    await request.post(`/api/children/${leoId}/group_changes`, {
      headers: { Authorization: 'Bearer developer@example.com' },
      data: { child_id: leoId, change_date: todayStr, target_group: 2 },
    });

    // 2. Seed a caregiver employee
    const empRes = await request.post('/api/employees', {
      headers: { Authorization: 'Bearer developer@example.com' },
      data: {
        first_name: 'Anna',
        last_name: 'Erzieher',
        employee_type: 'caregiver',
        address: 'Hauptstraße 5, 70174 Stuttgart',
        emails: [
          { value: 'anna.erzieher@tollhaus.de', identifier_email: false, address_list: true },
          { value: 'anna.private@example.com', identifier_email: false, address_list: false },
        ],
        phones: [{ value: '0176 7778899', type: 'mobile', address_list: true }],
      },
    });
    expect(empRes.ok()).toBeTruthy();
    const caregiver = await empRes.json();

    // 3. Open #contacts on desktop viewport
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/#contacts');
    await expect(page.locator('tr.overview-parent-row', { hasText: 'Hansi Müller' }).first()).toBeVisible();

    // Child rows must NOT have single-contact export button
    const miaRow = page.locator('tr.overview-child-row', { hasText: 'Mia' });
    await expect(miaRow).toBeVisible();
    await expect(miaRow.locator('.overview-vcard-export-btn')).toHaveCount(0);

    // 4. Single-contact 1-tap vCard export
    const hansiExportBtn = page.getByTestId(`contact-vcard-export-${hansiParent.id}`).first();
    await expect(hansiExportBtn).toBeVisible();

    const singleDownloadPromise = page.waitForEvent('download');
    await hansiExportBtn.click();
    const singleDownload = await singleDownloadPromise;
    expect(singleDownload.suggestedFilename()).toBe('Hansi_Müller.vcf');

    const singleVcfRaw = await readDownloadText(singleDownload);
    expect(singleVcfRaw).toContain('\r\n');
    const singleVcf = unfoldVCardLines(singleVcfRaw);
    expect(singleVcf).toContain('BEGIN:VCARD\r\n');
    expect(singleVcf).toContain('VERSION:3.0\r\n');
    expect(singleVcf).toContain(`UID:thweb-contact-${hansiParent.id}\r\n`);
    expect(singleVcf).toContain('N:Müller;Hansi;;;\r\n');
    expect(singleVcf).toContain('FN:Hansi Müller\r\n');
    expect(singleVcf).toContain('ORG:Tollhaus\r\n');
    expect(singleVcf).toContain('CATEGORIES:Tollhaus\r\n');
    expect(singleVcf).toContain('TEL;TYPE=CELL:+49 171 1112233\r\n');
    expect(singleVcf).toContain('TEL;TYPE=HOME,VOICE:0711 223344\r\n');
    expect(singleVcf).toContain('TEL;TYPE=WORK,VOICE:0711 998877\r\n');
    expect(singleVcf).toContain('EMAIL;TYPE=INTERNET:hansi.mueller@example.com\r\n');
    expect(singleVcf).toContain('ADR;TYPE=HOME:;;Königstraße 10;Stuttgart;;70173;\r\n');
    expect(singleVcf).toContain('END:VCARD\r\n');
    // Privacy: non-address-list phone/email must NOT appear
    expect(singleVcf).not.toContain('0171 0000000');
    expect(singleVcf).not.toContain('hidden.hansi@example.com');

    // 5. Enter multi-select mode
    const selectModeBtn = page.getByTestId('contacts-select-mode-btn');
    await expect(selectModeBtn).toBeVisible();
    await selectModeBtn.click();
    await expect(selectModeBtn).toHaveAttribute('aria-pressed', 'true');

    const selectionBar = page.getByTestId('contacts-selection-bar');
    await expect(selectionBar).toBeVisible();
    const exportSelectedBtn = page.getByTestId('contacts-export-selected-btn');
    await expect(exportSelectedBtn).toBeDisabled();

    // Single export buttons are hidden in selection mode
    await expect(page.locator('.overview-vcard-export-btn')).toHaveCount(0);

    // Switch to "Gruppen" view: Hansi appears in BOTH Group 1 and Group 2; checking the first checkbox should sync both and count as 1
    await page.locator('.overview-grouping-btn', { hasText: 'Gruppen' }).click();
    const hansiCheckboxes = page.getByTestId(`contact-select-checkbox-${hansiParent.id}`);
    await expect(hansiCheckboxes).toHaveCount(2);
    await hansiCheckboxes.first().check();
    await expect(hansiCheckboxes.nth(0)).toBeChecked();
    await expect(hansiCheckboxes.nth(1)).toBeChecked();
    await expect(page.getByTestId('contacts-selection-count')).toContainText('1 ausgewählt');

    // Switch to Caregivers tab — selection persists, and clicking the caregiver row selects Anna
    await page.locator('.overview-grouping-btn', { hasText: 'ErzieherInnen' }).click();
    const annaRow = page.locator('tr.overview-parent-row', { hasText: 'Anna Erzieher' });
    await expect(annaRow).toBeVisible();
    await annaRow.click();
    await expect(page.getByTestId(`contact-select-checkbox-${caregiver.id}`)).toBeChecked();
    await expect(page.getByTestId('contacts-selection-count')).toContainText('2 ausgewählt');
    await expect(exportSelectedBtn).toBeEnabled();

    // Export multi-contact bundle (1 parent + 1 caregiver)
    const multiDownloadPromise = page.waitForEvent('download');
    await exportSelectedBtn.click();
    const multiDownload = await multiDownloadPromise;
    expect(multiDownload.suggestedFilename()).toBe('Tollhaus_Kontakte.vcf');

    const multiVcf = unfoldVCardLines(await readDownloadText(multiDownload));
    const vcardCount = (multiVcf.match(/BEGIN:VCARD/g) || []).length;
    expect(vcardCount).toBe(2);
    expect(multiVcf).toContain('FN:Anna Erzieher\r\n');
    expect(multiVcf).toContain('FN:Hansi Müller\r\n');
    expect(multiVcf).toContain('TEL;TYPE=CELL:0176 7778899\r\n');
    expect(multiVcf).toContain('EMAIL;TYPE=INTERNET:anna.erzieher@tollhaus.de\r\n');
    expect(multiVcf).not.toContain('anna.private@example.com');
    // Anna comes alphabetically before Hansi
    expect(multiVcf.indexOf('FN:Anna Erzieher')).toBeLessThan(multiVcf.indexOf('FN:Hansi Müller'));

    // Test "Alle sichtbaren" toggle on Familien view
    await page.locator('.overview-grouping-btn', { hasText: 'Familien' }).click();
    await page.getByTestId('contacts-select-all-visible-btn').click();
    // Now Hansi + Laura + Anna = 3 selected
    await expect(page.getByTestId('contacts-selection-count')).toContainText('3 ausgewählt');
    // Deselect visible (Hansi + Laura), leaving Anna (1 selected)
    await page.getByTestId('contacts-select-all-visible-btn').click();
    await expect(page.getByTestId('contacts-selection-count')).toContainText('1 ausgewählt');

    // Exit selection mode
    await page.getByTestId('contacts-select-cancel-btn').click();
    await expect(selectionBar).toHaveCount(0);
    await expect(page.getByTestId(`contact-vcard-export-${hansiParent.id}`)).toBeVisible();

    // 6. Verify mobile card layout & export on narrow mobile viewport (390px)
    await page.setViewportSize({ width: 390, height: 844 });
    const tableContainer = page.locator('.overview-table-wrapper .table-container');
    await expect(tableContainer).toBeVisible();
    const isHorizontallyScrollable = await tableContainer.evaluate((el) => el.scrollWidth > el.clientWidth);
    expect(isHorizontallyScrollable).toBeFalsy();

    // Single-contact 1-tap export works on mobile card
    const mobileLauraExportBtn = page.getByTestId(`contact-vcard-export-${lauraParent.id}`);
    await expect(mobileLauraExportBtn).toBeVisible();
    const mobileSinglePromise = page.waitForEvent('download');
    await mobileLauraExportBtn.click();
    const mobileSingleDownload = await mobileSinglePromise;
    expect(mobileSingleDownload.suggestedFilename()).toBe('Laura_Müller.vcf');
    const mobileSingleVcf = unfoldVCardLines(await readDownloadText(mobileSingleDownload));
    expect(mobileSingleVcf).toContain('FN:Laura Müller\r\n');
    expect(mobileSingleVcf).toContain('ADR;TYPE=HOME:;;Königstraße 10;Stuttgart;;70173;\r\n');

    // Multi-select mode on mobile: tap select icon button, tap both cards, export
    await page.getByTestId('contacts-select-mode-btn').click();
    await expect(page.getByTestId('contacts-selection-bar')).toBeVisible();
    await page.locator('tr.overview-parent-row', { hasText: 'Hansi Müller' }).click();
    await page.locator('tr.overview-parent-row', { hasText: 'Laura Müller' }).click();
    await expect(page.getByTestId('contacts-selection-count')).toContainText('2 ausgewählt');

    const mobileMultiPromise = page.waitForEvent('download');
    await page.getByTestId('contacts-export-selected-btn').click();
    const mobileMultiDownload = await mobileMultiPromise;
    expect(mobileMultiDownload.suggestedFilename()).toBe('Tollhaus_Kontakte.vcf');
    const mobileMultiVcf = unfoldVCardLines(await readDownloadText(mobileMultiDownload));
    expect((mobileMultiVcf.match(/BEGIN:VCARD/g) || []).length).toBe(2);
    expect(mobileMultiVcf).toContain('FN:Hansi Müller\r\n');
    expect(mobileMultiVcf).toContain('FN:Laura Müller\r\n');
  });

  test('only shows single-contact and multi-select vCard export buttons when user has contacts.vcfsave permission', async ({
    request,
    page,
  }) => {
    // 1. Seed a family with a parent and an active child
    const famRes = await request.post('/api/families', {
      headers: { Authorization: 'Bearer developer@example.com' },
      data: {
        parents: [
          {
            first_name: 'Clara',
            last_name: 'Sommer',
            emails: [{ value: 'clara.sommer@example.com', identifier_email: true, address_list: true }],
            phones: [{ value: '0171 5556677', type: 'mobile', address_list: true }],
          },
        ],
      },
    });
    expect(famRes.ok()).toBeTruthy();
    const fam = await famRes.json();
    const claraId = fam.parents[0].id;

    const childId = crypto.randomUUID();
    const todayStr = new Date().toISOString().split('T')[0];
    await request.post(`/api/families/${fam.id}/children`, {
      headers: { Authorization: 'Bearer developer@example.com' },
      data: { id: childId, family_id: fam.id, first_name: 'Lina', last_name: 'Sommer', birth_date: '2022-05-01' },
    });
    await request.post(`/api/children/${childId}/group_changes`, {
      headers: { Authorization: 'Bearer developer@example.com' },
      data: { child_id: childId, change_date: todayStr, target_group: 1 },
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/#contacts');
    await expect(page.locator('tr.overview-parent-row', { hasText: 'Clara Sommer' })).toBeVisible();

    // 2. Simulate parent_default role (has contacts.all.read, does NOT have contacts.vcfsave)
    const simWithoutPermRes = await page.request.post('/api/simulation', {
      headers: { Authorization: 'Bearer developer@example.com' },
      data: {
        mode: 'custom',
        roles: ['parent_default'],
        permissions: [],
      },
    });
    expect(simWithoutPermRes.ok()).toBeTruthy();

    await page.reload();
    await expect(page.locator('tr.overview-parent-row', { hasText: 'Clara Sommer' })).toBeVisible();
    await expect(page.getByTestId('contacts-select-mode-btn')).toHaveCount(0);
    await expect(page.getByTestId(`contact-vcard-export-${claraId}`)).toHaveCount(0);
    await expect(page.locator('.overview-vcard-export-btn')).toHaveCount(0);
    await expect(page.getByTestId('contacts-selection-bar')).toHaveCount(0);

    // 3. Simulate custom permissions granting contacts.all.read + contacts.vcfsave
    const simWithPermRes = await page.request.post('/api/simulation', {
      headers: { Authorization: 'Bearer developer@example.com' },
      data: {
        mode: 'custom',
        roles: [],
        permissions: ['contacts.all.read', 'contacts.vcfsave'],
      },
    });
    expect(simWithPermRes.ok()).toBeTruthy();

    await page.reload();
    await expect(page.locator('tr.overview-parent-row', { hasText: 'Clara Sommer' })).toBeVisible();
    await expect(page.getByTestId('contacts-select-mode-btn')).toBeVisible();
    await expect(page.getByTestId(`contact-vcard-export-${claraId}`)).toBeVisible();

    // Verify export works for the simulated user with contacts.vcfsave
    const downloadPromise = page.waitForEvent('download');
    await page.getByTestId(`contact-vcard-export-${claraId}`).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe('Clara_Sommer.vcf');
  });
});
