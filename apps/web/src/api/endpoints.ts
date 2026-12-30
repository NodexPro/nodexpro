// Paths only. No logic.

/** Accounting Base journal — one screen, one aggregate, SQL-complete totals. */
export const ACCOUNTING_BASE = {
  entriesWorkspace: '/accounting-base/aggregates/entries-workspace',
} as const;

/** Work Engine aggregates and command surface (Stage 3D / 3E backend). */
export const WORK_ENGINE = {
  aggregateFoundation: '/work-engine/aggregates/foundation',
  aggregateQueue: '/work-engine/aggregates/queue',
  aggregateInvoicesTab: '/work-engine/aggregates/invoices-tab',
  aggregateInvoicesClientDocumentsByType: '/work-engine/aggregates/invoices-client-documents-by-type',
  aggregateInvoiceRetainerSetup: '/work-engine/aggregates/invoice-retainer-setup',
  aggregateClientsTab: '/work-engine/aggregates/clients-tab',
  commands: '/work-engine/commands',
  commandsInvoiceRetainer: '/work-engine/commands/invoice-retainer',
} as const;

export const AUTH = {
  register: '/auth/register',
  login: '/auth/login',
  logout: '/auth/logout',
  me: '/auth/me',
  session: '/auth/session',
  setActiveOrg: '/auth/me/active-organization',
  selectActiveOrgCommand: '/auth/commands/select_active_organization',
  setUiLanguageCommand: '/auth/commands/set_ui_language',
  setLocalizationPreferences: '/auth/commands/set_localization_preferences',
  requestAdditionalLoginEmail: '/auth/commands/request_additional_login_email',
  replaceAdditionalLoginEmail: '/auth/commands/replace_additional_login_email',
  resendAdditionalLoginEmail: '/auth/commands/resend_additional_login_email',
  removeAdditionalLoginEmail: '/auth/commands/remove_additional_login_email',
  verifyAdditionalLoginEmail: '/auth/commands/verify_additional_login_email',
  changePassword: '/auth/commands/change_password',
  requestPasswordReset: '/auth/commands/request_password_reset',
  mfaAggregate: '/auth/aggregates/mfa',
  mfaCommand: (command: string) => `/auth/commands/${encodeURIComponent(command)}`,
} as const;

/** Single aggregated payload for dashboard; requires X-Organization-Id. */
export const dashboardSummary = () => '/dashboard/summary';

/** Rich aggregated payload for dashboard UI; requires X-Organization-Id. */
export const dashboardOverview = () => '/dashboard/overview';

/** Authorized office fee-breakdown aggregate for the Dashboard modal. */
export const dashboardOfficeFeeBreakdown = () => '/dashboard/office-fee-breakdown';
export const dashboardOfficeClients = () => '/dashboard/office-clients';
export const dashboardOfficeTasks = () => '/dashboard/office-tasks';
export const dashboardOfficeReportingClients = () => '/dashboard/office-reporting-clients';

export const ORGS = '/organizations';
export const org = (id: string) => `/organizations/${id}`;
export const orgMembers = (id: string) => `/organizations/${id}/members`;
export const orgMembersInvite = (id: string) => `/organizations/${id}/members/invite`;
export const orgInvites = (id: string) => `/organizations/${id}/invites`;
export const orgInviteResend = (orgId: string, inviteId: string) => `/organizations/${orgId}/invites/${inviteId}/resend`;
export const orgInviteRevoke = (orgId: string, inviteId: string) => `/organizations/${orgId}/invites/${inviteId}/revoke`;
export const orgMember = (orgId: string, memberId: string) => `/organizations/${orgId}/members/${memberId}`;
export const orgMemberRole = (orgId: string, memberId: string) => `/organizations/${orgId}/members/${memberId}/role`;
export const inviteAccept = () => `/auth/invite/accept`;
export const orgRoles = (id: string) => `/organizations/${id}/roles`;
export const orgModules = (id: string) => `/modules/${id}/modules`;
export const orgModulesState = (id: string) => `/modules/${id}/modules/state`;
export const orgModuleActivate = (orgId: string, moduleId: string) => `/modules/${orgId}/modules/${moduleId}/activate`;
export const orgModuleDeactivate = (orgId: string, moduleId: string) => `/modules/${orgId}/modules/${moduleId}/deactivate`;
export const orgModuleSelectPlan = (orgId: string, moduleId: string) => `/modules/${orgId}/modules/${moduleId}/select-plan`;
export const orgModuleChangePlan = (orgId: string, moduleId: string) => `/modules/${orgId}/modules/${moduleId}/change-plan`;
export const orgSubscription = (id: string) => `/organizations/${id}/subscription`;
export const orgTrial = (id: string) => `/organizations/${id}/trial`;
export const orgLegalIdentity = (id: string) => `/organizations/${id}/legal-identity`;
export const orgOwnerIdentity = (id: string) => `/organizations/${id}/owner-identity`;
export const orgCompanyLegalIdentity = (id: string) => `/organizations/${id}/settings/company/legal-identity`;
export const orgSettings = (id: string) => `/organizations/${id}/settings`;
export const orgOfficePaymentsAggregate = (id: string) => `/organizations/${id}/aggregates/office-payments`;
export const orgOfficePaymentCommand = (id: string, command: string) =>
  `/organizations/${id}/commands/${encodeURIComponent(command)}`;
