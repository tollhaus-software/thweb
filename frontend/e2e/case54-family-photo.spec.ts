import { test, expect, type Locator } from '@playwright/test';
import zlib from 'zlib';

/**
 * Generates a valid uncompressed-to-deflate RGB PNG buffer of given dimensions.
 */
function createTestPngBuffer(width = 160, height = 120, rgb: [number, number, number] = [60, 140, 220]): Buffer {
  const crcTable: number[] = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf: Buffer): number => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const makeChunk = (type: string, data: Buffer): Buffer => {
    const typeBuf = Buffer.from(type, 'ascii');
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(data.length, 0);
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
  };

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const rawRows = Buffer.alloc((1 + width * 3) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + width * 3);
    rawRows[rowStart] = 0; // filter none
    for (let x = 0; x < width; x++) {
      const px = rowStart + 1 + x * 3;
      rawRows[px] = (rgb[0] + Math.floor((x / width) * 60)) & 0xff;
      rawRows[px + 1] = (rgb[1] + Math.floor((y / height) * 60)) & 0xff;
      rawRows[px + 2] = rgb[2];
    }
  }
  const idat = zlib.deflateSync(rawRows);
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

async function expectImgLoaded(selector: Locator) {
  await expect(selector).toBeVisible();
  const img = selector.locator('img').first();
  await expect(img).toBeVisible();
  await expect
    .poll(async () => {
      return img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0);
    })
    .toBe(true);
}

async function expectCircularElement(locator: Locator) {
  await expect(locator).toBeVisible();
  await expect
    .poll(async () => {
      return locator.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        const style = window.getComputedStyle(el);
        return (
          rect.width > 20 &&
          Math.abs(rect.width - rect.height) <= 1.5 &&
          style.borderRadius === '50%'
        );
      });
    })
    .toBe(true);
}

async function expectLeftOf(leftEl: Locator, rightEl: Locator) {
  const leftBox = await leftEl.boundingBox();
  const rightBox = await rightEl.boundingBox();
  expect(leftBox).not.toBeNull();
  expect(rightBox).not.toBeNull();
  expect(leftBox!.x + leftBox!.width).toBeLessThanOrEqual(rightBox!.x + 2);
}

async function expectBlueBottomRightAddBadge(circleLocator: Locator) {
  const badge = circleLocator.getByTestId('family-photo-add-badge');
  await expect(badge).toBeVisible();
  await expect(badge.locator('svg')).toBeVisible();
  await expect
    .poll(async () => {
      return badge.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        const style = window.getComputedStyle(el);
        const match = style.backgroundColor.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
        const isBlue = match ? Number(match[3]) > Number(match[1]) && Number(match[3]) > Number(match[2]) : false;
        return (
          rect.width >= 14 &&
          Math.abs(rect.width - rect.height) <= 1.5 &&
          style.borderRadius === '50%' &&
          isBlue
        );
      });
    })
    .toBe(true);

  const circleBox = await circleLocator.boundingBox();
  const badgeBox = await badge.boundingBox();
  expect(circleBox).not.toBeNull();
  expect(badgeBox).not.toBeNull();
  const circleCenterX = circleBox!.x + circleBox!.width / 2;
  const circleCenterY = circleBox!.y + circleBox!.height / 2;
  const badgeCenterX = badgeBox!.x + badgeBox!.width / 2;
  const badgeCenterY = badgeBox!.y + badgeBox!.height / 2;
  expect(badgeCenterX).toBeGreaterThan(circleCenterX);
  expect(badgeCenterY).toBeGreaterThan(circleCenterY);
}

async function expectDashedEmptyCircle(circleLocator: Locator, { editable }: { editable: boolean }) {
  await expectCircularElement(circleLocator);
  await expect
    .poll(async () => {
      return circleLocator.evaluate((el) => window.getComputedStyle(el).borderTopStyle === 'dashed');
    })
    .toBe(true);
  if (editable) {
    await expect(circleLocator.locator(':scope > svg')).toBeVisible();
  } else {
    await expect(circleLocator.locator(':scope > svg')).toHaveCount(0);
  }
}

