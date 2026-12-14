import { test, expect } from '@playwright/test';

test.describe('Test Case 35: Dashboard Feedback Modal', () => {
  test('opens feedback modal, allows choosing type, entering description and optional contact name, and submits successfully', async ({ request, page }) => {
    // 1. Reset database state
    const resetRes = await request.post('/api/test/reset');
    expect(resetRes.ok()).toBeTruthy();

    // 2. Authenticate as developer user
    await page.addInitScript(() => {
      localStorage.setItem('token', 'developer@example.com');
    });

    // 3. Load application and navigate to dashboard
    await page.goto('/#dashboard');
    await page.waitForLoadState('networkidle');

    // 4. Verify embedded dashboard is visible
    const embeddedPage = page.locator('.kiosk-tablet-page.embedded');
    await expect(embeddedPage).toBeVisible();

    // 5. Verify the "Feedback" button in top bar
    const feedbackBtn = embeddedPage.locator('[data-testid="kiosk-feedback-btn"]');
    await expect(feedbackBtn).toBeVisible();
    await expect(feedbackBtn).toHaveAttribute('title', 'Feedback');

    // 6. Click the Feedback button in top bar to open modal dialog
    await feedbackBtn.click();
    await expect(feedbackBtn).toHaveClass(/active/);

    // 7. Verify feedback modal dialog opens with title and close button
    const feedbackModal = page.locator('[data-testid="feedback-modal"]');
    await expect(feedbackModal).toBeVisible();
    await expect(feedbackModal).toHaveAttribute('role', 'dialog');
    await expect(feedbackModal.locator('.feedback-modal-title')).toHaveText('Feedback geben');
    await expect(feedbackModal.locator('[data-testid="feedback-modal-close-btn"]')).toBeVisible();
    await expect(feedbackModal.locator('[data-testid="feedback-cancel-btn"]')).toBeVisible();

    // 8. Verify the 3 feedback types
    const improvementBtn = feedbackModal.locator('[data-testid="feedback-type-improvement"]');
    const errorBtn = feedbackModal.locator('[data-testid="feedback-type-error"]');
    const otherBtn = feedbackModal.locator('[data-testid="feedback-type-other"]');

    await expect(improvementBtn).toBeVisible();
    await expect(errorBtn).toBeVisible();
    await expect(otherBtn).toBeVisible();

    // By default, Verbesserungsvorschlag is active
    await expect(improvementBtn).toHaveClass(/active/);

    // Switch to Fehlermeldung
    await errorBtn.click();
    await expect(errorBtn).toHaveClass(/active/);
    await expect(improvementBtn).not.toHaveClass(/active/);

    // 9. Verify description field, pre-filled contact email for authenticated user, and submit button disabled state
    const descInput = feedbackModal.locator('[data-testid="feedback-description-input"]');
    const submitBtn = feedbackModal.locator('[data-testid="feedback-submit-btn"]');
    const contactInput = feedbackModal.locator('[data-testid="feedback-contact-input"]');

    await expect(descInput).toBeVisible();
    await expect(contactInput).toBeVisible();
    // Should be pre-filled with authenticated user's email
    await expect(contactInput).toHaveValue('developer@example.com');
    await expect(submitBtn).toBeDisabled();

    // 10. Enter description (keeps pre-filled email or can be updated)
    await descInput.fill('Kaffeemaschine meldet Entkalken');
    await expect(submitBtn).toBeEnabled();

    // 11. Submit feedback
    await submitBtn.click();

    // 12. Verify success confirmation is displayed and modal auto-closes
    const successView = page.locator('[data-testid="feedback-modal-success"]');
    await expect(successView).toBeVisible();
    await expect(successView).toContainText('Vielen Dank für Ihr Feedback!');
    await expect(feedbackModal).not.toBeVisible({ timeout: 5000 });
    await expect(feedbackBtn).not.toHaveClass(/active/);

    // 13. Verify feedback is stored via backend API
    const adminRes = await request.get('/api/admin/feedback', {
      headers: {
        Authorization: 'Bearer developer@example.com',
      },
    });
    expect(adminRes.ok()).toBeTruthy();
    const feedbacks = await adminRes.json();
    const created = feedbacks.find(
      (f: { description: string }) => f.description === 'Kaffeemaschine meldet Entkalken'
    );
    expect(created).toBeDefined();
    expect(created.feedback_type).toBe('Fehlermeldung');
    expect(created.contact_name).toBe('developer@example.com');
  });

  test('can close feedback modal via close button, cancel button, and Escape while keeping current tab active', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('token', 'developer@example.com');
    });

    await page.goto('/#dashboard');
    await page.waitForLoadState('networkidle');

    const feedbackBtn = page.locator('[data-testid="kiosk-feedback-btn"]');
    const todosBtn = page.locator('[data-testid="kiosk-todos-btn"]');
    const feedbackModal = page.locator('[data-testid="feedback-modal"]');

    // Switch to TODOs tab first
    await todosBtn.click();
    await expect(todosBtn).toHaveClass(/active/);

    // Open feedback modal and close via X close button
    await feedbackBtn.click();
    await expect(feedbackModal).toBeVisible();
    await expect(feedbackBtn).toHaveClass(/active/);

    await feedbackModal.locator('[data-testid="feedback-modal-close-btn"]').click();
    await expect(feedbackModal).not.toBeVisible();
    await expect(feedbackBtn).not.toHaveClass(/active/);
    await expect(todosBtn).toHaveClass(/active/);

    // Open again and close via Cancel button
    await feedbackBtn.click();
    await expect(feedbackModal).toBeVisible();
    await feedbackModal.locator('[data-testid="feedback-cancel-btn"]').click();
    await expect(feedbackModal).not.toBeVisible();
    await expect(todosBtn).toHaveClass(/active/);

    // Open again and close via Escape key
    await feedbackBtn.click();
    await expect(feedbackModal).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(feedbackModal).not.toBeVisible();
    await expect(todosBtn).toHaveClass(/active/);
  });

  test('does not pre-fill contact name when running in kiosk mode', async ({ page }) => {
    // Navigate with ?kiosk=true
    await page.goto('/?kiosk=true');
    await page.waitForLoadState('networkidle');

    const feedbackBtn = page.locator('[data-testid="kiosk-feedback-btn"]');
    await expect(feedbackBtn).toBeVisible();
    await feedbackBtn.click();

    const feedbackModal = page.locator('[data-testid="feedback-modal"]');
    await expect(feedbackModal).toBeVisible();

    // Verify contact input is empty in kiosk mode
    const contactInput = feedbackModal.locator('[data-testid="feedback-contact-input"]');
    await expect(contactInput).toBeVisible();
    await expect(contactInput).toHaveValue('');
  });

  test('button text remains black in light mode when selected', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('token', 'developer@example.com');
    });

    await page.goto('/#dashboard');
    await page.waitForLoadState('networkidle');

    const feedbackBtn = page.locator('[data-testid="kiosk-feedback-btn"]');
    await feedbackBtn.click();

    const feedbackModal = page.locator('[data-testid="feedback-modal"]');
    await expect(feedbackModal).toBeVisible();

    const improvementBtn = feedbackModal.locator('[data-testid="feedback-type-improvement"]');
    await expect(improvementBtn).toHaveClass(/active/);
    await expect(improvementBtn).toHaveCSS('color', 'rgb(0, 0, 0)');

    const errorBtn = feedbackModal.locator('[data-testid="feedback-type-error"]');
    await errorBtn.click();
    await expect(errorBtn).toHaveClass(/active/);
    await expect(errorBtn).toHaveCSS('color', 'rgb(0, 0, 0)');
  });

  test('can open feedback modal from top right overflow menu in main app', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('token', 'developer@example.com');
    });

    await page.goto('/');
    await page.waitForLoadState('networkidle');

    // Click header overflow menu (three dots / user icon)
    const overflowBtn = page.locator('[data-testid="header-overflow-btn"]');
    await expect(overflowBtn).toBeVisible();
    await overflowBtn.click();

    // Click "Feedback senden" in the overflow dropdown
    const feedbackMenuItem = page.locator('[data-testid="overflow-feedback-button"]');
    await expect(feedbackMenuItem).toBeVisible();
    await expect(feedbackMenuItem).toContainText('Feedback senden');
    await feedbackMenuItem.click();

    // Verify modal is open
    const modal = page.locator('[data-testid="feedback-modal"]');
    await expect(modal).toBeVisible();

    // Close modal
    const cancelBtn = modal.locator('[data-testid="feedback-cancel-btn"]');
    await cancelBtn.click();
    await expect(modal).not.toBeVisible();
  });

  test('admin sections: Admin/Benutzer has users and roles tabs, and Admin/Feedback und Aktivität has feedback, activity, and email outbox tabs', async ({ request, page }) => {
    const resetRes = await request.post('/api/test/reset');
    expect(resetRes.ok()).toBeTruthy();

    await page.addInitScript(() => {
      localStorage.setItem('token', 'developer@example.com');
    });

    // 1. Visit Admin/Feedback und Aktivität (#activity)
    await page.goto('/#activity');
    await page.waitForLoadState('networkidle');

    const feedbackActivityContainer = page.locator('[data-testid="feedback-and-activity-container"]');
    await expect(feedbackActivityContainer).toBeVisible();

    // Verify three sub-tabs: 1. Feedback, 2. Aktivität & Feature-Nutzung, 3. E-Mail-Ausgang
    const subtabFeedback = page.locator('[data-testid="subtab-feedback"]');
    const subtabActivity = page.locator('[data-testid="subtab-activity"]');
    const subtabEmails = page.locator('[data-testid="subtab-emails"]');
    await expect(subtabFeedback).toBeVisible();
    await expect(subtabActivity).toBeVisible();
    await expect(subtabEmails).toBeVisible();

    // Feedback tab is selected by default
    await expect(subtabFeedback).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('[data-testid="feedback-dashboard"]')).toBeVisible();

    // Switch to Aktivität subtab
    await subtabActivity.click();
    await expect(subtabActivity).toHaveAttribute('aria-selected', 'true');
    const activityDashboard = page.locator('[data-testid="activity-dashboard"]');
    await expect(activityDashboard).toBeVisible();

    // Verify filter input does not stick out of the container layout
    const filterInput = activityDashboard.locator('input[placeholder*="filtern"]');
    await expect(filterInput).toBeVisible();
    const filterBox = await filterInput.boundingBox();
    const containerBox = await feedbackActivityContainer.boundingBox();
    expect(filterBox).not.toBeNull();
    expect(containerBox).not.toBeNull();
    if (filterBox && containerBox) {
      expect(filterBox.x + filterBox.width).toBeLessThanOrEqual(containerBox.x + containerBox.width + 1);
    }

    // Switch to E-Mail-Ausgang subtab and test enqueue + delete
    await subtabEmails.click();
    await expect(subtabEmails).toHaveAttribute('aria-selected', 'true');
    const emailDashboard = page.locator('[data-testid="email-outbox-dashboard"]');
    await expect(emailDashboard).toBeVisible();
    await expect(emailDashboard.locator('[data-testid="email-empty-state"]')).toBeVisible();

    // Enqueue a test email via the UI form
    await emailDashboard.locator('[data-testid="email-send-test-toggle-btn"]').click();
    const testForm = emailDashboard.locator('[data-testid="email-test-form"]');
    await expect(testForm).toBeVisible();
    await testForm.locator('[data-testid="email-test-to-input"]').fill('test-recipient@tollhaus-stuttgart.de');
    await testForm.locator('[data-testid="email-test-subject-input"]').fill('E2E Testbetreff mit ÄÖÜß');
    await testForm.locator('[data-testid="email-test-body-input"]').fill('Hallo aus dem E2E-Test!');
    await testForm.locator('[data-testid="email-test-submit-btn"]').click();

    // Verify the enqueued email appears in the outbox table
    const outboxTable = emailDashboard.locator('[data-testid="email-outbox-table"]');
    await expect(outboxTable).toBeVisible();
    await expect(outboxTable).toContainText('test-recipient@tollhaus-stuttgart.de');
    await expect(outboxTable).toContainText('E2E Testbetreff mit ÄÖÜß');
    await expect(outboxTable).toContainText('Ausstehend');

    // Delete/dismiss the enqueued test email
    const deleteBtn = outboxTable.locator('[data-testid^="email-dismiss-btn-"]').first();
    await deleteBtn.click();
    await expect(emailDashboard.locator('[data-testid="email-empty-state"]')).toBeVisible();

    // 2. Visit Admin/Benutzer (#admin)
    await page.goto('/#admin');
    await page.waitForLoadState('networkidle');

    const adminContainer = page.locator('.admin-container');
    await expect(adminContainer).toBeVisible();

    // Verify users and roles tabs
    const usersBtn = adminContainer.locator('[data-testid="admin-subtab-users"]');
    const rolesBtn = adminContainer.locator('[data-testid="admin-subtab-roles"]');
    await expect(usersBtn).toBeVisible();
    await expect(rolesBtn).toBeVisible();
  });
});