export const orgStaffSeatPurchaseCommand = (id: string, command: string) =>
  `/organizations/${id}/commands/${encodeURIComponent(command)}`;
export const orgBillingWorkspace = (id: string) => `/organizations/${id}/aggregates/billing-workspace`;
export const orgBillingModules = (id: string) => `/organizations/${id}/aggregates/billing-modules`;
export const orgBillingStaffLicenses = (id: string) => `/organizations/${id}/aggregates/billing-staff-licenses`;
export const orgBillingPlatformPayments = (id: string) => `/organizations/${id}/aggregates/billing-platform-payments`;
export const orgBillingClientProcessing = (id: string) => `/organizations/${id}/aggregates/billing-client-processing`;
export const orgBillingCommand = (id: string, command: string) =>
  `/organizations/${id}/commands/${encodeURIComponent(command)}`;
export const orgSettingsUpdateCommand = (id: string) => `/organizations/${id}/settings/commands/update_organization_settings`;
export const orgSettingsUploadOfficeLogoCommand = (id: string) =>
  `/organizations/${id}/settings/commands/upload_office_logo`;
export const orgSettingsRemoveOfficeLogoCommand = (id: string) =>
  `/organizations/${id}/settings/commands/remove_office_logo`;
export const orgCountrySettings = (id: string) => `/organizations/${id}/country-settings`;
export const orgSettingsFileOpen = (orgId: string, fileAssetId: string) =>
  `/organizations/${orgId}/settings/files/${fileAssetId}/open`;
/** Canonical secure file open (settings logo/signature; future: documents). Returns { url, expiresIn }. */
export const orgFileOpen = (orgId: string, fileAssetId: string) =>
  `/organizations/${orgId}/files/${fileAssetId}/open`;
export const orgAudit = (id: string) => `/organizations/${id}/audit`;
export const orgDriveAggregate = (id: string) => `/organizations/${id}/aggregates/drive`;
export const orgDriveInstaller = (id: string) => `/organizations/${id}/drive/installer`;
export const orgDriveDocumentContent = (orgId: string, documentId: string) =>
  `/organizations/${orgId}/drive/documents/${documentId}/content`;

export const orgClients = (orgId: string) => `/organizations/${orgId}/clients`;
export const orgClientsSearch = (orgId: string) => `/organizations/${orgId}/clients/search`;
export const orgClientsImportPreview = (orgId: string) => `/organizations/${orgId}/clients/import/preview`;
export const orgClientsImportCommand = (orgId: string) => `/organizations/${orgId}/clients/commands/import_clients`;
export const orgClientsImportReviewCommand = (orgId: string) =>
  `/organizations/${orgId}/clients/commands/review_client_import`;
export const orgClientsImportTemplateCsv = (orgId: string, locale: string) =>
  `/organizations/${orgId}/clients/import/template.csv?locale=${encodeURIComponent(locale)}`;
export const orgClientsImportTemplateXlsx = (orgId: string, locale: string) =>
  `/organizations/${orgId}/clients/import/template.xlsx?locale=${encodeURIComponent(locale)}`;
export const orgClientsImportExample = (orgId: string, locale: string) =>
  `/organizations/${orgId}/clients/import/example?locale=${encodeURIComponent(locale)}`;
export const orgClientsExport = (orgId: string) => `/organizations/${orgId}/clients/export`;
export const orgClientsBulkMarkActive = (orgId: string) => `/organizations/${orgId}/clients/bulk/mark-active`;
export const orgClientsBulkMarkInactive = (orgId: string) => `/organizations/${orgId}/clients/bulk/mark-inactive`;
export const orgClientsBulkArchive = (orgId: string) => `/organizations/${orgId}/clients/bulk/archive`;
export const orgClientsBulkRestore = (orgId: string) => `/organizations/${orgId}/clients/bulk/restore`;
export const orgClientsBulkExport = (orgId: string) => `/organizations/${orgId}/clients/bulk/export`;
export const orgClient = (orgId: string, clientId: string) => `/organizations/${orgId}/clients/${clientId}`;
export const orgClientFull = (orgId: string, clientId: string) => `/organizations/${orgId}/clients/${clientId}/full`;
export const orgClientUpdateCommand = (orgId: string, clientId: string) =>
  `/organizations/${orgId}/clients/${clientId}/commands/update_client`;
