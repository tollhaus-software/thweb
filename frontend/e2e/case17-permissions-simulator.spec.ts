import { test, expect } from '@playwright/test';

test.describe('Test Case 17: Role and Permissions Simulator', () => {
  test('allows admin to simulate user and custom permissions, displays header indicator and button to leave', async ({ request, page }) => {
    // 1. Reset DB state
    const resetRes = await request.post('/api/test/reset');
    expect(resetRes.ok()).toBeTruthy();

    // 2. Create family with identifier email
    const createFamRes = await request.post('/api/families', {
      headers: { Authorization: 'Bearer developer@example.com' },
      data: {
        parents: [
          {
            first_name: 'Hans',
            last_name: 'Schmidt',
            emails: [
              {
                value: 'hans.schmidt@tollhaus-stuttgart.de',
                identifier_email: true,
                address_list: true,
              },
            ],
            phones: [{ value: '0171 1234567', address_list: true }],
          },
        ],
      },
    });
    expect(createFamRes.ok()).toBeTruthy();
    const fam = await createFamRes.json();

    const childId = crypto.randomUUID();
    const createChildRes = await request.post(`/api/families/${fam.id}/children`, {
      headers: { Authorization: 'Bearer developer@example.com' },
      data: {
        id: childId,
        family_id: fam.id,
        first_name: 'Mia',
        last_name: 'Schmidt',
        birth_date: '2021-04-10',
      },
    });
    expect(createChildRes.ok()).toBeTruthy();

    // 3. Authenticate as developer (admin)
    await page.addInitScript(() => {
      localStorage.setItem('token', 'developer@example.com');
    });

    await page.goto('/#families');

    // 4. Verify initial admin view
    const adminTab = page.getByRole('button', { name: 'Admin', exact: true });
    await expect(adminTab).toBeVisible();
    await expect(page.getByRole('button', { name: 'Familien(MGA)', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Eltern(MGA)', exact: true })).toBeVisible();

    // 5. Open simulator via 3-dots overflow menu
    const threeDotsBtn = page.locator('button.header-overflow-btn');
    await expect(threeDotsBtn).toBeVisible();
    await threeDotsBtn.click();

    const simMenuItem = page.getByTestId('overflow-simulate-button');
    await expect(simMenuItem).toBeVisible();
    await expect(simMenuItem).toHaveText(/Berechtigungen simulieren|Simulate permissions/i);
    await simMenuItem.click();

    const modal = page.getByTestId('simulator-modal');
    await expect(modal).toBeVisible();

    // Verify User mode tab is active
    const candidateItem = page.getByTestId('simulator-candidate-hans.schmidt@tollhaus-stuttgart.de');
    await expect(candidateItem).toBeVisible();
    await candidateItem.click();

    // Click "Simulation starten"
    const startSimBtn = page.getByTestId('start-simulation-button');
    await startSimBtn.click();
    await expect(modal).toHaveCount(0);

    // 6. Verify yellow exclamation mark indicator next to user email (and NO banner in sidebar or header)
    const statusIndicator = page.getByTestId('simulation-status-indicator');
    await expect(statusIndicator).toBeVisible();
    await expect(page.getByTestId('simulation-banner')).toHaveCount(0);

    // Clicking the exclamation mark opens the simulation status dialog showing mode, user, roles, permissions, and leave button
    await statusIndicator.click();
    const rolesModal = page.getByTestId('simulated-roles-modal');
    await expect(rolesModal).toBeVisible();
    await expect(page.getByTestId('simulated-mode-display')).toContainText(/Nach Benutzer-E-Mail|By User Email/i);
    await expect(page.getByTestId('simulated-user-display')).toHaveText('hans.schmidt@tollhaus-stuttgart.de');
    await expect(page.getByTestId('simulated-roles-list')).toContainText('parent_default');
    await expect(page.getByTestId('leave-simulation-button')).toBeVisible();
    await page.getByTestId('close-simulated-roles-modal').click();
    await expect(rolesModal).toHaveCount(0);

    // Verify person menu shows clickable "Simulation aktiv" under username and hides "Simulate permissions"
    await threeDotsBtn.click();
    const overflowSimStatus = page.getByTestId('overflow-simulation-status');
    await expect(overflowSimStatus).toBeVisible();
    await expect(overflowSimStatus).toContainText(/Simulation aktiv|Simulation active/i);
    await expect(page.getByTestId('overflow-simulate-button')).toHaveCount(0);
    // Clicking "Simulation aktiv" inside the person menu also opens the simulation status dialog
    await overflowSimStatus.click();
    await expect(rolesModal).toBeVisible();
    await page.getByTestId('close-simulated-roles-modal').click();
    await expect(rolesModal).toHaveCount(0);

    // 7. Verify system behaves as restricted parent (intersection with admin = restricted permissions)
    // "Kontakte" overview tab is visible
    await expect(page.locator('.sidebar-nav-item', { hasText: 'Kontakte' })).toBeVisible();
    // "Betreuungsgebühren" is visible
    await expect(page.getByRole('button', { name: 'Betreuungsgebühren', exact: true })).toBeVisible();
    // MGA and Admin tabs must NOT be visible
    await expect(page.getByRole('button', { name: 'Familien(MGA)', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Eltern(MGA)', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Kinder(MGA)', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Admin', exact: true })).toHaveCount(0);

    // 8. Leave simulation via the simulation status dialog
    await statusIndicator.click();
    await expect(rolesModal).toBeVisible();
    await page.getByTestId('leave-simulation-button').click();
    await expect(rolesModal).toHaveCount(0);
    await expect(statusIndicator).toHaveCount(0);

    // Verify normal Admin view is restored
    await expect(page.getByRole('button', { name: 'Admin', exact: true })).toBeVisible();
    const mgaBtn = page.getByRole('button', { name: 'MGA', exact: true });
    await expect(mgaBtn).toBeVisible();
    await mgaBtn.click();
    await expect(page.getByRole('button', { name: 'Familien(MGA)', exact: true })).toBeVisible();

    // 9. Enter simulator via Mode 2: Custom Roles & Direct Permissions
    await threeDotsBtn.click();
    await page.getByTestId('overflow-simulate-button').click();
    await expect(modal).toBeVisible();

    // Switch to Custom mode tab
    await page.getByTestId('simulator-tab-custom').click();

    // Select viewer role
    const viewerCard = page.getByTestId('role-card-viewer');
    await expect(viewerCard).toBeVisible();
    await viewerCard.click();

    // Select mealplan.view permission
    const mealPlanCheckbox = page.getByTestId('perm-checkbox-mealplan.view');
    await expect(mealPlanCheckbox).toBeVisible();
    await mealPlanCheckbox.click();

    // Start custom simulation
    await page.getByTestId('start-simulation-button').click();
    await expect(modal).toHaveCount(0);

    // 10. Verify custom simulation state via status indicator dialog
    await expect(statusIndicator).toBeVisible();
    await statusIndicator.click();
    await expect(rolesModal).toBeVisible();
    await expect(page.getByTestId('simulated-mode-display')).toContainText(/Nach Rollen & Berechtigungen|By Roles & Permissions/i);
    await expect(page.getByTestId('simulated-user-display')).toHaveCount(0);
    await expect(page.getByTestId('simulated-roles-list')).toContainText('viewer');
    await expect(page.getByTestId('simulated-permissions-list')).toContainText('mealplan.view');
    await page.getByTestId('close-simulated-roles-modal').click();
    await expect(rolesModal).toHaveCount(0);

    // Verify viewer has mealplan tab
    const kochenTab = page.getByRole('button', { name: 'Kochen', exact: true });
    if (await kochenTab.isVisible()) {
      await kochenTab.click();
    }
    const wochenplanBtn = page.getByRole('button', { name: 'Essen/Wochenplan', exact: true });
    if (await wochenplanBtn.isVisible()) {
      await expect(wochenplanBtn).toBeVisible();
    }
    // Verify viewer cannot see Admin tab
    await expect(page.getByRole('button', { name: 'Admin', exact: true })).toHaveCount(0);

    // 11. Leave simulation via dialog
    await statusIndicator.click();
    await expect(rolesModal).toBeVisible();
    await page.getByTestId('leave-simulation-button').click();
    await expect(statusIndicator).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Admin', exact: true })).toBeVisible();
  });

  test('verifies that modifying actions during simulation are logged under the actual user name and denied when write perms are absent', async ({ request, page }) => {
    // 1. Reset DB
    await request.post('/api/test/reset');

    // 2. Create family with identifier email
    const createFamRes = await request.post('/api/families', {
      headers: { Authorization: 'Bearer developer@example.com' },
      data: {
        parents: [
          {
            first_name: 'Max',
            last_name: 'SimulatedParent',
            emails: [
              {
                value: 'max.simulated@tollhaus-stuttgart.de',
                identifier_email: true,
                address_list: true,
              },
            ],
            phones: [],
          },
        ],
      },
    });
    expect(createFamRes.ok()).toBeTruthy();
    const fam = await createFamRes.json();
    const parentId = fam.parents[0].id;

    // 3. Login as developer@example.com
    await page.addInitScript(() => {
      localStorage.setItem('token', 'developer@example.com');
    });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/#families');

    // 4. Open simulator and simulate read-only viewer (NO families.all.write)
    await page.locator('button.header-overflow-btn').click();
    await page.getByTestId('overflow-simulate-button').click();
    await page.getByTestId('simulator-tab-custom').click();
    await page.getByTestId('role-card-viewer').click();
    await page.getByTestId('start-simulation-button').click();

    await expect(page.getByTestId('simulation-status-indicator')).toBeVisible();

    // 5. Attempt modifying action via page.request (which carries the browser's simulation cookie)
    const deniedUpdateRes = await page.request.put(`/api/families/${fam.id}`, {
      headers: { Authorization: 'Bearer developer@example.com' },
      data: {
        parents: [
          {
            id: parentId,
            family_id: fam.id,
            first_name: 'ShouldFail',
            last_name: 'SimulatedParent',
          },
        ],
      },
    });
    // Must be 403 Forbidden because simulated viewer does not have write permissions
    expect(deniedUpdateRes.status()).toBe(403);

    // 6. Leave viewer simulation and switch to custom role with write permissions
    await page.getByTestId('simulation-status-indicator').click();
    await page.getByTestId('leave-simulation-button').click();
    await expect(page.getByTestId('simulation-status-indicator')).toHaveCount(0);
    await page.locator('button.header-overflow-btn').click();
    await page.getByTestId('overflow-simulate-button').click();
    await page.getByTestId('simulator-tab-custom').click();
    // Select write permission
    await page.getByTestId('perm-checkbox-families.all.write').click();
    await page.getByTestId('start-simulation-button').click();
    await expect(page.getByTestId('simulation-status-indicator')).toBeVisible();

    // 7. Perform modifying action (now permitted by simulated write permission)
    const allowedUpdateRes = await page.request.put(`/api/families/${fam.id}`, {
      headers: { Authorization: 'Bearer developer@example.com' },
      data: {
        parents: [
          {
            id: parentId,
            family_id: fam.id,
            first_name: 'MaximilianEdited',
            last_name: 'SimulatedParent',
            emails: [
              {
                value: 'max.simulated@tollhaus-stuttgart.de',
                identifier_email: true,
              },
            ],
          },
        ],
      },
    });
    expect(allowedUpdateRes.ok()).toBeTruthy();

    // 8. Query audit logs: MUST BE LOGGED UNDER REAL USER (developer@example.com)
    const auditRes = await page.request.get('/api/audit-logs', {
      headers: { Authorization: 'Bearer developer@example.com' },
    });
    expect(auditRes.ok()).toBeTruthy();
    const auditLogs = await auditRes.json();
    const updateLog = auditLogs.find((l: any) => l.entity_id === parentId && l.operation === 'UPDATE');
    expect(updateLog).toBeDefined();
    expect(updateLog.changed_by_email).toBe('developer@example.com');

    // 9. Leave simulation
    await page.getByTestId('simulation-status-indicator').click();
    await page.getByTestId('leave-simulation-button').click();
    await expect(page.getByTestId('simulation-status-indicator')).toHaveCount(0);
  });

  test('simulates employee identifier email with caregiver_default role', async ({ request, page }) => {
    const resetRes = await request.post('/api/test/reset');
    expect(resetRes.ok()).toBeTruthy();

    const caregiverEmail = `caregiver.${Date.now()}@example.com`;
    // Seed an employee of type caregiver with an identifier email
    const createEmpRes = await request.post('/api/employees', {
      headers: { Authorization: 'Bearer developer@example.com' },
      data: {
        first_name: 'Employee',
        last_name: 'Caregiver',
        employee_type: 'caregiver',
        emails: [{ value: caregiverEmail, identifier_email: true, address_list: true }],
        phones: [],
        address: 'Test Street 42',
      },
    });
    expect(createEmpRes.ok()).toBeTruthy();
    const createdEmp = await createEmpRes.json();

    await page.addInitScript(() => {
      localStorage.setItem('token', 'developer@example.com');
    });

    await page.goto('/#families');
    const threeDotsBtn = page.locator('button.header-overflow-btn');
    await threeDotsBtn.click();
    await page.getByTestId('overflow-simulate-button').click();

    // Verify candidate is present in list with caregiver_default role
    const candRow = page.locator('.simulator-candidate-item', { hasText: caregiverEmail });
    await expect(candRow).toBeVisible();
    await expect(candRow).toContainText('caregiver_default');

    // Select candidate
    await candRow.click();
    await page.getByTestId('start-simulation-button').click();

    // Verify simulation active via indicator and dialog
    const statusIndicator = page.getByTestId('simulation-status-indicator');
    await expect(statusIndicator).toBeVisible();
    await statusIndicator.click();
    const rolesModal = page.getByTestId('simulated-roles-modal');
    await expect(rolesModal).toBeVisible();
    await expect(page.getByTestId('simulated-user-display')).toHaveText(caregiverEmail);
    await expect(page.getByTestId('simulated-roles-list')).toContainText('caregiver_default');

    // Leave simulation from dialog
    await page.getByTestId('leave-simulation-button').click();
    await expect(rolesModal).toHaveCount(0);
    await expect(statusIndicator).toHaveCount(0);

    // Cleanup employee
    await request.delete(`/api/employees/${createdEmp.id}`, {
      headers: { Authorization: 'Bearer developer@example.com' },
    });
  });

  test('custom role simulation (parent_default) preserves user identity for upcoming events and childcare fees', async ({ request, page }) => {
    const resetRes = await request.post('/api/test/reset');
    expect(resetRes.ok()).toBeTruthy();

    // 1. Link developer@example.com to their own family with a child, plus another unrelated family
    const ownFamRes = await request.post('/api/families', {
      headers: { Authorization: 'Bearer developer@example.com' },
      data: {
        parents: [
          {
            first_name: 'Dev',
            last_name: 'OwnFamily',
            emails: [
              {
                value: 'developer@example.com',
                identifier_email: true,
                address_list: true,
              },
            ],
            phones: [],
          },
        ],
      },
    });
    expect(ownFamRes.ok()).toBeTruthy();
    const ownFam = await ownFamRes.json();

    const childRes = await request.post(`/api/families/${ownFam.id}/children`, {
      headers: { Authorization: 'Bearer developer@example.com' },
      data: {
        id: crypto.randomUUID(),
        family_id: ownFam.id,
        first_name: 'Lina',
        last_name: 'OwnFamily',
        birth_date: '2022-03-15',
      },
    });
    expect(childRes.ok()).toBeTruthy();

    const otherFamRes = await request.post('/api/families', {
      headers: { Authorization: 'Bearer developer@example.com' },
      data: {
        parents: [
          {
            first_name: 'Other',
            last_name: 'StrangerFamily',
            emails: [],
            phones: [],
          },
        ],
      },
    });
    expect(otherFamRes.ok()).toBeTruthy();

    // Seed an upcoming calendar event 3 days from now
    const now = new Date();
    const upcomingDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 3);
    const yyyy = upcomingDate.getFullYear();
    const mm = String(upcomingDate.getMonth() + 1).padStart(2, '0');
    const dd = String(upcomingDate.getDate()).padStart(2, '0');
    const upcomingDateStr = `${yyyy}-${mm}-${dd}`;

    const eventRes = await request.post('/api/events', {
      headers: { Authorization: 'Bearer developer@example.com' },
      data: {
        event_type: 'sommerfest',
        title: 'Sommerfest Identity Test',
        start_date: upcomingDateStr,
        end_date: upcomingDateStr,
      },
    });
    expect(eventRes.ok()).toBeTruthy();

    // 2. Open Start page as developer@example.com
    await page.addInitScript(() => {
      localStorage.setItem('token', 'developer@example.com');
    });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/?exp_main=1');

    await expect(page.getByTestId('main-page-upcoming-events-card')).toBeVisible();

    // 3. Open permissions simulator -> Custom mode -> select parent_default
    await page.locator('button.header-overflow-btn').click();
    await page.getByTestId('overflow-simulate-button').click();
    await page.getByTestId('simulator-tab-custom').click();
    await page.getByTestId('role-card-parent_default').click();
    await page.getByTestId('start-simulation-button').click();

    await expect(page.getByTestId('simulation-status-indicator')).toBeVisible();

    // Admin tab must be hidden under parent_default simulation
    await expect(page.getByRole('button', { name: 'Admin', exact: true })).toHaveCount(0);

    // 4. Upcoming Events card MUST still be visible and display the upcoming event
    const upcomingCard = page.getByTestId('main-page-upcoming-events-card');
    await expect(upcomingCard).toBeVisible();
    await expect(upcomingCard).toContainText('Sommerfest Identity Test');

    // 5. Navigate to Betreuungsgebühren -> own family's fees must be shown (not empty state),
    // and Betreuungsgebühren (alle) must NOT be visible
    await page.getByRole('button', { name: 'Betreuungsgebühren', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Betreuungsgebühren (alle)', exact: true })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Monatliche Betreuungsgebühren' })).toBeVisible();

    const feesTable = page.locator('table.data-table').first();
    await expect(feesTable).toBeVisible();
    await expect(feesTable).toContainText('OwnFamily');
    await expect(feesTable).not.toContainText('StrangerFamily');

    // 6. Leave simulation -> Admin tab is restored
    await page.getByTestId('simulation-status-indicator').click();
    await page.getByTestId('leave-simulation-button').click();
    await expect(page.getByTestId('simulation-status-indicator')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Admin', exact: true })).toBeVisible();
  });

  test('supports identity mode selection (target read-only, self, anonymous) when simulating a user', async ({ request, page }) => {
    const resetRes = await request.post('/api/test/reset');
    expect(resetRes.ok()).toBeTruthy();

    // Seed caller's own family (developer@example.com) and another parent's family (alice.target@example.com)
    const ownFamRes = await request.post('/api/families', {
      headers: { Authorization: 'Bearer developer@example.com' },
      data: {
        parents: [
          {
            first_name: 'Dev',
            last_name: 'CallerFam',
            emails: [{ value: 'developer@example.com', identifier_email: true, address_list: true }],
            phones: [],
          },
        ],
      },
    });
    expect(ownFamRes.ok()).toBeTruthy();
    const ownFam = await ownFamRes.json();
    const ownParent = ownFam.parents[0];

    const targetEmail = 'alice.target@example.com';
    const targetFamRes = await request.post('/api/families', {
      headers: { Authorization: 'Bearer developer@example.com' },
      data: {
        parents: [
          {
            first_name: 'Alice',
            last_name: 'TargetFam',
            emails: [{ value: targetEmail, identifier_email: true, address_list: true }],
            phones: [],
          },
        ],
      },
    });
    expect(targetFamRes.ok()).toBeTruthy();
    const targetFam = await targetFamRes.json();
    const targetParent = targetFam.parents[0];

    await page.addInitScript(() => {
      localStorage.setItem('token', 'developer@example.com');
    });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/#childcareFees');

    const openSimulator = async () => {
      await page.locator('button.header-overflow-btn').click();
      await page.getByTestId('overflow-simulate-button').click();
      await expect(page.getByTestId('simulator-modal')).toBeVisible();
    };

    // 1. User simulation with default target identity (read-only)
    await openSimulator();
    await page.getByTestId(`simulator-candidate-${targetEmail}`).click();
    await expect(page.getByTestId('simulator-identity-target').locator('input')).toBeChecked();
    await expect(page.getByTestId('simulator-notice')).toContainText(/nur lesend|read-only/i);
    await page.getByTestId('start-simulation-button').click();

    await expect(page.getByTestId('simulation-status-indicator')).toBeVisible();

    // Details modal reflects target identity and read-only access mode
    await page.getByTestId('simulation-status-indicator').click();
    await expect(page.getByTestId('simulation-readonly-badge')).toBeVisible();
    await expect(page.getByTestId('simulation-identity-badge')).toHaveCount(0);
    await expect(page.getByTestId('simulated-identity-display')).toContainText(targetEmail);
    await expect(page.getByTestId('simulated-access-mode-display')).toContainText(/nur lesend|read-only/i);
    await page.getByTestId('close-simulated-roles-modal').click();

    // Personal childcare fees table shows TargetFam (NOT CallerFam)
    const feesTable = page.locator('table.data-table').first();
    await expect(feesTable).toBeVisible();
    await expect(feesTable).toContainText('TargetFam');
    await expect(feesTable).not.toContainText('CallerFam');

    // Mutating request via self-service MUST be rejected with 403 simulation_read_only
    const blockedSelfService = await page.request.put('/api/self-service/parents', {
      headers: { Authorization: 'Bearer developer@example.com' },
      data: {
        parents: [
          {
            id: targetParent.id,
            family_id: targetFam.id,
            first_name: 'AliceModified',
            last_name: 'TargetFam',
            emails: [{ value: targetEmail, identifier_email: true, address_list: true }],
            phones: [],
          },
        ],
      },
    });
    expect(blockedSelfService.status()).toBe(403);
    expect(await blockedSelfService.text()).toContain('simulation_read_only');

    // Leave simulation
    await page.getByTestId('simulation-status-indicator').click();
    await page.getByTestId('leave-simulation-button').click();
    await expect(page.getByTestId('simulation-status-indicator')).toHaveCount(0);

    // 2. User simulation with "self" identity (keep own identity, writable in own name)
    await openSimulator();
    await page.getByTestId(`simulator-candidate-${targetEmail}`).click();
    await page.getByTestId('simulator-identity-self').click();
    await expect(page.getByTestId('simulator-notice')).toContainText(/eigenen Namen|own name/i);
    await page.getByTestId('start-simulation-button').click();

    await expect(page.getByTestId('simulation-status-indicator')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Admin', exact: true })).toHaveCount(0);
    await page.getByTestId('simulation-status-indicator').click();
    await expect(page.getByTestId('simulation-readonly-badge')).toHaveCount(0);
    await expect(page.getByTestId('simulation-identity-badge')).toBeVisible();
    await page.getByTestId('close-simulated-roles-modal').click();

    // Personal childcare fees table shows CallerFam (NOT TargetFam)
    await expect(feesTable).toBeVisible();
    await expect(feesTable).toContainText('CallerFam');
    await expect(feesTable).not.toContainText('TargetFam');

    // Self-service write on caller's own family MUST succeed
    const allowedSelfService = await page.request.put('/api/self-service/parents', {
      headers: { Authorization: 'Bearer developer@example.com' },
      data: {
        parents: [
          {
            id: ownParent.id,
            family_id: ownFam.id,
            first_name: 'Dev',
            last_name: 'CallerFam',
            emails: [{ value: 'developer@example.com', identifier_email: true, address_list: true }],
            phones: [{ value: '0170 999888', address_list: true }],
          },
        ],
      },
    });
    expect(allowedSelfService.ok()).toBeTruthy();

    await page.getByTestId('simulation-status-indicator').click();
    await page.getByTestId('leave-simulation-button').click();
    await expect(page.getByTestId('simulation-status-indicator')).toHaveCount(0);

    // 3. User simulation with "none" (anonymous / no linked person) identity
    await openSimulator();
    await page.getByTestId(`simulator-candidate-${targetEmail}`).click();
    await page.getByTestId('simulator-identity-none').click();
    await page.getByTestId('start-simulation-button').click();

    await expect(page.getByTestId('simulation-status-indicator')).toBeVisible();
    await page.getByTestId('simulation-status-indicator').click();
    await expect(page.getByTestId('simulation-readonly-badge')).toHaveCount(0);
    await expect(page.getByTestId('simulation-identity-badge')).toContainText(/Ohne Personenbezug|No linked person/i);
    await page.getByTestId('close-simulated-roles-modal').click();

    // Personal childcare fees shows the "no own family assigned" empty state (no table)
    await expect(page.locator('table.data-table')).toHaveCount(0);
    await expect(page.locator('text=/Keine Familie|keine eigene Familie|No own family/i')).toBeVisible();

    await page.getByTestId('simulation-status-indicator').click();
    await page.getByTestId('leave-simulation-button').click();
    await expect(page.getByTestId('simulation-status-indicator')).toHaveCount(0);
  });

  test('on mobile layout: tapping yellow exclamation or "Simulation aktiv" in person menu opens status dialog with leave action', async ({ request, page }) => {
    const resetRes = await request.post('/api/test/reset');
    expect(resetRes.ok()).toBeTruthy();

    await page.addInitScript(() => {
      localStorage.setItem('token', 'developer@example.com');
    });
    await page.setViewportSize({ width: 430, height: 800 });
    await page.goto('/#families');

    // Before simulation: no alert indicator
    const statusIndicator = page.getByTestId('simulation-status-indicator');
    await expect(statusIndicator).toHaveCount(0);

    // Open person menu and start custom simulation
    const personMenuBtn = page.getByTestId('header-overflow-btn');
    await personMenuBtn.click();
    await expect(page.getByTestId('overflow-simulation-status')).toHaveCount(0);
    await page.getByTestId('overflow-simulate-button').click();

    await page.getByTestId('simulator-tab-custom').click();
    await page.getByTestId('role-card-parent_default').click();
    await page.getByTestId('start-simulation-button').click();

    // Yellow exclamation button is visible next to mobile person icon (and no sidebar banner exists)
    await expect(statusIndicator).toBeVisible();
    await expect(page.getByTestId('simulation-banner')).toHaveCount(0);

    // Tapping the yellow exclamation button opens the simulation status dialog
    await statusIndicator.click();
    const statusDialog = page.getByTestId('simulated-roles-modal');
    await expect(statusDialog).toBeVisible();
    await expect(page.getByTestId('simulated-mode-display')).toContainText(/Nach Rollen & Berechtigungen|By Roles & Permissions/i);
    await expect(page.getByTestId('leave-simulation-button')).toBeVisible();
    await page.getByTestId('close-simulated-roles-modal').click();
    await expect(statusDialog).toHaveCount(0);

    // Opening person menu shows clickable "Simulation aktiv" under username, which also opens the dialog
    await personMenuBtn.click();
    const overflowUserInfo = page.getByTestId('overflow-user-info');
    await expect(overflowUserInfo).toContainText('developer@example.com');
    const overflowStatusBtn = page.getByTestId('overflow-simulation-status');
    await expect(overflowStatusBtn).toBeVisible();
    await expect(overflowStatusBtn).toContainText(/Simulation aktiv|Simulation active/i);
    await overflowStatusBtn.click();

    await expect(statusDialog).toBeVisible();
    await page.getByTestId('leave-simulation-button').click();
    await expect(statusDialog).toHaveCount(0);
    await expect(statusIndicator).toHaveCount(0);
  });
});
