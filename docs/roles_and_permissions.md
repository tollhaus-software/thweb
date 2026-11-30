# Roles and Permissions

Access to parts of the application is granted through fine-grained **permissions**.
A user can only access an application feature or API endpoint if their effective permissions include the required permission (or the wildcard `*`).

---

## 1. Architecture Overview

1. **Permissions First**: Application handlers and UI components never hardcode checks against role names—they check granular permissions (e.g. `families.all.read`, `memberships.all.read`, `children.all.write`, `users.all.manage`).
2. **Permission Implication Hierarchy**:
   - `*` (Superadmin) implies all permissions.
   - `families.all.read` implies `contacts.all.read` (and legacy `families.all.restrictedread`, which is equivalent to `contacts.all.read`).
   - `fees.all.read` implies `fees.self.read`.
   - `memberships.all.write` implies `memberships.all.read`.
   - `memberships.all.read` implies `memberships.self.read`.
   - `employees.all.write` implies `employees.all.read`.
   - `jobs.all.write` implies `jobs.all.read`.
   - `volunteers.absences.write` implies `volunteers.absences.read`.
   - `events.all.write` implies `events.all.read`.
   - `events.all.import` implies `events.all.read`.
3. **System & Default-Grant Roles**: Initial role definitions and `auto_grant_on` trigger mappings are defined declaratively in a YAML file (`local_dev_roles.yaml` for local development, or `roles.yaml` on deployment side) and loaded via `ROLES_FILE` (falling back to built-in `default_roles.yaml`).
4. **Explicit Denials (`deny_permissions`)**: Roles can define `deny_permissions` to explicitly strip specific permissions from a user's effective permissions. This takes precedence over additive permissions (such as auto-granted parent self-service permissions), allowing educators who are also parents to retain self-service access without gaining access to fee calculation.
5. **Initial Database Seeding & Admin Panel Persistence**: Upon startup, the Go backend reads `ROLES_FILE` (or falls back to built-in defaults) and seeds any missing roles into the PostgreSQL `roles` table (`ON CONFLICT (id) DO NOTHING`). Once a role exists in the database, PostgreSQL is the single source of truth for its permissions—changes made on the Admin Roles page take effect immediately (including for auto-granted roles like `caregiver_default` and `parent_default`) and persist across container restarts and new deployments.
6. **Protected System Roles (`auto_grant_on`)**: Roles with `auto_grant_on` triggers (and `admin`) are marked as protected system roles (`is_system: true`). Their permissions can be edited in the Admin Panel (except the `*` wildcard on `admin`, which is locked to prevent lockout), but the roles themselves cannot be deleted.

---

## 2. Declarative Role Configuration (`local_dev_roles.yaml`)

Role definitions and auto-grant rules for local development are configured in `local_dev_roles.yaml` (mirrored in `backend/internal/roles/default_roles.yaml` as the embedded fallback):

```yaml
roles:
  - id: admin
    name: Administrator
    description: Full system access
    auto_grant_on:
      - mock_auth
    permissions:
      - "*"

  - id: viewer
    name: Viewer
    description: Read-only access
    permissions:
      - families.all.read
      - fees.self.read
      - audit.view

  - id: hygieneamt
    name: Hygieneamt
    description: Hygiene and infection protection management
    permissions:
      - hygiene.infektionsschutz.management
      - families.all.read

  - id: hygiene_pilot
    name: Hygiene Pilot (PoC)
    description: Pilot access to § 43 IfSG personal hygiene self-certification
    permissions:
      - hygiene.infektionsschutz.self

  - id: kiosk
    name: Kiosk
    description: Read-only dashboard access for mTLS hardware kiosk terminals
    auto_grant_on:
      - kiosk_cert
    permissions:
      - dashboard.use

  - id: parent_default
    name: Parent (default)
    description: Scoped self-service access for parents matching verified identifier emails
    auto_grant_on:
      - parent_identifier_email
    permissions:
      - contacts.all.read
      - fees.self.read
      - families.self.selfservice
      - memberships.self.read
      - mealplan.view
      - allergies.summary.read
      - meal_allergens.read
      - meal_allergens.write

  - id: caregiver_default
    name: Caregiver (default)
    description: Default access for caregivers logging in via identifier email
    auto_grant_on:
      - caregiver_identifier_email
    permissions:
      - contacts.all.read
      - contacts.print.group_overview
      - mealplan.view
      - allergies.summary.read
      - meal_allergens.read
      - meal_allergens.write
      - events.all.read
      - events.all.write
```

### Auto-Grant Triggers (`auto_grant_on`)