export const orgClientAddContactCommand = (orgId: string, clientId: string) =>
  `/organizations/${orgId}/clients/${clientId}/commands/add_contact`;
export const orgClientUpdateContactCommand = (orgId: string, clientId: string, contactId: string) =>
  `/organizations/${orgId}/clients/${clientId}/contacts/${contactId}/commands/update_contact`;
export const orgClientDeleteContactCommand = (orgId: string, clientId: string, contactId: string) =>
  `/organizations/${orgId}/clients/${clientId}/contacts/${contactId}/commands/delete_contact`;
export const orgClientAddNoteCommand = (orgId: string, clientId: string) =>
  `/organizations/${orgId}/clients/${clientId}/commands/add_note`;
export const orgClientUpdateNoteCommand = (orgId: string, clientId: string, noteId: string) =>
  `/organizations/${orgId}/clients/${clientId}/notes/${noteId}/commands/update_note`;
export const orgClientDeleteNoteCommand = (orgId: string, clientId: string, noteId: string) =>
  `/organizations/${orgId}/clients/${clientId}/notes/${noteId}/commands/delete_note`;
export const orgClientContacts = (orgId: string, clientId: string) => `/organizations/${orgId}/clients/${clientId}/contacts`;
export const orgClientContact = (orgId: string, clientId: string, contactId: string) =>
  `/organizations/${orgId}/clients/${clientId}/contacts/${contactId}`;
export const orgClientNotes = (orgId: string, clientId: string) => `/organizations/${orgId}/clients/${clientId}/notes`;
export const orgClientNote = (orgId: string, clientId: string, noteId: string) => `/organizations/${orgId}/clients/${clientId}/notes/${noteId}`;
export const orgClientRestore = (orgId: string, clientId: string) => `/organizations/${orgId}/clients/${clientId}/restore`;
export const orgClientTags = (orgId: string, clientId: string) => `/organizations/${orgId}/clients/${clientId}/tags`;
export const orgClientTimeline = (orgId: string, clientId: string) => `/organizations/${orgId}/clients/${clientId}/timeline`;
export const orgClientFiles = (orgId: string, clientId: string) => `/organizations/${orgId}/clients/${clientId}/files`;
export const orgClientFileOpen = (orgId: string, clientId: string, fileAssetId: string) =>
  `/organizations/${orgId}/clients/${clientId}/files/${fileAssetId}/open`;
export const orgClientFileRemove = (orgId: string, clientId: string, fileAssetId: string) =>
  `/organizations/${orgId}/clients/${clientId}/files/${fileAssetId}`;
export const orgTags = (orgId: string) => `/organizations/${orgId}/tags`;

export const orgDocuments = (orgId: string) => `/organizations/${orgId}/documents`;
export const orgSmartArchive = (orgId: string, params?: URLSearchParams) =>
  `/organizations/${orgId}/documents/smart-archive${params && [...params.keys()].length ? `?${params.toString()}` : ''}`;
export const orgDocumentsForClient = (orgId: string, clientId: string) => `/organizations/${orgId}/documents?linkedToClientId=${clientId}`;
export const orgDocumentsUpload = (orgId: string) => `/organizations/${orgId}/documents/upload`;
export const orgDocumentDirectUploadBegin = (orgId: string) =>
  `/organizations/${orgId}/documents/commands/begin_document_direct_upload`;
export const orgDocumentDirectUploadComplete = (orgId: string) =>
  `/organizations/${orgId}/documents/commands/complete_document_direct_upload`;
export const orgDocumentRestoreVersionCommand = (orgId: string, documentId: string) =>
  `/organizations/${orgId}/documents/${documentId}/commands/restore_document_version`;
export const orgDocument = (orgId: string, documentId: string) => `/organizations/${orgId}/documents/${documentId}`;
export const orgDocumentUpdateCommand = (orgId: string, documentId: string) =>
  `/organizations/${orgId}/documents/${documentId}/commands/update_document`;