test.describe('Test Case 54: Circular Family Photos (Viewer, Edit Dialog & Editor) in Contacts & #families', () => {
  test('Contacts "by family" shows circular avatars on the left, Viewer with top-right edit badge -> surface edit dialog for own family, read-only Viewer for others (even for admins), and no photos in Group/Job views', async ({
    request,
    page,
  }) => {
    const adminHeaders = { Authorization: 'Bearer developer@example.com' };

    const resetRes = await request.post('/api/test/reset');
    expect(resetRes.ok()).toBeTruthy();

    // Seed own family (Bauer) with 2 parents, 2 children in Group 1 & Group 2, and 1 job
    const createFamRes = await request.post('/api/families', {
      headers: adminHeaders,
      data: {
        parents: [
          {
            first_name: 'Julia',
            last_name: 'Bauer',
            address: 'Schlossplatz 1, 70173 Stuttgart',
            emails: [
              { value: 'julia.bauer@example.com', identifier_email: true, address_list: true },
            ],
            phones: [{ value: '0172 1234567', type: 'mobile', address_list: true }],
          },
          {
            first_name: 'Thomas',
            last_name: 'Bauer',
            address: 'Schlossplatz 1, 70173 Stuttgart',
            emails: [
              { value: 'thomas.bauer@example.com', identifier_email: true, address_list: true },
            ],
            phones: [{ value: '0171 7654321', type: 'mobile', address_list: true }],
          },
        ],
      },
    });
    expect(createFamRes.ok()).toBeTruthy();
    const fam = await createFamRes.json();
    const juliaId: string = fam.parents[0].id;

    // Seed another family (Schwarz) with 1 parent and 1 child in Group 1
    const createOtherFamRes = await request.post('/api/families', {
      headers: adminHeaders,
      data: {
        parents: [
          {
            first_name: 'Gregor',
            last_name: 'Schwarz',
            emails: [
              { value: 'gregor.schwarz@example.com', identifier_email: true, address_list: true },
            ],
          },
        ],
      },
    });
    expect(createOtherFamRes.ok()).toBeTruthy();
    const otherFam = await createOtherFamRes.json();

    const todayStr = new Date().toISOString().split('T')[0];

    // Child 1 (Bauer) in Group 1
    const child1Id = crypto.randomUUID();
    expect(
      (
        await request.post(`/api/families/${fam.id}/children`, {
          headers: adminHeaders,
          data: {
            id: child1Id,
            family_id: fam.id,
            first_name: 'Leo',
            last_name: 'Bauer',
            birth_date: '2022-04-10',
          },
        })
      ).ok()
    ).toBeTruthy();
    expect(
      (
        await request.post(`/api/children/${child1Id}/group_changes`, {
          headers: adminHeaders,
          data: { child: child1Id, change_date: todayStr, target_group: 1 },
        })
      ).ok()
    ).toBeTruthy();

    // Child 2 (Bauer) in Group 2
    const child2Id = crypto.randomUUID();
    expect(
      (
        await request.post(`/api/families/${fam.id}/children`, {
          headers: adminHeaders,
          data: {
            id: child2Id,
            family_id: fam.id,
            first_name: 'Lina',
            last_name: 'Bauer',
            birth_date: '2020-08-20',
          },
        })
      ).ok()
    ).toBeTruthy();
    expect(
      (
        await request.post(`/api/children/${child2Id}/group_changes`, {
          headers: adminHeaders,
          data: { child: child2Id, change_date: todayStr, target_group: 2 },
        })
      ).ok()
    ).toBeTruthy();

    // Child (Schwarz) in Group 1
    const otherChildId = crypto.randomUUID();
    expect(
      (
        await request.post(`/api/families/${otherFam.id}/children`, {
          headers: adminHeaders,
          data: {
            id: otherChildId,
            family_id: otherFam.id,
            first_name: 'Superkind',
            last_name: 'Schwarz',
            birth_date: '2021-06-15',
          },
        })
      ).ok()
    ).toBeTruthy();
    expect(
      (
        await request.post(`/api/children/${otherChildId}/group_changes`, {
          headers: adminHeaders,
          data: { child: otherChildId, change_date: todayStr, target_group: 1 },
        })
      ).ok()
    ).toBeTruthy();

    // Job assigned to Julia so family appears in Job view
    const jobRes = await request.post('/api/jobs', {
      headers: adminHeaders,
      data: { name: 'Elternbeirat', description: 'Vertretung der Eltern' },
    });
    expect(jobRes.ok()).toBeTruthy();
    const job = await jobRes.json();
    expect(
      (
        await request.put(`/api/parents/${juliaId}/jobs`, {
          headers: adminHeaders,
          data: { job_ids: [job.id] },
        })
      ).ok()
    ).toBeTruthy();

    // Log in as parent Julia
    await page.addInitScript(() => {
      if (!localStorage.getItem('token_override_cleared')) {
        localStorage.setItem('token', 'julia.bauer@example.com');
      }
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/#contacts?view=family');
    await page.waitForLoadState('networkidle');
    await expect(page.locator('.overview-table')).toBeVisible();

    // Both families show dashed circular empty circles to the LEFT of their names (camera icon only on editable own circle)
    const ownEmptyCircle = page.getByTestId(`family-photo-empty-${fam.id}`);
    const otherEmptyCircle = page.getByTestId(`family-photo-empty-${otherFam.id}`);
    await expectDashedEmptyCircle(ownEmptyCircle, { editable: true });
    await expectDashedEmptyCircle(otherEmptyCircle, { editable: false });
    await expect(page.getByTestId(`family-photo-thumb-${fam.id}`)).toHaveCount(0);

    // Own empty circle is clickable button with blue bottom-right "+" badge; other family's empty circle is non-interactive span without badge
    expect(await ownEmptyCircle.evaluate((el) => el.tagName)).toBe('BUTTON');
    expect(await otherEmptyCircle.evaluate((el) => el.tagName)).toBe('SPAN');
    await expectBlueBottomRightAddBadge(ownEmptyCircle);
    await expect(otherEmptyCircle.getByTestId('family-photo-add-badge')).toHaveCount(0);

    const ownNameEl = page.locator(`#row-${fam.id} .family-name-text`);
    const otherNameEl = page.locator(`#row-${otherFam.id} .family-name-text`);
    await expectLeftOf(ownEmptyCircle, ownNameEl);
    await expectLeftOf(otherEmptyCircle, otherNameEl);

    const viewer = page.getByTestId('family-photo-lightbox');
    const editDialog = page.getByTestId('family-photo-edit-dialog');

    // Clicking own empty circle opens the surface Edit Dialog directly with "Hochladen" (no "Schließen" button)
    await ownEmptyCircle.click();
    await expect(editDialog).toBeVisible();
    await expect(page.getByTestId('family-photo-lightbox-empty')).toBeVisible();
    const editPreviewCircle = editDialog.locator('.family-photo-edit-preview-circle');
    await expectCircularElement(editPreviewCircle);
    await expectBlueBottomRightAddBadge(editPreviewCircle);
    const uploadBtn = page.getByTestId('family-photo-lightbox-upload-btn');
    await expect(uploadBtn).toBeVisible();
    await expect(uploadBtn).toContainText('Hochladen');
    await expect(page.getByTestId('family-photo-edit-cancel')).toHaveCount(0);
    await expect(page.getByTestId('family-photo-lightbox-camera-btn')).toHaveCount(0);
    await expect(page.getByTestId('family-photo-lightbox-delete-btn')).toHaveCount(0);

    // Selecting a file switches to Editor; Cancel returns back to Edit Dialog
    const pngBuffer = createTestPngBuffer(320, 240, [40, 120, 210]);
    await page.getByTestId('family-photo-lightbox-file-input').setInputFiles({
      name: 'family-cancel-test.png',
      mimeType: 'image/png',
      buffer: pngBuffer,
    });
    const cropModal = page.getByTestId('family-photo-crop-modal');
    await expect(cropModal).toBeVisible();
    await expect(editDialog).toHaveCount(0);
    await expectCircularElement(page.getByTestId('family-photo-crop-circle-mask'));

    await page.getByTestId('family-photo-crop-cancel').click();
    await expect(cropModal).toBeHidden();
    await expect(editDialog).toBeVisible();

    // Select file again, adjust zoom & rotate, and Save
    await page.getByTestId('family-photo-lightbox-file-input').setInputFiles({
      name: 'family-test.png',
      mimeType: 'image/png',
      buffer: pngBuffer,
    });
    await expect(cropModal).toBeVisible();

    const zoomSlider = page.getByTestId('family-photo-crop-zoom');
    await expect(zoomSlider).toHaveValue('1');
    await page.getByTestId('family-photo-crop-zoom-in').click();
    await page.getByTestId('family-photo-crop-zoom-in').click();
    await expect(zoomSlider).toHaveValue('1.5');
    await page.getByTestId('family-photo-crop-zoom-out').click();
    await expect(zoomSlider).toHaveValue('1.25');

    await page.getByTestId('family-photo-crop-rotate').click();
    const saveCropBtn = page.getByTestId('family-photo-crop-save');
    await expect(saveCropBtn).toContainText('Speichern');
    await saveCropBtn.click();

    // Cropper closes while Edit Dialog stays open showing the newly uploaded photo; close it to verify thumbnail
    await expect(cropModal).toBeHidden();
    await expect(editDialog).toBeVisible();
    await expect(page.getByTestId('family-photo-lightbox-image')).toBeVisible();
    await expect(page.locator('.family-photo-lightbox-img--placeholder')).toHaveCount(0);
    await page.getByTestId('family-photo-lightbox-close').click();
    await expect(editDialog).toBeHidden();

    const ownThumb = page.getByTestId(`family-photo-thumb-${fam.id}`);
    await expect(ownThumb).toHaveCount(1);
    await expectImgLoaded(ownThumb);
    await expectCircularElement(ownThumb);
    await expectLeftOf(ownThumb, ownNameEl);
    await expect(ownEmptyCircle).toHaveCount(0);
    await expectCircularElement(otherEmptyCircle);

    // Clicking own filled circle opens the circular Viewer with lower-right "<pencil> / <plus>" edit button
    await ownThumb.click();
    await expect(viewer).toBeVisible();
    const photoCircle = page.getByTestId('family-photo-lightbox-circle');
    await expectCircularElement(photoCircle);
    const viewerImg = page.getByTestId('family-photo-lightbox-image');
    await expect(viewerImg).toBeVisible();
    await expect
      .poll(async () => viewerImg.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0))
      .toBe(true);
    const viewerCircleBox = await photoCircle.boundingBox();
    expect(viewerCircleBox).not.toBeNull();
    const editBadge = page.getByTestId('family-photo-lightbox-edit-btn');
    await expect(editBadge).toBeVisible();
    await expect(editBadge).toContainText('/');
    await expect(editBadge.locator('svg')).toHaveCount(2);
    const editBadgeBox = await editBadge.boundingBox();
    expect(editBadgeBox).not.toBeNull();
    expect(editBadgeBox!.x + editBadgeBox!.width / 2).toBeGreaterThan(viewerCircleBox!.x + viewerCircleBox!.width / 2);
    expect(editBadgeBox!.y + editBadgeBox!.height / 2).toBeGreaterThan(viewerCircleBox!.y + viewerCircleBox!.height / 2);
    await expect(page.getByTestId('family-photo-lightbox-replace-btn')).toHaveCount(0);
    await expect(page.getByTestId('family-photo-lightbox-delete-btn')).toHaveCount(0);

    // Pressing the lower-right edit button turns Viewer into the surface Edit Dialog
    // while keeping the circular photo in the exact same position and size
    await editBadge.click();
    await expect(editDialog).toBeVisible();
    await expect(viewer).toHaveCount(0);
    await expectCircularElement(photoCircle);
    const editCircleBox = await photoCircle.boundingBox();
    expect(editCircleBox).not.toBeNull();
    expect(Math.abs(editCircleBox!.x - viewerCircleBox!.x)).toBeLessThanOrEqual(1.5);
    expect(Math.abs(editCircleBox!.y - viewerCircleBox!.y)).toBeLessThanOrEqual(1.5);
    expect(Math.abs(editCircleBox!.width - viewerCircleBox!.width)).toBeLessThanOrEqual(1.5);
    expect(Math.abs(editCircleBox!.height - viewerCircleBox!.height)).toBeLessThanOrEqual(1.5);
    await expect(page.getByTestId('family-photo-lightbox-replace-btn')).toContainText('Ersetzen');
    await expect(page.getByTestId('family-photo-lightbox-delete-btn')).toContainText('Bild löschen');
    const adjustCropBtn = page.getByTestId('family-photo-lightbox-adjust-crop-btn');
    await expect(adjustCropBtn).toBeVisible();
    await expect(adjustCropBtn).toContainText('Neu zuschneiden');

    // Clicking "Zuschneiden" re-opens the cropper with the cached original and restored zoom (1.25)
    await adjustCropBtn.click();
    await expect(cropModal).toBeVisible();
    await expect(zoomSlider).toHaveValue('1.25');
    await page.getByTestId('family-photo-crop-zoom-in').click();
    await expect(zoomSlider).toHaveValue('1.5');
    await saveCropBtn.click();
    await expect(cropModal).toBeHidden();
    await expect(editDialog).toBeVisible();
    await page.getByTestId('family-photo-lightbox-close').click();
    await expect(editDialog).toBeHidden();

    // Upload a photo for the other family via admin API
    const uploadOtherRes = await request.put(`/api/families/${otherFam.id}/photo`, {
      headers: adminHeaders,
      multipart: {
        file: {
          name: 'schwarz.png',
          mimeType: 'image/png',
          buffer: createTestPngBuffer(240, 240, [90, 180, 90]),
        },
      },
    });
    expect(uploadOtherRes.ok()).toBeTruthy();

    await page.reload();
    await page.waitForLoadState('networkidle');

    // IndexedDB draft persists across full page reload and restores updated zoom (1.5)
    await page.getByTestId(`family-photo-thumb-${fam.id}`).click();
    await expect(viewer).toBeVisible();
    await page.getByTestId('family-photo-lightbox-edit-btn').click();
    await expect(editDialog).toBeVisible();
    await expect(adjustCropBtn).toBeVisible();
    await adjustCropBtn.click();
    await expect(cropModal).toBeVisible();
    await expect(zoomSlider).toHaveValue('1.5');
    await page.getByTestId('family-photo-crop-cancel').click();
    await expect(cropModal).toBeHidden();
    await page.getByTestId('family-photo-lightbox-close').click();
    await expect(editDialog).toBeHidden();
    const otherThumb = page.getByTestId(`family-photo-thumb-${otherFam.id}`);
    await expectImgLoaded(otherThumb);
    await expectCircularElement(otherThumb);
    await expectLeftOf(otherThumb, page.locator(`#row-${otherFam.id} .family-name-text`));

    // Clicking another family's circle opens a READ-ONLY circular Viewer (no edit badge)
    await otherThumb.click();
    await expect(viewer).toBeVisible();
    await expectCircularElement(viewer.locator('.family-photo-lightbox-image-wrap'));
    await expect(page.getByTestId('family-photo-lightbox-edit-btn')).toHaveCount(0);
    await expect(editDialog).toHaveCount(0);
    await viewer.click();
    await expect(viewer).toBeHidden();

    // Desktop Group & Job views show NO family photos or empty circles
    await page.goto('/#contacts?view=group');
    await page.waitForLoadState('networkidle');
    await expect(page.locator('.overview-table')).toBeVisible();
    await expect(page.locator('[data-testid^="family-photo-thumb-"]')).toHaveCount(0);
    await expect(page.locator('[data-testid^="family-photo-empty-"]')).toHaveCount(0);

    await page.goto('/#contacts?view=job');
    await page.waitForLoadState('networkidle');
    await expect(page.locator('.overview-table')).toBeVisible();
    await expect(page.locator('[data-testid^="family-photo-thumb-"]')).toHaveCount(0);
    await expect(page.locator('[data-testid^="family-photo-empty-"]')).toHaveCount(0);

    // Mobile viewport: circular left-aligned avatars in Family view only; none in Group/Job
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/#contacts?view=family');
    await page.waitForLoadState('networkidle');
    const mobileOwnThumb = page.getByTestId(`family-photo-thumb-${fam.id}`);
    await expectImgLoaded(mobileOwnThumb);
    await expectCircularElement(mobileOwnThumb);
    await expectLeftOf(mobileOwnThumb, page.locator(`#row-${fam.id} .family-name-text`));
    await mobileOwnThumb.click();
    await expect(viewer).toBeVisible();
    await expect(page.getByTestId('family-photo-lightbox-edit-btn')).toBeVisible();
    await page.getByTestId('family-photo-lightbox-edit-btn').click();
    await expect(editDialog).toBeVisible();
    // On mobile, clicking "Ersetzen" reveals "Aufnehmen" and "Hochladen"
    const mobileReplaceBtn = page.getByTestId('family-photo-lightbox-replace-btn');
    await expect(mobileReplaceBtn).toContainText('Ersetzen');
    await expect(page.getByTestId('family-photo-lightbox-camera-btn')).toHaveCount(0);
    await mobileReplaceBtn.click();
    const mobileCameraBtn = page.getByTestId('family-photo-lightbox-camera-btn');
    await expect(mobileCameraBtn).toBeVisible();
    await expect(mobileCameraBtn).toContainText('Aufnehmen');
    await expect(page.getByTestId('family-photo-lightbox-upload-btn')).toContainText('Hochladen');
    const mobileCameraInput = page.getByTestId('family-photo-lightbox-camera-input');
    await expect(mobileCameraInput).toHaveAttribute('accept', 'image/*');
    await expect(mobileCameraInput).toHaveAttribute('capture', 'environment');
    await mobileCameraInput.setInputFiles({
      name: 'mobile-camera-capture.png',
      mimeType: 'image/png',
      buffer: pngBuffer,
    });
    await expect(cropModal).toBeVisible();
    await page.getByTestId('family-photo-crop-cancel').click();
    await expect(cropModal).toBeHidden();
    await expect(editDialog).toBeVisible();
    await expect(page.getByTestId('family-photo-lightbox-replace-btn')).toBeVisible();
    await expect(page.getByTestId('family-photo-lightbox-delete-btn')).toBeVisible();
    await page.getByTestId('family-photo-lightbox-close').click();
    await expect(editDialog).toBeHidden();

    await page.goto('/#contacts?view=group');
    await page.waitForLoadState('networkidle');
    await expect(page.locator('[data-testid^="family-photo-thumb-"]')).toHaveCount(0);
    await expect(page.locator('[data-testid^="family-photo-empty-"]')).toHaveCount(0);

    await page.goto('/#contacts?view=job');
    await page.waitForLoadState('networkidle');
    await expect(page.locator('[data-testid^="family-photo-thumb-"]')).toHaveCount(0);
    await expect(page.locator('[data-testid^="family-photo-empty-"]')).toHaveCount(0);

    // Delete own photo via Viewer -> Edit badge -> "Bild löschen" button (with confirmation)
    // First verify that an expired (> 24h) IndexedDB draft is ignored and pruned
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/#contacts?view=family');
    await page.waitForLoadState('networkidle');
    await page.evaluate(async (familyId) => {
      await new Promise<void>((resolve) => {
        const req = indexedDB.open('thweb_family_photo_drafts', 1);
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction('drafts', 'readwrite');
          const store = tx.objectStore('drafts');
          const getReq = store.get(familyId);
          getReq.onsuccess = () => {
            if (getReq.result) {
              getReq.result.expiresAt = Date.now() - 1000;
              store.put(getReq.result);
            }
          };
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
        };
        req.onerror = () => resolve();
      });
    }, fam.id);
    await page.getByTestId(`family-photo-thumb-${fam.id}`).click();
    await expect(viewer).toBeVisible();
    await page.getByTestId('family-photo-lightbox-edit-btn').click();
    await expect(editDialog).toBeVisible();
    await expect(page.getByTestId('family-photo-lightbox-adjust-crop-btn')).toHaveCount(0);

    page.once('dialog', (dialog) => dialog.accept());
    await page.getByTestId('family-photo-lightbox-delete-btn').click();

    await expect(editDialog).toBeHidden();
    await expect(page.getByTestId(`family-photo-thumb-${fam.id}`)).toHaveCount(0);
    const restoredContactsEmpty = page.getByTestId(`family-photo-empty-${fam.id}`);
    await expectCircularElement(restoredContactsEmpty);
    await expectBlueBottomRightAddBadge(restoredContactsEmpty);

    // Self-Service modal ("Familienprofil") uses the same unified photo flow as other surfaces:
    // no separate upload/replace/delete buttons; empty circle opens Edit Dialog, filled photo opens Viewer with pencil edit badge.
    await page.getByTestId(`selfservice-edit-${juliaId}`).click();
    const selfServiceModal = page.getByTestId('self-service-modal');
    await expect(selfServiceModal).toBeVisible();
    await expect(selfServiceModal.locator('h2')).toHaveText('Familienprofil');
    await expect(selfServiceModal.getByTestId('self-service-photo-upload-btn')).toHaveCount(0);
    await expect(selfServiceModal.getByTestId('self-service-photo-delete-btn')).toHaveCount(0);
    const selfServicePlaceholder = page.getByTestId('self-service-photo-placeholder');
    await expectCircularElement(selfServicePlaceholder);
    await expectBlueBottomRightAddBadge(selfServicePlaceholder);

    // Clicking empty placeholder opens unified Edit Dialog directly
    await selfServicePlaceholder.click();
    await expect(editDialog).toBeVisible();
    await page.getByTestId('family-photo-lightbox-file-input').setInputFiles({
      name: 'self-service-photo.png',
      mimeType: 'image/png',
      buffer: pngBuffer,
    });
    await expect(cropModal).toBeVisible();
    await page.getByTestId('family-photo-crop-save').click();
    await expect(cropModal).toBeHidden();
    await expect(editDialog).toBeVisible();
    await page.getByTestId('family-photo-lightbox-close').click();
    await expect(editDialog).toBeHidden();

    // Self-Service modal remains open and updates immediately to show circular photo preview (still no separate action buttons)
    await expect(selfServiceModal).toBeVisible();
    await expect(selfServiceModal.getByTestId('self-service-photo-upload-btn')).toHaveCount(0);
    await expect(selfServiceModal.getByTestId('self-service-photo-delete-btn')).toHaveCount(0);
    const selfServicePreview = page.getByTestId('self-service-photo-preview');
    await expect(selfServicePreview).toBeVisible();
    await expectImgLoaded(selfServicePreview);
    await expectCircularElement(selfServicePreview);

    // Clicking preview opens Viewer with lower-right "<pencil> / <plus>" edit badge -> Edit Dialog -> delete restores placeholder
    await selfServicePreview.click();
    await expect(viewer).toBeVisible();
    const selfServiceViewerEditBadge = page.getByTestId('family-photo-lightbox-edit-btn');
    await expect(selfServiceViewerEditBadge).toBeVisible();
    await expect(selfServiceViewerEditBadge).toContainText('/');
    await selfServiceViewerEditBadge.click();
    await expect(editDialog).toBeVisible();
    await expect(page.getByTestId('family-photo-lightbox-adjust-crop-btn')).toBeVisible();
    page.once('dialog', (dialog) => dialog.accept());
    await page.getByTestId('family-photo-lightbox-delete-btn').click();
    await expect(editDialog).toBeHidden();
    await expect(selfServiceModal).toBeVisible();
    await expect(selfServicePlaceholder).toBeVisible();
    // Deleting the photo also clears its IndexedDB draft
    const draftAfterDelete = await page.evaluate(async (familyId) => {
      return await new Promise<boolean>((resolve) => {
        const req = indexedDB.open('thweb_family_photo_drafts', 1);
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction('drafts', 'readonly');
          const getReq = tx.objectStore('drafts').get(familyId);
          getReq.onsuccess = () => {
            db.close();
            resolve(Boolean(getReq.result));
          };
          getReq.onerror = () => {
            db.close();
            resolve(false);
          };
        };
        req.onerror = () => resolve(false);
      });
    }, fam.id);
    expect(draftAfterDelete).toBe(false);
    await selfServiceModal.locator('.cancel-btn').click();

    // Special handling: an MGA admin (families.all.write) viewing Contacts STILL sees other families as READ-ONLY
    await page.evaluate(() => {
      localStorage.setItem('token_override_cleared', '1');
      localStorage.removeItem('token');
    });
    await page.reload();
    await page.waitForLoadState('networkidle');

    // Bauer has no photo now -> non-interactive dashed empty circle for admin in Contacts (no camera icon, no "+" badge)
    const adminContactsEmpty = page.getByTestId(`family-photo-empty-${fam.id}`);
    await expectDashedEmptyCircle(adminContactsEmpty, { editable: false });
    expect(await adminContactsEmpty.evaluate((el) => el.tagName)).toBe('SPAN');
    await expect(adminContactsEmpty.getByTestId('family-photo-add-badge')).toHaveCount(0);

    // Schwarz has a photo -> clicking opens READ-ONLY Viewer for admin in Contacts (no edit badge)
    const adminContactsOtherThumb = page.getByTestId(`family-photo-thumb-${otherFam.id}`);
    await expectImgLoaded(adminContactsOtherThumb);
    await adminContactsOtherThumb.click();
    await expect(viewer).toBeVisible();
    await expect(page.getByTestId('family-photo-lightbox-edit-btn')).toHaveCount(0);
    await viewer.click();
    await expect(viewer).toBeHidden();
  });

  test('#families uses Viewer with top-right edit badge -> surface edit dialog -> Editor, gated on families write permission', async ({
    request,
    page,
  }) => {
    const adminHeaders = { Authorization: 'Bearer developer@example.com' };

    const resetRes = await request.post('/api/test/reset');
    expect(resetRes.ok()).toBeTruthy();

    // Create two families
    const createFamRes = await request.post('/api/families', {
      headers: adminHeaders,
      data: {
        parents: [
          {
            first_name: 'Markus',
            last_name: 'Weber',
            emails: [{ value: 'markus.weber@example.com', identifier_email: true, address_list: true }],
          },
        ],
      },
    });
    expect(createFamRes.ok()).toBeTruthy();
    const fam = await createFamRes.json();

    const createFam2Res = await request.post('/api/families', {
      headers: adminHeaders,
      data: {
        parents: [
          {
            first_name: 'Sabine',
            last_name: 'Klein',
            emails: [{ value: 'sabine.klein@example.com', identifier_email: true, address_list: true }],
          },
        ],
      },
    });
    expect(createFam2Res.ok()).toBeTruthy();
    const fam2 = await createFam2Res.json();

    // Create a read-only viewer user (has families.all.read, no families.all.write)
    const createViewerRes = await request.post('/api/admin/users', {
      headers: adminHeaders,
      data: {
        email: 'viewer.photo@example.com',
        roles: ['viewer'],
      },
    });
    expect(createViewerRes.ok()).toBeTruthy();

    const viewer = page.getByTestId('family-photo-lightbox');
    const editDialog = page.getByTestId('family-photo-edit-dialog');

    // 1. Admin visits #families, clicks empty circle -> opens surface Edit Dialog -> uploads via Editor (can cancel) -> saves
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/#families');
    await page.waitForLoadState('networkidle');

    const emptyCircle = page.getByTestId(`family-photo-empty-${fam.id}`);
    await expectDashedEmptyCircle(emptyCircle, { editable: true });
    expect(await emptyCircle.evaluate((el) => el.tagName)).toBe('BUTTON');
    await expectBlueBottomRightAddBadge(emptyCircle);

    await emptyCircle.click();
    await expect(editDialog).toBeVisible();
    await expect(page.getByTestId('family-photo-lightbox-empty')).toBeVisible();
    await expect(page.getByTestId('family-photo-lightbox-upload-btn')).toContainText('Hochladen');
    await expect(page.getByTestId('family-photo-edit-cancel')).toHaveCount(0);
    await expect(page.getByTestId('family-photo-lightbox-delete-btn')).toHaveCount(0);

    // Choose a file -> switches to Editor -> Cancel returns to Edit Dialog
    const [fileChooser1] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.getByTestId('family-photo-lightbox-upload-btn').click(),
    ]);
    await fileChooser1.setFiles({
      name: 'weber-cancel.png',
      mimeType: 'image/png',
      buffer: createTestPngBuffer(280, 210, [180, 90, 60]),
    });
    const cropModal = page.getByTestId('family-photo-crop-modal');
    await expect(cropModal).toBeVisible();
    await expect(editDialog).toHaveCount(0);
    await expectCircularElement(page.getByTestId('family-photo-crop-circle-mask'));
    await page.getByTestId('family-photo-crop-cancel').click();
    await expect(cropModal).toBeHidden();
    await expect(editDialog).toBeVisible();

    // Upload and Save
    const [fileChooser2] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.getByTestId('family-photo-lightbox-upload-btn').click(),
    ]);
    await fileChooser2.setFiles({
      name: 'weber-family.png',
      mimeType: 'image/png',
      buffer: createTestPngBuffer(280, 210, [180, 90, 60]),
    });
    await expect(cropModal).toBeVisible();
    await page.getByTestId('family-photo-crop-save').click();
    await expect(cropModal).toBeHidden();
    await expect(editDialog).toBeVisible();
    await page.getByTestId('family-photo-lightbox-close').click();
    await expect(editDialog).toBeHidden();

    // Circular thumbnail appears in compact Foto column (no excess horizontal whitespace)
    // and shows slightly overlapping edit pencil + "+" badges when editable with 1 photo
    const thumb = page.getByTestId(`family-photo-thumb-${fam.id}`);
    await expectImgLoaded(thumb);
    await expectCircularElement(thumb);
    const mgaEditBadge = page.getByTestId(`family-photo-thumb-edit-badge-${fam.id}`);
    const mgaAddBadge = page.getByTestId(`family-photo-thumb-add-badge-${fam.id}`);
    await expect(mgaEditBadge).toBeVisible();
    await expect(mgaAddBadge).toBeVisible();
    const mgaEditBox = await mgaEditBadge.boundingBox();
    const mgaAddBox = await mgaAddBadge.boundingBox();
    expect(mgaEditBox).not.toBeNull();
    expect(mgaAddBox).not.toBeNull();
    expect(mgaAddBox!.x).toBeGreaterThan(mgaEditBox!.x);
    expect(mgaAddBox!.x).toBeLessThan(mgaEditBox!.x + mgaEditBox!.width);
    expect(Math.abs(mgaAddBox!.y - mgaEditBox!.y)).toBeLessThanOrEqual(2);
    const photoCellBox = await page.locator(`#row-${fam.id} td[data-column-id="photo"]`).boundingBox();
    expect(photoCellBox).not.toBeNull();
    expect(photoCellBox!.width).toBeLessThanOrEqual(72);

    // Clicking thumbnail opens circular Viewer with lower-right "<pencil> / <plus>" edit button;
    // pressing it keeps the circular photo in the same position and size
    await thumb.click();
    await expect(viewer).toBeVisible();
    const famPhotoCircle = page.getByTestId('family-photo-lightbox-circle');
    await expectCircularElement(famPhotoCircle);
    const famViewerBox = await famPhotoCircle.boundingBox();
    expect(famViewerBox).not.toBeNull();
    const editBadge = page.getByTestId('family-photo-lightbox-edit-btn');
    await expect(editBadge).toBeVisible();
    await expect(editBadge).toContainText('/');
    await editBadge.click();
    await expect(editDialog).toBeVisible();
    const famEditBox = await famPhotoCircle.boundingBox();
    expect(famEditBox).not.toBeNull();
    expect(Math.abs(famEditBox!.x - famViewerBox!.x)).toBeLessThanOrEqual(1.5);
    expect(Math.abs(famEditBox!.y - famViewerBox!.y)).toBeLessThanOrEqual(1.5);
    expect(Math.abs(famEditBox!.width - famViewerBox!.width)).toBeLessThanOrEqual(1.5);
    expect(Math.abs(famEditBox!.height - famViewerBox!.height)).toBeLessThanOrEqual(1.5);
    await expect(page.getByTestId('family-photo-lightbox-replace-btn')).toContainText('Ersetzen');
    await expect(page.getByTestId('family-photo-lightbox-delete-btn')).toContainText('Bild löschen');
    await page.getByTestId('family-photo-lightbox-close').click();
    await expect(editDialog).toBeHidden();

    // 2. Read-only viewer visits #families: sees circular photo & empty circle, opens READ-ONLY Viewer (no edit badge)
    await page.evaluate(() => {
      localStorage.setItem('token', 'viewer.photo@example.com');
    });
    await page.reload();
    await page.waitForLoadState('networkidle');

    const viewerThumb = page.getByTestId(`family-photo-thumb-${fam.id}`);
    await expectImgLoaded(viewerThumb);
    await expectCircularElement(viewerThumb);
    // Read-only user sees NO inline edit pencil or "+" badge on thumbnails
    await expect(page.getByTestId(`family-photo-thumb-edit-badge-${fam.id}`)).toHaveCount(0);
    await expect(page.getByTestId(`family-photo-thumb-add-badge-${fam.id}`)).toHaveCount(0);

    const viewerEmpty = page.getByTestId(`family-photo-empty-${fam2.id}`);
    await expectDashedEmptyCircle(viewerEmpty, { editable: false });
    expect(await viewerEmpty.evaluate((el) => el.tagName)).toBe('SPAN');
    await expect(viewerEmpty.getByTestId('family-photo-add-badge')).toHaveCount(0);

    await viewerThumb.click();
    await expect(viewer).toBeVisible();
    await expect(page.getByTestId('family-photo-lightbox-edit-btn')).toHaveCount(0);
    await viewer.click();
    await expect(viewer).toBeHidden();

    // 3. Switch back to admin and delete photo via Viewer -> Edit badge -> "Bild löschen"
    await page.evaluate(() => {
      localStorage.removeItem('token');
    });
    await page.reload();
    await page.waitForLoadState('networkidle');

    await page.getByTestId(`family-photo-thumb-${fam.id}`).click();
    await expect(viewer).toBeVisible();
    await page.getByTestId('family-photo-lightbox-edit-btn').click();
    await expect(editDialog).toBeVisible();

    page.once('dialog', (dialog) => dialog.accept());
    await page.getByTestId('family-photo-lightbox-delete-btn').click();

    await expect(editDialog).toBeHidden();
    await expect(page.getByTestId(`family-photo-thumb-${fam.id}`)).toHaveCount(0);
    const restoredEmpty = page.getByTestId(`family-photo-empty-${fam.id}`);
    await expectCircularElement(restoredEmpty);
    expect(await restoredEmpty.evaluate((el) => el.tagName)).toBe('BUTTON');
    await expectBlueBottomRightAddBadge(restoredEmpty);
  });

  test('supports up to two profile photos per family with side-by-side display, dual viewer, and individual edit/delete', async ({
    request,
    page,
  }) => {
    const adminHeaders = { Authorization: 'Bearer developer@example.com' };

    const resetRes = await request.post('/api/test/reset');
    expect(resetRes.ok()).toBeTruthy();

    const createFamRes = await request.post('/api/families', {
      headers: adminHeaders,
      data: {
        parents: [
          {
            first_name: 'Anna',
            last_name: 'Berger',
            emails: [{ value: 'anna.berger@example.com', identifier_email: true, address_list: true }],
          },
          {
            first_name: 'Lukas',
            last_name: 'Keller',
            emails: [{ value: 'lukas.keller@example.com', identifier_email: true, address_list: true }],
          },
        ],
      },
    });
    expect(createFamRes.ok()).toBeTruthy();
    const fam = await createFamRes.json();
    const annaId = fam.parents.find((p: any) => p.first_name === 'Anna').id;

    const childId = crypto.randomUUID();
    const todayStr = new Date().toISOString().split('T')[0];
    await request.post(`/api/families/${fam.id}/children`, {
      headers: adminHeaders,
      data: { id: childId, family_id: fam.id, first_name: 'Leo', last_name: 'Berger', birth_date: '2022-03-01' },
    });
    await request.post(`/api/children/${childId}/group_changes`, {
      headers: adminHeaders,
      data: { child_id: childId, change_date: todayStr, target_group: 1 },
    });

    await page.addInitScript(() => {
      localStorage.setItem('token', 'anna.berger@example.com');
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/#contacts?view=family');
    await page.waitForLoadState('networkidle');

    const viewer = page.getByTestId('family-photo-lightbox');
    const editDialog = page.getByTestId('family-photo-edit-dialog');
    const cropModal = page.getByTestId('family-photo-crop-modal');
    const zoomSlider = page.getByTestId('family-photo-crop-zoom');
    const saveCropBtn = page.getByTestId('family-photo-crop-save');

    // 1. Upload first photo
    await page.getByTestId(`family-photo-empty-${fam.id}`).click();
    await expect(editDialog).toBeVisible();
    await expect(page.getByTestId('family-photo-lightbox-add-second-btn')).toHaveCount(0);

    const png1 = createTestPngBuffer(320, 240, [40, 110, 220]);
    await page.getByTestId('family-photo-lightbox-file-input').setInputFiles({
      name: 'photo1.png',
      mimeType: 'image/png',
      buffer: png1,
    });
    await expect(cropModal).toBeVisible();
    await saveCropBtn.click();
    await expect(cropModal).toBeHidden();
    await expect(editDialog).toBeVisible();
    await page.getByTestId('family-photo-lightbox-close').click();
    await expect(editDialog).toBeHidden();

    // 2. With 1 photo in Contacts, own thumbnail shows slightly overlapping edit pencil + "+" badges;
    // clicking on the badges opens the Viewer (same as clicking the thumbnail)
    const thumb1 = page.getByTestId(`family-photo-thumb-${fam.id}`);
    await expectImgLoaded(thumb1);
    const inlineEditBadge1 = page.getByTestId(`family-photo-thumb-edit-badge-${fam.id}`);
    const inlineAddBadge = page.getByTestId(`family-photo-thumb-add-badge-${fam.id}`);
    await expect(inlineEditBadge1).toBeVisible();
    await expect(inlineAddBadge).toBeVisible();
    const inlineEditBox = await inlineEditBadge1.boundingBox();
    const inlineAddBox = await inlineAddBadge.boundingBox();
    expect(inlineEditBox).not.toBeNull();
    expect(inlineAddBox).not.toBeNull();
    expect(inlineAddBox!.x).toBeGreaterThan(inlineEditBox!.x);
    expect(inlineAddBox!.x).toBeLessThan(inlineEditBox!.x + inlineEditBox!.width);
    expect(Math.abs(inlineAddBox!.y - inlineEditBox!.y)).toBeLessThanOrEqual(2);

    // Clicking the overlapping badge area opens the Viewer (showing lower-right "<pencil> / <plus>")
    await page.mouse.click(inlineAddBox!.x + inlineAddBox!.width / 2, inlineAddBox!.y + inlineAddBox!.height / 2);
    await expect(viewer).toBeVisible();
    const singleViewerEditBtn = page.getByTestId('family-photo-lightbox-edit-btn');
    await expect(singleViewerEditBtn).toContainText('/');
    await singleViewerEditBtn.click();
    await expect(editDialog).toBeVisible();
    const addSecondBtn = page.getByTestId('family-photo-lightbox-add-second-btn');
    await expect(addSecondBtn).toBeVisible();
    await expect(addSecondBtn).toContainText('Zweites Bild hinzufügen');

    const png2 = createTestPngBuffer(320, 240, [50, 190, 90]);
    await page.getByTestId('family-photo-lightbox-file-input-2').setInputFiles({
      name: 'photo2.png',
      mimeType: 'image/png',
      buffer: png2,
    });
    await expect(cropModal).toBeVisible();
    await page.getByTestId('family-photo-crop-zoom-in').click();
    await page.getByTestId('family-photo-crop-zoom-in').click();
    await expect(zoomSlider).toHaveValue('1.5');
    await saveCropBtn.click();
    await expect(cropModal).toBeHidden();
    // Edit dialog stays open and now displays both slots side-by-side
    await expect(editDialog).toBeVisible();
    await expect(page.getByTestId('family-photo-edit-slot-1')).toBeVisible();
    await expect(page.getByTestId('family-photo-edit-slot-2')).toBeVisible();
    await page.getByTestId('family-photo-lightbox-close').click();
    await expect(editDialog).toBeHidden();

    // 3. Both circular thumbnails appear side-by-side with a small gap in Contacts,
    // each showing its edit pencil badge and NO "+" badge since 2 photos already exist
    const thumb2 = page.getByTestId(`family-photo-thumb-${fam.id}-2`);
    await expectImgLoaded(thumb1);
    await expectImgLoaded(thumb2);
    await expectCircularElement(thumb1);
    await expectCircularElement(thumb2);
    await expect(page.getByTestId(`family-photo-thumb-edit-badge-${fam.id}`)).toBeVisible();
    await expect(page.getByTestId(`family-photo-thumb-edit-badge-${fam.id}-2`)).toBeVisible();
    await expect(page.getByTestId(`family-photo-thumb-add-badge-${fam.id}`)).toHaveCount(0);
    const box1 = await thumb1.boundingBox();
    const box2 = await thumb2.boundingBox();
    expect(box1).not.toBeNull();
    expect(box2).not.toBeNull();
    expect(box2!.x).toBeGreaterThan(box1!.x + box1!.width);
    expect(box2!.x - (box1!.x + box1!.width)).toBeLessThan(16);

    // Also check Familienprofil shows both circular thumbnails side-by-side
    await page.getByTestId(`selfservice-edit-${annaId}`).click();
    const selfServiceModal = page.getByTestId('self-service-modal');
    await expect(selfServiceModal).toBeVisible();
    const ssPreview1 = page.getByTestId('self-service-photo-preview');
    const ssPreview2 = page.getByTestId('self-service-photo-preview-2');
    await expectImgLoaded(ssPreview1);
    await expectImgLoaded(ssPreview2);
    await expectCircularElement(ssPreview1);
    await expectCircularElement(ssPreview2);
    await selfServiceModal.locator('.cancel-btn').click();
    await expect(selfServiceModal).toBeHidden();

    // 4. Clicking thumbnail opens Viewer showing BOTH circles together + lower-right circular pencil-only edit badge
    await thumb2.click();
    await expect(viewer).toBeVisible();
    const viewerCircle1 = page.getByTestId('family-photo-lightbox-circle-1');
    const viewerCircle2 = page.getByTestId('family-photo-lightbox-circle-2');
    await expectCircularElement(viewerCircle1);
    await expectCircularElement(viewerCircle2);
    await expect(page.getByTestId('family-photo-lightbox-image-1')).toBeVisible();
    await expect(page.getByTestId('family-photo-lightbox-image-2')).toBeVisible();
    const dualViewerEditBtn = page.getByTestId('family-photo-lightbox-edit-btn');
    await expectCircularElement(dualViewerEditBtn);
    await expect(dualViewerEditBtn).not.toContainText('/');

    // 5. Enter Edit mode -> both slots have individual Neu zuschneiden, Ersetzen, and Bild löschen controls (no Schließen button)
    await dualViewerEditBtn.click();
    await expect(editDialog).toBeVisible();
    await expect(page.getByTestId('family-photo-edit-slot-1')).toBeVisible();
    await expect(page.getByTestId('family-photo-edit-slot-2')).toBeVisible();
    await expect(page.getByTestId('family-photo-lightbox-add-second-btn')).toHaveCount(0);
    await expect(page.getByTestId('family-photo-edit-cancel')).toHaveCount(0);
    await expect(page.getByTestId('family-photo-lightbox-replace-btn-2')).toContainText('Ersetzen');

    // Individual "Neu zuschneiden" on slot 2 restores zoom 1.5
    const adjustSlot2Btn = page.getByTestId('family-photo-lightbox-adjust-crop-btn-2');
    await expect(adjustSlot2Btn).toBeVisible();
    await expect(adjustSlot2Btn).toContainText('Neu zuschneiden');
    await adjustSlot2Btn.click();
    await expect(cropModal).toBeVisible();
    await expect(zoomSlider).toHaveValue('1.5');
    await page.getByTestId('family-photo-crop-cancel').click();
    await expect(cropModal).toBeHidden();
    await expect(editDialog).toBeVisible();

    // Replace slot 2 individually
    const png2Updated = createTestPngBuffer(320, 240, [210, 120, 40]);
    await page.getByTestId('family-photo-lightbox-file-input-2').setInputFiles({
      name: 'photo2-updated.png',
      mimeType: 'image/png',
      buffer: png2Updated,
    });
    await expect(cropModal).toBeVisible();
    await page.getByTestId('family-photo-crop-zoom-in').click();
    await expect(zoomSlider).toHaveValue('1.25');
    await saveCropBtn.click();
    await expect(cropModal).toBeHidden();
    // Edit dialog stays open after replacing slot 2 so user can immediately keep editing
    await expect(editDialog).toBeVisible();
    await expect(page.getByTestId('family-photo-edit-slot-1')).toBeVisible();
    await expect(page.getByTestId('family-photo-edit-slot-2')).toBeVisible();

    // 6. Delete slot 1 individually -> slot 2 is promoted to slot 1 (edit dialog stays open with crisp 1 photo + promoted 1.25 draft)
    page.once('dialog', (dialog) => dialog.accept());
    await page.getByTestId('family-photo-lightbox-delete-btn-1').click();

    await expect(editDialog).toBeVisible();
    await expect(page.getByTestId('family-photo-lightbox-add-second-btn')).toBeVisible();
    await expect(page.getByTestId('family-photo-edit-slot-2')).toHaveCount(0);
    // Regression check: remaining photo is crisp (full-res image loaded, blurred placeholder removed)
    const remainingFullImg = page.getByTestId('family-photo-lightbox-image');
    await expect(remainingFullImg).toBeVisible();
    await expect(remainingFullImg).toHaveCSS('opacity', '1');
    await expect(page.locator('.family-photo-lightbox-img--placeholder')).toHaveCount(0);

    // Promoted photo still has its 24h draft with zoom 1.25
    await page.getByTestId('family-photo-lightbox-adjust-crop-btn').click();
    await expect(cropModal).toBeVisible();
    await expect(zoomSlider).toHaveValue('1.25');
    await page.getByTestId('family-photo-crop-cancel').click();
    await expect(cropModal).toBeHidden();

    // Delete remaining photo -> closes dialog and restores empty circle
    page.once('dialog', (dialog) => dialog.accept());
    await page.getByTestId('family-photo-lightbox-delete-btn').click();
    await expect(editDialog).toBeHidden();
    await expect(page.getByTestId(`family-photo-thumb-${fam.id}`)).toHaveCount(0);
    await expect(page.getByTestId(`family-photo-thumb-${fam.id}-2`)).toHaveCount(0);
    await expect(page.getByTestId(`family-photo-empty-${fam.id}`)).toBeVisible();
  });
});
