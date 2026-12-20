import { test, expect } from '@playwright/test';

test.describe('Test Case 44: Network & Auth Reachability Diagnostics', () => {
  test('internal error (e.g. empty response / abort on endpoint while origin and auth succeed) shows internal error dialog and opens feedback modal', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('token', 'developer@example.com');
    });

    // Abort a specific API call to simulate net::ERR_EMPTY_RESPONSE / connection reset
    await page.route('**/api/hygiene/instruction-document**', (route) => {
      route.abort('connectionreset');
    });

    await page.goto('/#contacts');
    await page.waitForLoadState('networkidle');

    // Trigger fetch to the failing endpoint from within the app
    await page.evaluate(() => {
      fetch('/api/hygiene/instruction-document').catch(() => {});
    });

    // Verify: "Sitzung abgelaufen" is NOT shown
    await expect(page.locator('text=Sitzung abgelaufen')).toHaveCount(0);

    // Verify: "Interner Serverfehler" is shown
    const internalErrorHeading = page.locator('h2:has-text("Interner Serverfehler")');
    await expect(internalErrorHeading).toBeVisible();

    // Verify endpoint info is shown
    await expect(page.locator('.modal-container').getByText('Endpoint: /api/hygiene/instruction-document')).toBeVisible();

    // Click "Feedback melden"
    const feedbackBtn = page.locator('button.submit-btn:has-text("Feedback melden")');
    await expect(feedbackBtn).toBeVisible();
    await feedbackBtn.click();

    // Verify feedback modal opened with "Fehlermeldung" selected and prefilled description
    const feedbackModal = page.locator('[data-testid="feedback-modal"]');
    await expect(feedbackModal).toBeVisible();
    const errorPill = feedbackModal.locator('[data-testid="feedback-type-error"]');
    await expect(errorPill).toHaveClass(/active/);

    const descInput = feedbackModal.locator('[data-testid="feedback-description-input"]');
    await expect(descInput).toHaveValue(/instruction-document/);
  });

  test('no network (unauth probe fails) shows connection error dialog instead of session expired', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('token', 'developer@example.com');
    });

    await page.goto('/#contacts');
    await page.waitForLoadState('networkidle');

    // Simulate complete network loss: unauth probe fails as well as API call
    await page.route('**/favicon.svg**', (route) => {
      route.abort('failed');
    });
    await page.route('**/api/contacts**', (route) => {
      route.abort('failed');
    });

    // Trigger API call
    await page.evaluate(() => {
      fetch('/api/contacts').catch(() => {});
    });

    // Verify: "Sitzung abgelaufen" is NOT shown
    await expect(page.locator('text=Sitzung abgelaufen')).toHaveCount(0);

    // Verify: "Keine Verbindung" is shown
    const connErrorHeading = page.locator('h2:has-text("Keine Verbindung")');
    await expect(connErrorHeading).toBeVisible();
    await expect(page.locator('button:has-text("Erneut versuchen")')).toBeVisible();

    // Click "Schließen" to dismiss
    await page.locator('button.cancel-btn:has-text("Schließen")').click();
    await expect(connErrorHeading).toHaveCount(0);
  });

  test('true session expiration (unauth probe succeeds, auth probe fails) shows session expired dialog', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('token', 'developer@example.com');
    });

    await page.goto('/#contacts');
    await page.waitForLoadState('networkidle');

    // Simulate expired session: unauth probe (/favicon.svg) succeeds, but /api/me probe fails with 401
    await page.route('**/api/me**', (route) => {
      route.fulfill({ status: 401, contentType: 'application/json', body: '{"error":"Unauthorized"}' });
    });
    await page.route('**/api/contacts**', (route) => {
      route.abort('failed');
    });

    // Trigger API call
    await page.evaluate(() => {
      fetch('/api/contacts').catch(() => {});
    });

    // Verify: "Sitzung abgelaufen" IS shown
    const sessionExpiredHeading = page.locator('h2:has-text("Sitzung abgelaufen")');
    await expect(sessionExpiredHeading).toBeVisible();
    await expect(page.locator('button:has-text("Als Entwickler erneut anmelden")')).toBeVisible();
  });

  test('cold-start 401 in OAuth mode automatically redirects to /oauth2/start preserving hash without showing Access Restricted', async ({ page }) => {
    await page.addInitScript(() => {
      window.ENV = {
        GOOGLE_CLIENT_ID: 'test-prod-client-id.apps.googleusercontent.com',
        GOOGLE_PROTECTED_DATA_CLIENT_ID: 'test-kms-client-id.apps.googleusercontent.com',
      };
    });

    let redirectedUrl = '';
    await page.route('**/api/me', (route) => {
      route.fulfill({ status: 401, contentType: 'application/json', body: '{"error":"Unauthorized"}' });
    });
    await page.route('**/oauth2/start**', (route) => {
      redirectedUrl = route.request().url();
      route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: '<html><body><h1 data-testid="oauth-start-reached">OAuth Redirect Reached</h1></body></html>',
      });
    });

    await page.goto('/#mealPlan');
    await expect(page.getByTestId('oauth-start-reached')).toBeVisible();
    expect(redirectedUrl).toContain('/oauth2/start?rd=%2F%23mealPlan');
    await expect(page.locator('h1:has-text("Access Restricted")')).toHaveCount(0);
  });

  test('cold-start 401 loop guard prevents infinite redirects and shows clean sign-in page instead of Access Restricted', async ({ page }) => {
    await page.addInitScript(() => {
      window.ENV = {
        GOOGLE_CLIENT_ID: 'test-prod-client-id.apps.googleusercontent.com',
        GOOGLE_PROTECTED_DATA_CLIENT_ID: 'test-kms-client-id.apps.googleusercontent.com',
      };
      sessionStorage.setItem('thweb_cold_reauth_ts', String(Date.now()));
    });

    let oauthStartHit = false;
    await page.route('**/api/me', (route) => {
      route.fulfill({ status: 401, contentType: 'application/json', body: '{"error":"Unauthorized"}' });
    });
    await page.route('**/oauth2/start**', (route) => {
      oauthStartHit = true;
      route.fulfill({ status: 200, contentType: 'text/html', body: 'unexpected redirect' });
    });

    await page.goto('/');
    await expect(page.locator('a:has-text("Sign in with Google")')).toBeVisible();
    await expect(page.locator('h1:has-text("Access Restricted")')).toHaveCount(0);
    await expect(page.locator('[data-testid="access-restricted-view"]')).toHaveCount(0);
    expect(oauthStartHit).toBe(false);
  });

  test('cold-start transient network failure on /api/me automatically retries and loads the app', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('token', 'developer@example.com');
    });

    let attempts = 0;
    await page.route('**/api/me', async (route) => {
      attempts++;
      if (attempts === 1) {
        await route.abort('failed');
      } else {
        await route.continue();
      }
    });

    await page.goto('/#contacts');
    await expect(page.locator('[data-testid="cold-start-connection-error"]')).toHaveCount(0);
    await expect(page.locator('[data-testid="access-restricted-view"]')).toHaveCount(0);
    await expect.poll(() => attempts).toBeGreaterThanOrEqual(2);
    // Main authenticated shell should mount cleanly
    await expect(page.locator('header, .app-header, nav').first()).toBeVisible({ timeout: 10000 });
  });

  test('cold-start persistent network error shows connection error with Retry instead of Access Restricted and recovers on retry', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('token', 'developer@example.com');
    });

    let shouldFail = true;
    await page.route('**/api/me', async (route) => {
      if (shouldFail) {
        await route.abort('failed');
      } else {
        await route.continue();
      }
    });

    await page.goto('/#contacts');

    const connErrorView = page.locator('[data-testid="cold-start-connection-error"]');
    await expect(connErrorView).toBeVisible({ timeout: 10000 });
    await expect(connErrorView.locator('h1')).toContainText(/Keine Verbindung|Connection Lost/);
    await expect(page.locator('[data-testid="access-restricted-view"]')).toHaveCount(0);
    await expect(page.locator('a[href*="/oauth2/start"]')).toHaveCount(0);

    // Restore network and click Retry
    shouldFail = false;
    await connErrorView.locator('button:has-text("Erneut versuchen"), button:has-text("Retry")').click();
    await expect(connErrorView).toHaveCount(0, { timeout: 10000 });
    await expect(page.locator('header, .app-header, nav').first()).toBeVisible({ timeout: 10000 });
  });

  test('cold-start HTTP 503 shows server unavailable with Retry instead of Access Restricted', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('token', 'developer@example.com');
    });

    await page.route('**/api/me', async (route) => {
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Service temporarily unavailable' }),
      });
    });

    await page.goto('/');

    const connErrorView = page.locator('[data-testid="cold-start-connection-error"]');
    await expect(connErrorView).toBeVisible({ timeout: 10000 });
    await expect(connErrorView.locator('h1')).toContainText(/Server vorübergehend nicht erreichbar|Server Temporarily Unavailable/);
    await expect(page.locator('[data-testid="access-restricted-view"]')).toHaveCount(0);
  });

  test('cold-start backend 403 JSON shows Access Restricted with Switch Account and Sign Out buttons', async ({ page }) => {
    await page.addInitScript(() => {
      window.ENV = {
        GOOGLE_CLIENT_ID: 'test-prod-client-id.apps.googleusercontent.com',
        GOOGLE_PROTECTED_DATA_CLIENT_ID: 'test-kms-client-id.apps.googleusercontent.com',
      };
    });

    await page.route('**/api/me', async (route) => {
      await route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'User not allowed', email: 'unknown@gmail.com' }),
      });
    });

    await page.goto('/');

    const restrictedView = page.locator('[data-testid="access-restricted-view"]');
    await expect(restrictedView).toBeVisible();
    await expect(restrictedView).toContainText('unknown@gmail.com');

    const switchAccountLink = restrictedView.locator('a[href="/oauth2/sign_out?rd=%2Foauth2%2Fstart%3Frd%3D%252F"]');
    await expect(switchAccountLink).toBeVisible();

    const signOutLink = restrictedView.locator('a[href="/oauth2/sign_out?rd=%2Foauth2%2Fsign_in"]');
    await expect(signOutLink).toBeVisible();
    await expect(signOutLink).toContainText(/Abmelden|Sign out/);
  });
});