export const orgDocumentFull = (orgId: string, documentId: string) => `/organizations/${orgId}/documents/${documentId}?full=true`;
export const orgDocumentVersions = (orgId: string, documentId: string) => `/organizations/${orgId}/documents/${documentId}/versions`;
export const orgDocumentOpen = (orgId: string, documentId: string) => `/organizations/${orgId}/documents/${documentId}/open`;
export const orgDocumentLinks = (orgId: string, documentId: string) => `/organizations/${orgId}/documents/${documentId}/links`;
export const orgDocumentActivity = (orgId: string, documentId: string) => `/organizations/${orgId}/documents/${documentId}/activity`;

export const MODULES = '/modules';

// Module 1: client-operations
export const moduleClientOperationsRegistry = (params?: {
  q?: string | null;
  sort_by?: string | null;
  sort_dir?: 'asc' | 'desc' | null;
  operational_period_key?: string | null;
  filter_operational_reporting?: string | null;
  filter_material?: string | null;
  filter_payroll?: string | null;
  filter_reporting_type?: string | null;
  filter_business_type?: string | null;
  filter_handler?: string | null;
  filter_reporting_kpi?: string | null;
  annual_kpi_tax_year?: number | string | null;
}) => {
  const sp = new URLSearchParams();
  if (params?.q?.trim()) sp.set('q', params.q.trim());
  if (params?.sort_by?.trim()) sp.set('sort_by', params.sort_by.trim());
  if (params?.sort_dir === 'asc' || params?.sort_dir === 'desc') sp.set('sort_dir', params.sort_dir);
  if (params?.operational_period_key?.trim()) {
    sp.set('operational_period_key', params.operational_period_key.trim());
  }
  if (params?.filter_operational_reporting?.trim()) {
    sp.set('filter_operational_reporting', params.filter_operational_reporting.trim());
  }
  if (params?.filter_material?.trim()) sp.set('filter_material', params.filter_material.trim());
  if (params?.filter_payroll?.trim()) sp.set('filter_payroll', params.filter_payroll.trim());
  if (params?.filter_reporting_type?.trim()) {
    sp.set('filter_reporting_type', params.filter_reporting_type.trim());
  }
  if (params?.filter_business_type?.trim()) {
    sp.set('filter_business_type', params.filter_business_type.trim());
  }
  if (params?.filter_handler?.trim()) sp.set('filter_handler', params.filter_handler.trim());
  if (params?.filter_reporting_kpi?.trim()) {
    sp.set('filter_reporting_kpi', params.filter_reporting_kpi.trim());
  }
  if (params?.annual_kpi_tax_year != null && String(params.annual_kpi_tax_year).trim()) {
    sp.set('annual_kpi_tax_year', String(params.annual_kpi_tax_year).trim());
  }
  const qs = sp.toString();
  return qs ? `/m/client-operations/registry?${qs}` : '/m/client-operations/registry';
};
export const moduleClientOperationsRegistryCommands = () => '/m/client-operations/registry/commands';
export const moduleClientOperationsPrintableReport = (params: {
  report_type: 'annual_to_handle' | 'capital_to_handle' | 'submitted';
  operational_period_key?: string | null;
  workspace_scope?: string | null;
  workspace_subject_user_id?: string | null;
}) => {
  const sp = new URLSearchParams();
  sp.set('report_type', params.report_type);
  if (params.operational_period_key?.trim()) {
    sp.set('operational_period_key', params.operational_period_key.trim());
  }
  if (params.workspace_scope?.trim()) sp.set('workspace_scope', params.workspace_scope.trim());
  if (params.workspace_subject_user_id?.trim()) {
    sp.set('workspace_subject_user_id', params.workspace_subject_user_id.trim());
  }
  return `/m/client-operations/registry/printable-report?${sp.toString()}`;
};
export const moduleClientOperationsRegistryClientSearch = (params?: {
  q?: string | null;
  workspace_scope?: string | null;
  workspace_subject_user_id?: string | null;
}) => {
  const sp = new URLSearchParams();
  if (params?.q?.trim()) sp.set('q', params.q.trim());
  if (params?.workspace_scope?.trim()) sp.set('workspace_scope', params.workspace_scope.trim());
  if (params?.workspace_subject_user_id?.trim()) {
    sp.set('workspace_subject_user_id', params.workspace_subject_user_id.trim());
  }
  const qs = sp.toString();
  return qs
    ? `/m/client-operations/registry/client-search?${qs}`
    : '/m/client-operations/registry/client-search';
};
/** GET אגרגט תיק; `fees_price_chart_view=all` — גרף מחירים מלא (ברירת מחדל בשרת: last_15) */
export function moduleClientOperationsCase(
  clientId: string,
  opts?: { fees_price_chart_view?: 'last_15' | 'all'; operational_period_key?: string | null }
): string {
  const base = `/m/client-operations/clients/${clientId}`;
  const sp = new URLSearchParams();
  if (opts?.fees_price_chart_view === 'all') sp.set('fees_price_chart_view', 'all');
  const period = String(opts?.operational_period_key ?? '').trim();
  if (period) sp.set('operational_period_key', period);
  const qs = sp.toString();
  return qs ? `${base}?${qs}` : base;
}
/** GET compact client-name Quick Profile aggregate (not the full client case). */
export const moduleClientOperationsClientQuickProfile = (clientId: string) =>
  `/m/client-operations/clients/${clientId}/quick-profile`;
