package api

import (
	"net/http"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"github.com/pavolmarko/thweb-backend/internal/auth"
	"github.com/pavolmarko/thweb-backend/internal/crypto"
	"github.com/pavolmarko/thweb-backend/internal/kioskcert"
	"github.com/pavolmarko/thweb-backend/internal/metrics"
	"github.com/pavolmarko/thweb-backend/internal/store"
)

func SetupRouter(appStore *store.Store, authenticator *auth.Authenticator, hub *Hub, kmsProvider crypto.KMSProvider, allergiesKMSProvider ...crypto.KMSProvider) *chi.Mux {
	var allergiesKMS crypto.KMSProvider
	if len(allergiesKMSProvider) > 0 {
		allergiesKMS = allergiesKMSProvider[0]
	}
	var allergiesCipher *crypto.CachedCipherContext
	if allergiesKMS != nil && appStore != nil {
		allergiesCipher = crypto.NewCachedCipherContext(allergiesKMS, appStore, crypto.PurposeAllergies, crypto.DefaultAllergiesKeyTTL)
	}
	server := &Server{
		Store:                appStore,
		Authenticator:        authenticator,
		Hub:                  hub,
		KMSProvider:          kmsProvider,
		AllergiesKMSProvider: allergiesKMS,
		AllergiesCipher:      allergiesCipher,
		KioskGenerator:       kioskcert.NewGenerator(""),
		ActivityRecorder:     authenticator.ActivityRecorder,
	}

	r := chi.NewRouter()
	r.Use(middleware.Recoverer)

	// Token-gated public sync feed endpoint (mounted outside middleware.Logger so tokens are never logged)
	if authenticator != nil {
		syncHandler := NewSyncHTTPHandler(appStore, authenticator.RolesConfig)
		r.Handle("/sync/*", syncHandler)
		r.Handle("/sync", syncHandler)
	}

	r.Group(func(r chi.Router) {
		r.Use(middleware.Logger)
		r.Use(metrics.Middleware)

		// Public routes
		r.Get("/health", func(w http.ResponseWriter, r *http.Request) {
			w.Write([]byte("ok"))
		})

		// Test-only endpoints (only enabled when mock auth is active)
		if authenticator != nil && authenticator.AllowMockAuth {
			r.Post("/api/test/reset", server.HandleTestReset)
			r.Post("/api/test/meal-plan", server.HandleTestSeedMealPlan)
			r.Post("/api/test/yellow-bag", server.HandleTestSeedYellowBag)
		}

		// Protected routes
		r.Group(func(r chi.Router) {
			r.Use(authenticator.Middleware)

		// WebSocket endpoint (authenticated & origin-checked)
		r.Handle("/ws", hub)
		r.Handle("/api/ws", hub)

		r.Get("/api/me", server.HandleGetMe)
		r.Get("/api/me/upcoming-events", server.HandleGetMyUpcomingEvents)
		r.Post("/api/activity", func(w http.ResponseWriter, r *http.Request) {
			var ar *metrics.ActivityRecorder
			if authenticator != nil {
				ar = authenticator.ActivityRecorder
			}
			ar.HandleClientActivityEvent(w, r)
		})
		r.With(auth.RequirePermission("contacts.all.read")).Get("/api/contacts", server.HandleListContacts)
		r.With(auth.RequirePermission("contacts.all.read")).Get("/api/contacts/caregivers", server.HandleListCaregiverContacts)
		r.With(auth.RequirePermission("contacts.print.group_overview")).Get("/api/contacts/group-overview.pdf", server.HandleGroupOverviewPDF)
		r.With(auth.RequirePermission("families.all.read")).Get("/api/families", server.HandleListFamilies)
		r.With(auth.RequirePermission("audit.view")).Get("/api/audit-logs", server.HandleListAuditLogs)

		// Permissions Simulator
		r.Get("/api/simulation/options", server.HandleGetSimulationOptions)
		r.Post("/api/simulation", server.HandleStartSimulation)
		r.Delete("/api/simulation", server.HandleLeaveSimulation)
		r.Post("/api/simulation/leave", server.HandleLeaveSimulation)

		// Admin - Role Management
		r.Get("/api/admin/roles", server.HandleListRoles)
		r.With(auth.RequirePermission("users.all.manage")).Post("/api/admin/roles", server.HandleCreateRole)
		r.With(auth.RequirePermission("users.all.manage")).Put("/api/admin/roles/{id}", server.HandleUpdateRole)
		r.With(auth.RequirePermission("users.all.manage")).Delete("/api/admin/roles/{id}", server.HandleDeleteRole)

		// Admin - User Management
		r.Get("/api/admin/users", server.HandleListUsers)
		r.With(auth.RequirePermission("users.all.manage")).Post("/api/admin/users", server.HandleCreateUser)
		r.With(auth.RequirePermission("users.all.manage")).Put("/api/admin/users/{id}", server.HandleUpdateUser)
		r.With(auth.RequirePermission("users.all.manage")).Delete("/api/admin/users/{id}", server.HandleDeleteUser)

		// Admin - User Activity & Feature Usage
		r.With(auth.RequireAnyPermission("users.all.manage", "activity.view")).Get("/api/admin/activity", server.HandleGetActivityStats)

		// Admin - Email Outbox Queue
		r.With(auth.RequireAnyPermission("users.all.manage", "activity.view")).Get("/api/admin/emails", server.HandleListEmailOutbox)
		r.With(auth.RequireAnyPermission("users.all.manage", "activity.view")).Post("/api/admin/emails/test", server.HandleEnqueueTestEmail)
		r.With(auth.RequireAnyPermission("users.all.manage", "activity.view")).Post("/api/admin/emails/{id}/retry", server.HandleRetryEmailOutbox)
		r.With(auth.RequireAnyPermission("users.all.manage", "activity.view")).Delete("/api/admin/emails/{id}", server.HandleDeleteEmailOutbox)

		// Admin - Kiosk Client Certificate Provisioning
		r.With(auth.RequirePermission("provision.kiosk.cert")).Get("/api/admin/kiosk-certs/status", server.HandleGetKioskCertStatus)
		r.With(auth.RequirePermission("provision.kiosk.cert")).Post("/api/admin/kiosk-certs", server.HandleIssueKioskCert)

		// Parent Self-Service
		r.With(auth.RequirePermission("families.self.selfservice")).Get("/api/self-service/parents", server.HandleGetSelfServiceParents)
		r.With(auth.RequirePermission("families.self.selfservice")).Put("/api/self-service/parents", server.HandleUpdateSelfServiceParents)
		r.With(auth.RequirePermission("families.self.selfservice")).Put("/api/self-service/family-photo", server.HandleUploadSelfServiceFamilyPhoto)
		r.With(auth.RequirePermission("families.self.selfservice")).Delete("/api/self-service/family-photo", server.HandleDeleteSelfServiceFamilyPhoto)

		// Family Photos
		r.With(auth.RequireAnyPermission("contacts.all.read", "families.all.read", "families.self.selfservice")).Get("/api/families/{id}/photo", server.HandleGetFamilyPhoto)
		r.With(auth.RequirePermission("families.all.write")).Put("/api/families/{id}/photo", server.HandleUploadFamilyPhoto)
		r.With(auth.RequirePermission("families.all.write")).Delete("/api/families/{id}/photo", server.HandleDeleteFamilyPhoto)

		// Family & Child CRUD
		r.With(auth.RequirePermission("families.all.write")).Post("/api/families", server.HandleCreateFamily)
		r.With(auth.RequirePermission("families.all.write")).Put("/api/families/{id}/mentor", server.HandleUpdateFamilyMentor)
		r.With(auth.RequirePermission("families.all.write")).Put("/api/families/{id}/notes", server.HandleUpdateFamilyNotes)
		r.With(auth.RequirePermission("families.all.write")).Put("/api/families/{id}/family-type", server.HandleUpdateFamilyType)
		r.With(auth.RequirePermission("families.all.read")).Put("/api/families/{id}", server.HandleUpdateFamilyParents)
		r.With(auth.RequirePermission("families.all.read")).Post("/api/families/{id}/parents", server.HandleUpdateFamilyParents)
		r.With(auth.RequirePermission("families.all.read")).Put("/api/families/{id}/parents", server.HandleUpdateFamilyParents)
		r.With(auth.RequirePermission("families.all.write")).Delete("/api/families/{id}", server.HandleDeleteFamily)
		r.With(auth.RequirePermission("families.all.write")).Delete("/api/parents/{id}", server.HandleDeleteParent)

		// Contact Consents
		r.With(auth.RequirePermission("families.all.write")).Post("/api/contact-consents", server.HandleCreateContactConsent)
		r.With(auth.RequirePermission("families.all.write")).Put("/api/contact-consents/{id}", server.HandleUpdateContactConsent)
		r.With(auth.RequirePermission("families.all.write")).Delete("/api/contact-consents/{id}", server.HandleDeleteContactConsent)

		r.With(auth.RequirePermission("children.all.write")).Post("/api/families/{id}/children", server.HandleUpdateChild)
		r.With(auth.RequireAnyPermission("children.all.write", "allergies.children.write")).Put("/api/children/{id}", server.HandleUpdateChild)
		r.With(auth.RequirePermission("children.all.write")).Delete("/api/children/{id}", server.HandleDeleteChild)
		r.With(auth.RequirePermission("children.all.write")).Post("/api/children/{id}/group_changes", server.HandleCreateChildGroupChange)
		r.With(auth.RequirePermission("children.all.write")).Post("/api/children_group_changes", server.HandleCreateChildGroupChange)
		r.With(auth.RequirePermission("children.all.write")).Put("/api/children_group_changes/{id}", server.HandleUpdateChildGroupChange)
		r.With(auth.RequirePermission("children.all.write")).Delete("/api/children_group_changes/{id}", server.HandleDeleteChildGroupChange)

		// Hygieneamt & Hygiene Belehrung
		r.With(auth.RequirePermission("hygiene.infektionsschutz.self")).Get("/api/hygiene/my-status", server.HandleGetMyHygieneStatus)
		r.With(auth.RequirePermission("hygiene.infektionsschutz.self")).Post("/api/hygiene/certify", server.HandleCertifyHygieneInstruction)
		r.With(auth.RequireAnyPermission("hygiene.infektionsschutz.self", "hygiene.infektionsschutz.management", "hygiene.all.read", "hygiene.all.write")).Get("/api/hygiene/instruction-document", server.HandleGetActiveHygieneDocument)
		r.With(auth.RequireAnyPermission("hygiene.infektionsschutz.self", "hygiene.infektionsschutz.management", "hygiene.all.read", "hygiene.all.write")).Get("/api/hygiene/instruction-document/{id}", server.HandleGetHygieneDocumentByID)
		r.With(auth.RequireAnyPermission("hygiene.infektionsschutz.self", "hygiene.infektionsschutz.management", "hygiene.all.read", "hygiene.all.write")).Get("/api/hygiene/instruction-document/info", server.HandleGetActiveHygieneDocumentInfo)

		r.With(auth.RequireAnyPermission("hygiene.infektionsschutz.management", "hygiene.all.write")).Post("/api/hygiene/instruction-document", server.HandleUploadHygieneDocument)
		r.With(auth.RequireAnyPermission("hygiene.infektionsschutz.management", "hygiene.all.write")).Get("/api/hygiene/instruction-documents", server.HandleListHygieneDocuments)
		r.With(auth.RequireAnyPermission("hygiene.infektionsschutz.management", "hygiene.all.write")).Delete("/api/hygiene/instruction-document/{id}", server.HandleDeleteHygieneDocument)

		r.With(auth.RequireAnyPermission("hygiene.infektionsschutz.management", "hygiene.all.write")).Post("/api/hygiene-events", server.HandleCreateHygieneEvent)
		r.With(auth.RequireAnyPermission("hygiene.infektionsschutz.management", "hygiene.all.write")).Post("/api/parents/{id}/hygiene-events", server.HandleCreateHygieneEvent)
		r.With(auth.RequireAnyPermission("hygiene.infektionsschutz.management", "hygiene.all.write")).Put("/api/hygiene-events/{id}", server.HandleUpdateHygieneEvent)
		r.With(auth.RequireAnyPermission("hygiene.infektionsschutz.management", "hygiene.all.write")).Delete("/api/hygiene-events/{id}", server.HandleDeleteHygieneEvent)

		// TH Membership
		r.With(auth.RequirePermission("memberships.all.read")).Get("/api/members", server.HandleListMembers)
		r.With(auth.RequirePermission("memberships.all.write")).Post("/api/memberships", server.HandleCreateTHMembership)
		r.With(auth.RequirePermission("memberships.all.write")).Post("/api/parents/{id}/memberships", server.HandleCreateTHMembership)
		r.With(auth.RequirePermission("memberships.all.write")).Put("/api/memberships/{id}", server.HandleUpdateTHMembership)
		r.With(auth.RequirePermission("memberships.all.write")).Delete("/api/memberships/{id}", server.HandleDeleteTHMembership)

		// Employees CRUD
		r.With(auth.RequireAnyPermission("employees.all.read", "allergies.employees.read")).Get("/api/employees", server.HandleListEmployees)
		r.With(auth.RequirePermission("employees.all.write")).Post("/api/employees", server.HandleCreateEmployee)
		r.With(auth.RequireAnyPermission("employees.all.write", "allergies.employees.write")).Put("/api/employees/{id}", server.HandleUpdateEmployee)
		r.With(auth.RequirePermission("employees.all.write")).Delete("/api/employees/{id}", server.HandleDeleteEmployee)

		// Volunteer Absences CRUD & Settings
		r.With(auth.RequireAnyPermission("volunteers.absences.read", "dashboard.use")).Get("/api/volunteer-absences/settings", server.HandleGetVolunteerAbsenceSettings)
		r.With(auth.RequirePermission("volunteers.absences.write")).Put("/api/volunteer-absences/settings", server.HandleUpdateVolunteerAbsenceSettings)
		r.With(auth.RequirePermission("volunteers.absences.read")).Get("/api/volunteer-absences", server.HandleListVolunteerAbsences)
		r.With(auth.RequirePermission("volunteers.absences.write")).Post("/api/volunteer-absences", server.HandleCreateVolunteerAbsence)
		r.With(auth.RequirePermission("volunteers.absences.write")).Put("/api/volunteer-absences/{id}", server.HandleUpdateVolunteerAbsence)
		r.With(auth.RequirePermission("volunteers.absences.write")).Delete("/api/volunteer-absences/{id}", server.HandleDeleteVolunteerAbsence)

		// Calendar Events CRUD & Import
		r.With(auth.RequirePermission("events.all.read")).Get("/api/events", server.HandleListCalendarEvents)
		r.With(auth.RequirePermission("events.all.write")).Post("/api/events", server.HandleCreateCalendarEvent)
		r.With(auth.RequirePermission("events.all.import")).Post("/api/events/import", server.HandleImportCalendarEvents)
		r.With(auth.RequirePermission("events.all.write")).Put("/api/events/{id}", server.HandleUpdateCalendarEvent)
		r.With(auth.RequirePermission("events.all.write")).Delete("/api/events/{id}", server.HandleDeleteCalendarEvent)

		// Calendar (.ics) Sync Token Self-Service & Apple .mobileconfig Profile
		r.With(auth.RequirePermission("events.ics")).Get("/api/sync-tokens", server.HandleGetSyncToken)
		r.With(auth.RequirePermission("events.ics")).Post("/api/sync-tokens", server.HandleIssueSyncToken)
		r.With(auth.RequirePermission("events.ics")).Delete("/api/sync-tokens", server.HandleRevokeSyncToken)
		r.With(auth.RequirePermission("events.ics")).Get("/api/sync-tokens/mobileconfig", server.HandleDownloadSyncMobileConfig)
		r.With(auth.RequirePermission("events.ics")).Get("/api/sync/token", server.HandleGetSyncToken)
		r.With(auth.RequirePermission("events.ics")).Post("/api/sync/token", server.HandleIssueSyncToken)
		r.With(auth.RequirePermission("events.ics")).Delete("/api/sync/token", server.HandleRevokeSyncToken)
		r.With(auth.RequirePermission("events.ics")).Get("/api/sync/mobileconfig", server.HandleDownloadSyncMobileConfig)

		// Childcare Fees Calculation
		r.With(auth.RequirePermission("fees.self.read")).Post("/api/fees/calculate", server.HandleCalculateFees)

		// Weekly Meal Plan (Kochplan)
		r.With(auth.RequireAnyPermission("mealplan.view", "dashboard.use")).Get("/api/mealplan", server.HandleGetMealPlanDay)
		r.With(auth.RequireAnyPermission("mealplan.view", "dashboard.use")).Get("/api/mealplan/weekly.pdf", server.HandleMealPlanWeeklyPDF)
		r.With(auth.RequireAnyPermission("mealplan.view", "dashboard.use")).Post("/api/mealplan/weekly.pdf", server.HandleMealPlanWeeklyPDF)

		// Dashboard / Daily Brief & Allergies Summary
		r.With(auth.RequirePermission("dashboard.use")).Get("/api/dashboard/daily-brief", server.HandleGetDailyBrief)
		r.With(auth.RequireAnyPermission("dashboard.todos.manage", "dashboard.use")).Get("/api/dashboard/todos", server.HandleListDashboardTodos)
		r.With(auth.RequirePermission("dashboard.todos.manage")).Post("/api/dashboard/todos", server.HandleCreateDashboardTodo)
		r.With(auth.RequirePermission("dashboard.todos.manage")).Put("/api/dashboard/todos/{id}", server.HandleUpdateDashboardTodo)
		r.With(auth.RequirePermission("dashboard.todos.manage")).Delete("/api/dashboard/todos/{id}", server.HandleDeleteDashboardTodo)
		r.With(auth.RequirePermission("dashboard.use")).Post("/api/dashboard/tasks/{taskTypeId}/complete", server.HandleCompleteTask)
		r.With(auth.RequirePermission("dashboard.use")).Post("/api/dashboard/tasks/{taskTypeId}/uncomplete", server.HandleUncompleteTask)
		r.With(auth.RequirePermission("dashboard.use")).Delete("/api/dashboard/tasks/{taskTypeId}", server.HandleUncompleteTask)
		r.With(auth.RequirePermission("dashboard.use")).Post("/api/dashboard/feedback", server.HandleCreateFeedback)
		r.With(auth.RequireAnyPermission("users.all.manage", "activity.view")).Get("/api/admin/feedback", server.HandleListFeedback)
		r.With(auth.RequireAnyPermission("allergies.summary.read", "meal_allergens.read")).Get("/api/allergies/summary", server.HandleGetAllergiesSummary)
		r.With(auth.RequireAnyPermission("allergies.summary.read", "meal_allergens.read")).Get("/api/dashboard/allergies", server.HandleGetAllergiesSummary)

		// Meal Allergens (Essen/Allergene)
		r.With(auth.RequirePermission("meal_allergens.read")).Get("/api/meal-allergens", server.HandleListMealAllergens)
		r.With(auth.RequirePermission("meal_allergens.read")).Get("/api/meal-allergens/cooks", server.HandleListMealAllergenCooks)
		r.With(auth.RequirePermission("meal_allergens.read")).Get("/api/meal-allergens/history", server.HandleListMealAllergensHistory)
		r.With(auth.RequirePermission("meal_allergens.read")).Get("/api/meal-allergens/{date}", server.HandleGetMealAllergenDay)
		r.With(auth.RequirePermission("meal_allergens.write")).Put("/api/meal-allergens/{date}", server.HandleUpsertMealAllergens)
		r.With(auth.RequirePermission("meal_allergens.write")).Post("/api/meal-allergens/{date}/finalize", server.HandleFinalizeMealAllergens)

		// Roles and Permissions metadata
		r.Get("/api/permissions", server.HandleGetPermissions)
		r.Get("/api/roles", server.HandleListRoles)

		// Jobs Management
		r.With(auth.RequirePermission("jobs.all.read")).Get("/api/jobs", server.HandleListJobs)
		r.With(auth.RequirePermission("jobs.all.read")).Get("/api/jobs/people", server.HandleListJobPeople)
		r.With(auth.RequirePermission("jobs.all.write")).Post("/api/jobs", server.HandleCreateJob)
		r.With(auth.RequirePermission("jobs.all.write")).Put("/api/jobs/{id}", server.HandleUpdateJob)
		r.With(auth.RequirePermission("jobs.all.write")).Delete("/api/jobs/{id}", server.HandleDeleteJob)
		r.With(auth.RequirePermission("jobs.all.write")).Put("/api/jobs/{id}/assignees", server.HandleSetJobAssignees)
		r.With(auth.RequirePermission("job.role_assignment.write")).Put("/api/jobs/{id}/roles", server.HandleSetJobRoles)

		// Job Associations
		r.With(auth.RequireAnyPermission("families.all.write", "jobs.all.write")).Put("/api/parents/{id}/jobs", server.HandleSetParentJobs)
		r.With(auth.RequireAnyPermission("employees.all.write", "jobs.all.write")).Put("/api/employees/{id}/jobs", server.HandleSetEmployeeJobs)
		})
	})

	return r
}
