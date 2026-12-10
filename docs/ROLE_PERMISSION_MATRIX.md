# Matrica e lejeve sipas roleve (nga `src/hooks/useRolePermissions.ts`, 2026-12-06)

Kjo është ndërfaqja (UI). Siguria e vërtetë mbahet nga RLS në bazë dhe kontrollet në funksionet; kjo matricë nuk e zëvendëson atë.

| Leja | Owner (`super_admin`) | Pulse AI Admin (`admin`) | Controller (`controller`) | Worker (`worker`) | Moderator (`moderator`) | Business Admin (`business_owner`) | Business Manager (`business_manager`) | AI Agent (`agent`) | Freelancer (`freelancer`) | Partner (`partner`) | Ambassador (`ambassador`) | Support Agent (`support_agent`) | Staff (`staff`) | Accountant (`accountant`) | User (`user`) |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| canCreateAdmin | ✔ | ✔ |  |  |  |  |  |  |  |  |  |  |  |  |  |
| canCreateController | ✔ | ✔ |  |  |  |  |  |  |  |  |  |  |  |  |  |
| canCreateWorker | ✔ | ✔ |  |  |  |  |  |  |  |  |  |  |  |  |  |
| canRegisterBusiness | ✔ |  |  | ✔ |  | ✔ |  |  | ✔ | ✔ |  |  |  |  |  |
| canReviewBusinesses | ✔ | ✔ | ✔ |  | ✔ |  |  |  |  |  |  |  |  |  |  |
| canApprovePayouts | ✔ | ✔ |  |  |  |  |  |  |  |  |  |  |  |  |  |
| canManageCommissions | ✔ | ✔ |  |  |  |  |  |  |  |  |  |  |  |  |  |
| canAccessBilling | ✔ |  |  |  |  | ✔ |  |  |  | ✔ |  |  |  |  |  |
| canCreateReferralLinks | ✔ |  |  |  |  | ✔ |  |  |  | ✔ | ✔ |  |  |  |  |
| canViewAllWorkspaces | ✔ |  | ✔ |  |  |  |  |  |  |  |  |  |  |  |  |
| canSuspendUsers | ✔ | ✔ |  |  |  |  |  |  |  |  |  |  |  |  |  |
| canChangePlans | ✔ | ✔ |  |  |  |  |  |  |  |  |  |  |  |  |  |
| bypassSubscription | ✔ | ✔ |  |  |  |  |  |  |  |  |  |  |  |  |  |
| bypassFeatureGating | ✔ | ✔ |  |  |  |  |  |  |  |  |  |  |  |  |  |
| bypassUsageLimits | ✔ | ✔ |  |  |  |  |  |  |  |  |  |  |  |  |  |
| canConnectChannels | ✔ | ✔ |  |  |  | ✔ |  |  | ✔ |  | ✔ |  |  |  |  |
| canManageIntegrations | ✔ | ✔ |  |  |  | ✔ |  |  | ✔ |  |  |  |  |  |  |
| canManageTeam | ✔ | ✔ |  |  |  | ✔ | ✔ |  |  |  |  |  |  |  |  |
| canViewCRM | ✔ | ✔ |  |  |  | ✔ | ✔ | ✔ | ✔ |  |  |  |  |  |  |
| canManageCampaigns | ✔ | ✔ |  |  |  | ✔ | ✔ |  | ✔ |  |  |  |  |  |  |
| canRespondInbox | ✔ | ✔ |  |  | ✔ | ✔ | ✔ | ✔ | ✔ |  |  |  |  |  |  |
| canViewAnalytics | ✔ | ✔ | ✔ |  |  | ✔ | ✔ |  | ✔ | ✔ | ✔ |  |  |  |  |
| canConfigureAutomations | ✔ | ✔ |  |  |  | ✔ | ✔ |  | ✔ |  |  |  |  |  |  |
| canMonitorConnections | ✔ | ✔ | ✔ |  |  |  |  |  |  |  |  |  |  |  |  |
| canConnectOAuth | ✔ | ✔ |  |  |  | ✔ |  |  |  |  |  |  |  |  |  |
| canReconnectOAuth | ✔ | ✔ |  |  |  | ✔ |  |  |  |  |  |  |  |  |  |
| canDisconnectOAuth | ✔ | ✔ |  |  |  | ✔ |  |  |  |  |  |  |  |  |  |
| canTestConnections | ✔ | ✔ |  |  |  | ✔ |  |  | ✔ |  | ✔ |  |  |  |  |
| canManageProviderAccounts | ✔ | ✔ |  |  |  | ✔ |  |  |  |  |  |  |  |  |  |
| canConnectApiToken | ✔ | ✔ |  |  |  | ✔ |  |  | ✔ |  | ✔ |  |  |  |  |
| canManagePlatformProviders | ✔ | ✔ |  |  |  |  |  |  |  |  |  |  |  |  |  |
| canViewConnectionLogs | ✔ | ✔ |  |  |  | ✔ |  |  | ✔ |  |  |  |  |  |  |
| canRotateSecrets | ✔ | ✔ |  |  |  |  |  |  |  |  |  |  |  |  |  |
| canManageBusinessScopedIntegrations | ✔ | ✔ |  |  |  | ✔ |  |  | ✔ |  |  |  |  |  |  |