export const moduleClientOperationsUpdateClientProfile = (clientId: string) =>
  `/m/client-operations/clients/${clientId}/profile/commands/update_profile`;
export const moduleClientOperationsUpdateClientOfficeStatus = (clientId: string) =>
  `/m/client-operations/clients/${clientId}/profile/commands/update_client_office_status`;
export const moduleClientOperationsFeesCommands = (clientId: string) =>
  `/m/client-operations/clients/${clientId}/fees/commands`;
export const moduleClientOperationsPayrollCommands = (clientId: string) =>
  `/m/client-operations/clients/${clientId}/payroll/commands`;
export const moduleClientOperationsAnnualCommands = (clientId: string) =>
  `/m/client-operations/clients/${clientId}/annual/commands`;
export const moduleClientOperationsAnnualUpload = (clientId: string) =>
  `/m/client-operations/clients/${clientId}/annual/upload`;
export const moduleClientOperationsAnnualFileOpen = (clientId: string, fileAssetId: string) =>
  `/m/client-operations/clients/${clientId}/annual/files/${fileAssetId}/open`;

export const moduleClientOperationsDocumentsCommands = (clientId: string) =>
  `/m/client-operations/clients/${clientId}/documents/commands`;
export const moduleClientOperationsObligationsCommands = (clientId: string) =>
  `/m/client-operations/clients/${clientId}/obligations/commands`;
export const moduleClientOperationsDocumentsUpload = (clientId: string) =>
  `/m/client-operations/clients/${clientId}/documents/upload`;
export const moduleClientOperationsDocumentsFileOpen = (clientId: string, fileAssetId: string) =>
  `/m/client-operations/clients/${clientId}/documents/files/${fileAssetId}/open`;
export const moduleClientOperationsHistoryCommands = (clientId: string) =>
  `/m/client-operations/clients/${clientId}/history/commands`;
export const moduleClientOperationsHistoryExport = (clientId: string) =>
  `/m/client-operations/clients/${clientId}/history/export`;
export const moduleClientOperationsNoteTypes = () => '/m/client-operations/note-types';
export const moduleClientOperationsOperationalNotes = (clientId: string) =>
  `/m/client-operations/clients/${clientId}/operational-notes`;
export const moduleClientOperationsCreateNote = (clientId: string) =>
  `/m/client-operations/clients/${clientId}/operational-notes/commands/create_note`;
export const moduleClientOperationsOperationalNote = (clientId: string, noteId: string) =>
  `/m/client-operations/clients/${clientId}/operational-notes/${noteId}/commands/update_note`;
export const moduleClientOperationsDeleteNote = (clientId: string, noteId: string) =>
  `/m/client-operations/clients/${clientId}/operational-notes/${noteId}/commands/delete_note`;
export const moduleClientOperationsRemindersDue = () => '/m/client-operations/reminders/due';
export const moduleClientOperationsTaxSettings = (clientId: string) =>
  `/m/client-operations/clients/${clientId}/tax-settings`;
export const moduleClientOperationsTaxSettingsCommandUpdate = (clientId: string) =>
  `/m/client-operations/clients/${clientId}/tax-settings/commands/update_tax_settings`;
/** POST { type: TaxTabCommandType, payload, fees_price_chart_view? } → full ClientOperationsCaseResponse */
export const moduleClientOperationsTaxCommands = (clientId: string) =>
  `/m/client-operations/clients/${clientId}/tax/commands`;
/** POST { type, secret_kind: card_number|expiry } — requires active SMS-verified session */
export const moduleClientOperationsTaxSettingsRevealPaymentSecret = (clientId: string) =>
  `/m/client-operations/clients/${clientId}/tax-settings/reveal-payment-secret`;
export const moduleClientOperationsTaxSettingsPaymentCardRequestCode = (clientId: string) =>
  `/m/client-operations/clients/${clientId}/tax-settings/payment-card/request-code`;
export const moduleClientOperationsTaxSettingsPaymentCardVerifyCode = (clientId: string) =>
  `/m/client-operations/clients/${clientId}/tax-settings/payment-card/verify-code`;