| Trigger | Description | Granted To |
| :--- | :--- | :--- |
| `mock_auth` | Local development mode (`ALLOW_MOCK_AUTH=true`) | Seeded to `developer@example.com` on container startup |
| `kiosk_cert` | Hardware kiosks with verified mTLS certificates | Dynamically assigned to requests with `X-Client-Verified: SUCCESS` on kiosk endpoints |
| `parent_identifier_email` | Verified parent contact emails not in `users` table | Dynamically assigned with scoped family ID for self-service access |
| `caregiver_identifier_email` | Verified caregiver contact emails not in `users` table | Dynamically assigned for caregiver access |
| `cook_identifier_email` | Verified cook contact emails not in `users` table | Dynamically assigned for cook access |
| `bufdi_identifier_email` | Verified bufdi contact emails not in `users` table | Dynamically assigned for bufdi access |

---

## 3. Currently Known Permissions

| Permission | Description | Primary Consumers |
| :--- | :--- | :--- |
| `*` | Superadmin wildcard; grants access to all features and APIs | Administrators |
| `families.all.read` | View family cards, parent overview, and parent contact information | Staff, Board, Caregivers |
| `contacts.all.read` | Scoped read access to view contact list details in the "Kontakte" tab (legacy alias: `families.all.restrictedread`) | Self-service parents, Caregivers |
| `contacts.print.group_overview` | Print group contact overview (*Gruppenübersicht*) from the Contacts and Families views | Caregivers, Administrators |
| `families.all.write` | Create, edit, and delete family entities, parents, and address records | Staff, Administrators |
| `families.self.selfservice` | Scoped write/edit access for parents managing their own family info | Self-service parents |
| `children.all.read` | View child list and basic child records | Staff, Board, Caregivers |
| `children.all.write` | Create, edit, and delete children and manage historical group assignments | Caregivers, Board |
| `fees.all.read` | Global access to childcare fee calculator across all families | Treasurer, Finanzausschuss, Board |
| `fees.self.read` | Access to childcare fee calculator scoped to one's own family | Parents, Viewers |
| `hygiene.all.read` | View hygiene instruction (*Hygienebelehrung*) events | Staff, Viewers |
| `hygiene.all.write` | Log and update annual hygiene instruction events for staff | Caregivers, Management |
| `memberships.all.read` | Access the "Members" (Vereinsmitglieder) tab and view all active parent memberships | Finanzausschuss, Treasurer, Board |
| `memberships.self.read` | Scoped access for a parent to see their own family's membership status | Parents |
| `memberships.all.write` | Create, edit, and delete Förderverein memberships (implies `memberships.all.read`) | Treasurer, Board |
| `employees.all.read` | Access the "Employees" (*Mitarbeitende(PA)*) tab and view employee records | Staff, Board, Caregivers |
| `employees.all.write` | Create, edit, and delete employee records (implies `employees.all.read`) | Management, Board, Administrators |
| `vaccination.status.manage` | View and edit vaccination compliance status (*Masernschutzgesetz*) | Authorized MGA Officers |
| `audit.view` | View change history and audit logs (entity details scoped to domain permissions) | Auditors, Viewers |
| `users.all.manage` | Admin access to manage users, assign roles, and view user permissions | Administrators |
| `provision.kiosk.cert` | Issue new mTLS client certificates for kiosk tablets | Administrators |
| `dashboard.use` | Access daily brief, checklist tasks, and dashboard view in portal or kiosk | Kiosk Terminals, Administrators, Staff |
| `mealplan.view` | View weekly meal plans (*Kochplan*) | Staff, Parents, Kiosks |
| `meal_allergens.read` | View meal allergens overview and documentation | Staff, Cooks, Parents |
| `meal_allergens.write` | Edit and finalize meal allergens documentation (implies `meal_allergens.read`) | Staff, Cooks, Parents |
| `jobs.all.read` | View jobs list and job assignments in MGA Jobs tab | MGA, Staff, Board |
| `jobs.all.write` | Create, edit, and delete jobs, and manage job assignments (implies `jobs.all.read`) | MGA, Board, Administrators |
| `volunteers.absences.read` | Access the "Abwesenheit Freiwillige" tab and calendar overview | Staff, Board, Management |
| `volunteers.absences.write` | Create, edit, and delete volunteer absences (implies `volunteers.absences.read`) | Staff, Board, Management |
| `events.all.read` | View Tollhaus calendar events in the "Termine" tab and upcoming events card | Parents, Staff, Board |
| `events.all.write` | Create, edit, and delete Tollhaus calendar events (implies `events.all.read`) | Board, MGA, Educators, Administrators |
| `events.all.import` | Bulk import Tollhaus calendar events from TSV (implies `events.all.read`) | Administrators |
| `events.ics` | Subscribe to personal read-only `.ics` calendar feed and generate mobile sync tokens | Administrators |
| `permissions.simulate` | Access the role & permissions simulator to test view and API scoping | Administrators |