/** POST { type: save_accounting_*_block | save_accounting_business_profile | *_vehicle_fleet_* | *_expense_management_custom_field, payload, fees_price_chart_view? } → full ClientOperationsCaseResponse */
export const moduleClientOperationsAccountingCommands = (clientId: string) =>
  `/m/client-operations/clients/${clientId}/accounting/commands`;

export const moduleClientOperationsAccountingGeneral = (clientId: string) =>
  `/m/client-operations/clients/${clientId}/accounting/general/commands/update_accounting_general`;
export const moduleClientOperationsAccountingVehicles = (clientId: string) =>
  `/m/client-operations/clients/${clientId}/accounting/vehicles/commands/replace_accounting_vehicles`;

export const moduleClientOperationsAccountingBusinessProfile = (clientId: string) =>
  `/m/client-operations/clients/${clientId}/accounting/business-profile/commands/save_business_profile`;

export const moduleClientOperationsAccountingSettingsTab = (clientId: string) =>
  `/m/client-operations/clients/${clientId}/accounting-settings/tab`;
export const moduleClientOperationsAccountingSettingsBlockModal = (clientId: string, blockKey: string) =>
  `/m/client-operations/clients/${clientId}/accounting-settings/blocks/${blockKey}/modal`;
export const moduleClientOperationsAccountingRevealSoftwareSecret = (clientId: string) =>
  `/m/client-operations/clients/${clientId}/accounting-settings/reveal-software-secret`;
export const moduleClientOperationsAccountingSettingsBlockSave = (clientId: string, blockKey: string) =>
  `/m/client-operations/clients/${clientId}/accounting-settings/blocks/${blockKey}/commands/save_block`;
export const moduleClientOperationsAccountingSettingsBlockNormalizeDraft = (clientId: string, blockKey: string) =>
  `/m/client-operations/clients/${clientId}/accounting-settings/blocks/${blockKey}/normalize-draft`;
export const moduleClientOperationsAccountingSettingsModalVisibility = (clientId: string, blockKey: string) =>
  `/m/client-operations/clients/${clientId}/accounting-settings/blocks/${blockKey}/modal-visibility`;

export const moduleClientOperationsAccountingSettingsExpenseMgmtCustomFields = (clientId: string) =>
  `/m/client-operations/clients/${clientId}/accounting-settings/blocks/expense_management/custom-fields`;

export const moduleClientOperationsAccountingSettingsExpenseMgmtCustomField = (clientId: string, fieldId: string) =>
  `/m/client-operations/clients/${clientId}/accounting-settings/blocks/expense_management/custom-fields/${fieldId}`;

/** POST body: file upload fields; response includes file ids + `client_operations_case` (full workspace aggregate). Query: fees_price_chart_view */
export const moduleClientOperationsAccountingVehicleFleetUpload = (clientId: string) =>
  `/m/client-operations/clients/${clientId}/accounting-settings/vehicle-fleet/upload`;

export const moduleClientOperationsAccountingVehicleFleetFileOpen = (clientId: string, fileAssetId: string) =>
  `/m/client-operations/clients/${clientId}/accounting-settings/vehicle-fleet/files/${fileAssetId}/open`;

export const moduleClientOperationsVehicleFleetItemModal = (clientId: string, vehicleId?: string | null) => {
  const q = vehicleId ? `?vehicle_id=${encodeURIComponent(vehicleId)}` : '';
  return `/m/client-operations/clients/${clientId}/accounting-settings/vehicle-fleet/item-modal${q}`;
};

export const moduleClientOperationsVehicleFleetItemModalVisibility = (clientId: string) =>
  `/m/client-operations/clients/${clientId}/accounting-settings/vehicle-fleet/item-modal-visibility`;

export const moduleClientOperationsVehicleFleetItems = (clientId: string) =>
  `/m/client-operations/clients/${clientId}/accounting-settings/vehicle-fleet/items`;

export const moduleClientOperationsVehicleFleetItem = (clientId: string, vehicleId: string) =>
  `/m/client-operations/clients/${clientId}/accounting-settings/vehicle-fleet/items/${vehicleId}/commands/update_vehicle_fleet_item`;

// DocFlow (office/client aggregates + commands)
export const docflowClientTabAggregate = (clientId: string, selectedThreadId?: string | null) =>
  `/docflow/aggregates/client-tab?client_id=${encodeURIComponent(clientId)}${
    selectedThreadId ? `&selected_thread_id=${encodeURIComponent(selectedThreadId)}` : ''
  }`;
export const docflowOfficeCommands = '/docflow/commands';
export const docflowIssueInviteDeliveryCommand = '/docflow/commands/issue-invite-delivery';
export const docflowOfficeUploadFile = '/docflow/files/upload';
/** GET signed URL for office user; requires client_id scope matching messenger selection. */
export const docflowOfficeFileOpen = (fileAssetId: string, clientId: string) =>
  `/docflow/files/${encodeURIComponent(fileAssetId)}/open?client_id=${encodeURIComponent(clientId)}`;
/** Office review UI: single aggregate (catalog + optional loaded run). */
export const docflowCommunicationRuleRunReviewAggregate = (params: { ruleRunId?: string | null; runDate: string }) => {
  const qs = new URLSearchParams();
  if (params.ruleRunId) qs.set('rule_run_id', params.ruleRunId);
  qs.set('run_date', params.runDate);
  return `/docflow/aggregates/communication-rule-run-review?${qs.toString()}`;
};
export const docflowInvitesManagementAggregate = (params?: {
  page?: number;
  pageSize?: number;
  searchClient?: string;
  inviteStatus?: string;
}) => {
  const qs = new URLSearchParams();
  if (params?.page) qs.set('page', String(params.page));
  if (params?.pageSize) qs.set('page_size', String(params.pageSize));
  if (params?.searchClient) qs.set('search_client', params.searchClient);
  if (params?.inviteStatus) qs.set('invite_status', params.inviteStatus);
  const suffix = qs.toString();
  return `/docflow/aggregates/invites-management${suffix ? `?${suffix}` : ''}`;
};

export const docflowOfficeInboxAggregate = (params?: {
  page?: number;
  pageSize?: number;
  searchClient?: string;
  selectedClientId?: string;
  selectedThreadId?: string;
}) => {
  const qs = new URLSearchParams();
  if (params?.page) qs.set('page', String(params.page));
  if (params?.pageSize) qs.set('page_size', String(params.pageSize));
  if (params?.searchClient) qs.set('search_client', params.searchClient);
  if (params?.selectedClientId) qs.set('selected_client_id', params.selectedClientId);
  if (params?.selectedThreadId) qs.set('selected_thread_id', params.selectedThreadId);
  const suffix = qs.toString();
  return `/docflow/aggregates/office-inbox${suffix ? `?${suffix}` : ''}`;
};

/** Single aggregate for office DocFlow messenger (inbox list + thread context). */
export const docflowOfficeMessengerAggregate = (params?: {
  page?: number;
  pageSize?: number;
  searchClient?: string;
  clientId?: string;
  threadId?: string;
}) => {
  const qs = new URLSearchParams();
  if (params?.page) qs.set('page', String(params.page));
  if (params?.pageSize) qs.set('page_size', String(params.pageSize));
  if (params?.searchClient) qs.set('search_client', params.searchClient);
  if (params?.clientId) qs.set('client_id', params.clientId);
  if (params?.threadId) qs.set('thread_id', params.threadId);
  const suffix = qs.toString();
  return `/docflow/aggregates/office-messenger${suffix ? `?${suffix}` : ''}`;
};

export const docflowClientContextAggregate = (clientId: string, selectedThreadId?: string | null) =>
  `/docflow/aggregates/client-context?client_id=${encodeURIComponent(clientId)}${
    selectedThreadId ? `&selected_thread_id=${encodeURIComponent(selectedThreadId)}` : ''
  }`;

export const docflowClientThreadContextAggregate = (clientId: string, threadId?: string | null) =>
  `/docflow/aggregates/client-thread-context?client_id=${encodeURIComponent(clientId)}${
    threadId ? `&thread_id=${encodeURIComponent(threadId)}` : ''
  }`;

/** Floating widget: auth + org only (trial-expired orgs get locked aggregate). */
export const docflowFloatingWidgetAggregate = '/docflow/aggregates/floating-widget';

export function docflowOfficeTaskCenterAggregate(params?: {
  page?: number;
  page_size?: number;
  search?: string | null;
  module?: string | null;
  thread_type?: string | null;
  thread_status?: string | null;
  assigned_filter?: string | null;
  unread_only?: boolean;
  overdue_only?: boolean;
  due_from?: string | null;
  due_to?: string | null;
  draft_rule_filter?: string | null;
}): string {
  if (!params) return '/docflow/aggregates/office-task-center';
  const q = new URLSearchParams();
  if (params.page != null) q.set('page', String(params.page));
  if (params.page_size != null) q.set('page_size', String(params.page_size));
  if (params.search) q.set('search', params.search);
  if (params.module) q.set('module', params.module);
  if (params.thread_type) q.set('thread_type', params.thread_type);
  if (params.thread_status) q.set('thread_status', params.thread_status);
  if (params.assigned_filter) q.set('assigned_filter', params.assigned_filter);
  if (params.unread_only) q.set('unread_only', '1');
  if (params.overdue_only) q.set('overdue_only', '1');
  if (params.due_from) q.set('due_from', params.due_from);
  if (params.due_to) q.set('due_to', params.due_to);
  if (params.draft_rule_filter) q.set('draft_rule_filter', params.draft_rule_filter);
  const s = q.toString();
  return s ? `/docflow/aggregates/office-task-center?${s}` : '/docflow/aggregates/office-task-center';
}

export const docflowStartOfficeThreadForClient = '/docflow/commands/start-office-thread-for-client';

/** Client DocFlow portal (no office org header; session via `X-Client-Portal-Session`). */
export const docflowPortalAcceptInvitation = '/docflow/portal/commands/accept-invitation';
export const docflowPortalUploadFile = '/docflow/portal/files/upload';
export const docflowPortalInboxAggregate = (selectedThreadId?: string | null) =>
  `/docflow/portal/aggregates/client-portal-inbox${
    selectedThreadId ? `?selected_thread_id=${encodeURIComponent(selectedThreadId)}` : ''
  }`;
export const docflowPortalStartClientThread = '/docflow/portal/commands/start-client-thread';
export const docflowPortalSendClientMessage = '/docflow/portal/commands/send-client-message';
export const docflowPortalSendClientMessageWithAttachment = '/docflow/portal/commands/send-client-message-with-attachment';
export const docflowPortalAttachFileToClientMessage = '/docflow/portal/commands/attach-file-to-client-message';
export const docflowPortalRemoveMessageAttachment = '/docflow/portal/commands/remove-message-attachment';
export const docflowPortalMarkThreadReadByClient = '/docflow/portal/commands/mark-thread-read-by-client';
export const docflowPortalFileOpen = (fileAssetId: string) =>
  `/docflow/portal/files/${encodeURIComponent(fileAssetId)}/open`;

// Platform owner Country Pack API (owner-only, not tenant workspace)
/** Income module (INC-7) — aggregate + commands only. */
export const INCOME = {
  workspaceContextAggregate: '/income/aggregates/workspace-context',
  workspaceAggregate: '/income/aggregates/workspace',
  clientIncomeLedgerCardAggregate: '/income/aggregates/client-income-ledger-card',
  documentEmailHistoryAggregate: '/income/aggregates/document-email-history',
  representedClientEmailHistoryAggregate: '/income/aggregates/represented-client-email-history',
  documentDocflowSendAggregate: '/income/aggregates/document-docflow-send',
  issuedDocumentViewAggregate: '/income/aggregates/issued-document-view',
  commands: '/income/commands',
  documentDownload: (documentId: string) => `/income/documents/${encodeURIComponent(documentId)}/download`,
} as const;

export const OWNER = {
  /** Backend read model: current session may access platform-owner APIs */
  session: '/owner/session',
  passwordRecoveryRequest: '/owner/password-recovery/request',
  passwordRecoveryVerify: '/owner/password-recovery/verify',
  passwordRecoveryComplete: '/owner/password-recovery/complete',
  /** Single aggregate for Platform Owner Legal Control screen */
  legalControl: '/owner/legal-control',
  taxes: '/owner/taxes',
  securityEvents: '/owner/aggregates/security-events',
  deliverSecurityTestAlert: '/owner/commands/deliver_security_test_alert',
  releaseSecurityContainment: '/owner/commands/release_security_containment',
  clearSecurityJournal: '/owner/commands/clear_security_journal',
  activatePlatformOwnerMfa: '/owner/commands/activate_platform_owner_mfa',
  verifyPlatformOwnerMfaRecovery: '/owner/commands/verify_platform_owner_mfa_recovery',
  countryPacks: '/owner/country-packs',
  legalValues: '/owner/legal-values',
  pricing: '/owner/pricing',
  modules: '/owner/modules',
  moduleDetail: (moduleCode: string) => `/owner/modules/${encodeURIComponent(moduleCode)}`,
  emailProviderConfig: () => '/owner/email-provider-config',
  currencies: '/owner/currencies',
  languages: '/owner/languages',
  payments: '/owner/payments',
  systemHealth: '/owner/system-health',
  backupRecovery: '/owner/backup-recovery',
  command: '/owner/command',
  countrySettings: (organizationId: string) => `/owner/country-settings/${organizationId}`,
  countryDiagnostics: (organizationId: string) => `/owner/country-diagnostics/${organizationId}`,
  activeRulesetContext: (organizationId: string, date?: string) =>
    `/owner/active-ruleset-context/${organizationId}${date ? `?date=${encodeURIComponent(date)}` : ''}`,
} as const;
