import { supabaseAdmin } from '../../db/client.js';
import { recordRequestOperationMeta } from '../../shared/request-timing.js';
import { AppError, badRequest, conflict, forbidden } from '../../shared/errors.js';
import { PUBLIC_DATABASE_ERROR_MESSAGE } from '../../shared/supabase-errors.js';
import { parseIsoDateOnly } from '../../shared/business-time.js';
import { AUDIT_ACTIONS, writeAudit } from '../../shared/audit-events.js';
import { buildNotesCellDisplayHe, listOperationalNoteTypes, loadNotesAggregatesByClient } from './client-operations-notes.service.js';
import { computeNationalInsuranceDeductionsRegistryDisplayHe, getClientTaxSettings, syncVatPaturForOsekPaturBusinessType, } from './client-tax-settings.service.js';
import { buildTaxTabWorkspaceReadModel, } from './client-tax-tab-read-model.service.js';
import { getClientBusinessProfileSection } from './client-business-profile.service.js';
import { getAccountingSettingsTabReadModel } from './client-accounting-tab.service.js';
import { getFeesTabReadModel, } from './client-fees-tab.service.js';
import { getPayrollTabReadModel } from './client-payroll-tab.service.js';
import { getAnnualTabReadModel, } from './client-annual-report-tab.service.js';
import { getClientDocumentsTabReadModel } from './client-documents-tab.service.js';
import { loadClientOperationsFilingEvidenceByClient } from './client-operations-filing-evidence.service.js';
import { getClientHistoryTabReadModel, } from './client-history-tab.service.js';
import { getClientObligationsTabReadModel, getClientTasksTabReadModel, } from './client-obligations-tasks-core.service.js';
import { formatNationalInsuranceRegistryDisplayHe } from './national-insurance-registry.js';
import { buildClientNeedingSetup, buildClientsNeedingSetupAggregate, clientReportingSetupGaps, } from './client-operations-reporting-setup-gaps.pure.js';
import { computeVatRegistryColumnDisplayHe } from './vat-divuach.js';
import { vatDueDisplayHeFromCalendarDueMap } from './client-operations-reporting-due.pure.js';
import { applyRegistryQueryToRows, buildCustomColumnsCapability, buildClientOperationsToolbarCapabilities, buildRegistryRowCells, buildRegistryRowCellLabelKeys, CLIENT_OPERATIONS_REGISTRY_COLUMNS, clampClientOperationsCustomColumnWidth, formatAssignedFileEmployeesDisplay, formatIncomeTaxAdvanceRegistryFrequencyDisplayHe, planClientOperationsUserSlotKeysToCreate, resolvePcnRegistryCell, } from './client-operations-registry-presentation.pure.js';
import { buildUserColumnsPeriodAggregateExtras, loadActiveCustomColumnsExtended, loadPeriodCustomColumnValues, } from './client-operations-user-columns-periods.service.js';
import { mergeUserCustomCellsIntoRowPeriodAware } from './client-operations-user-columns-periods.pure.js';
import { buildManualStatusCapabilitiesForRow, countMaterialOperationalSquares, countNiDeductionsOperationalSquares, loadManualCellStatusesForPeriod, manualStatusPaintModesForAggregate, } from './client-operations-cell-manual-status.service.js';
import { mergeSelectedPeriodIntoAvailablePeriods, isClientOperationsManualStatusPaintableColumnKey } from './client-operations-cell-manual-status.pure.js';
import { loadClientOperationsCellPresentationsForUser } from './client-operations-cell-presentation.service.js';
import { loadClientOperationsUserSheetLayoutForUser, loadOrganizationClientsAddedGeneration, } from './client-operations-user-sheet-layout.service.js';
import { listKnownOperationalPeriodKeys, loadPeriodApplicabilitySnapshots, loadPeriodMaterialFacts, loadIncomeTaxDeductionsPeriodReported, loadPayrollPeriodWorkflowState, resolveRegistryOperationalPeriodKey, } from './client-operations-operational-period.service.js';
import { buildClientOperationsWorkYearChrome, previousIncompletePeriodKeys, yearTabPeriodKeysForSelectedPeriod, } from './client-operations-work-year.pure.js';
import { loadOfficeWorkStartPeriodKey } from './client-operations-work-year.service.js';
import { buildAvailablePeriodSheets, buildHistoricalSheetColumns, buildWorkStartDataProtection, emptyHistoricalSheetAggregate, resolveClientOperationsPeriodSheetKind, } from './client-operations-historical-sheet.pure.js';
import { listProtectedWorkingPeriodKeys, loadClientOperationsHistoricalSheet, } from './client-operations-historical-sheet.service.js';
import { buildAvailableOperationalPeriods, buildIncomeTaxDeductionsRegistryCell, buildMaterialCells, clientExistsInOperationalPeriod, mapOperationalPeriodKeyToPayrollPeriodKey, resolveDefaultOperationalPeriodKey, resolveIncomeTaxAdvanceMaterialForPeriod, resolveMaterialBroughtForPeriod, resolvePayrollMaterialForPeriod, resolveRegistryObligationSemantics, shouldIncludeArchivedClientInOperationalPeriodRegistry, shouldEmitOperationalPeriodRegistryRow, } from './client-operations-operational-period.pure.js';
import { formatOperationalDateDisplayHe, resolveAnnualReportTaxYearForOperationalPeriod, } from './client-operations-annual-capital-operational.pure.js';
import { loadAnnualDateRevisionsForClients, loadAnnualReportYearInstancesForClients, loadAnnualSubmissionFactsForClients, loadAnnualSubmissionFilesForSubmissions, loadCapitalDeclarationKpiInstances, loadCapitalDeclarationInstancesForClients, projectAnnualReportCells, projectCapitalDeclarationCells, } from './client-operations-annual-capital-operational.service.js';
import { buildManualRowsPeriodSetupForAggregate, loadManualRowValuesBySlotColumnForRegistryAggregate, } from './client-operations-manual-rows.service.js';
import { loadUserPeriodDataCopySourcePeriods } from './client-operations-user-period-data-copy.service.js';
import { ensureMutatedClientsInRegistryRows } from './client-operations-registry-incremental.pure.js';
import { manualRowWorkspaceKeyForScope, materializeClientOperationsManualRows, } from './client-operations-manual-rows.pure.js';
import { applyClientOperationsRegistryBusinessFilters, buildClientOperationsRegistryFiltersContract, buildClientOperationsRegistryRowFilterFacets, isAnyClientOperationsBusinessFilterActive, normalizeClientOperationsRegistryBusinessFilterQuery, overlayClientOperationsRegistryFilterActive, } from './client-operations-registry-filters.pure.js';
import { logAggregatePayloadBreakdown } from '../../shared/aggregate-payload-metrics.js';
import { recordRequestStageTimings } from '../../shared/request-timing.js';
import { logClientOperationsTiming } from './client-operations-command-timing.js';
import { enterAuthorizedClient, isCurrentAuthorizedClient, } from './client-operations-authorized-client.js';
import { assertUserIsActiveHandlerEligible, listActiveHandlerEligibleMembers, loadMemberDisplayNamesByUserIds, } from '../memberships/organization-membership-access.js';
import { assertCanAccessClientFromContext, canManageClientHandlerAssignment, roleHasOfficeClientAccess, } from './organization-client-access.js';
import { resolveClientOperationsWorkspaceScopeFromContext, workspaceAggregateContract, } from './client-operations-workspace.service.js';
import { buildNiDeductionsRegistryCellForClient, loadEarliestNiDeductionsApplicablePeriodKeysForClients, loadNiDeductions126CycleFactsForClients, loadNiDeductionsPeriodFlagsForClients, } from './client-operations-ni-deductions-registry.service.js';
import { attachReportingPresentationToRegistryRow, buildPreviousPeriodFactsFromLoad, loadClientOperationsReportingDashboardInputs, outstandingPaymentPeriodFactsFromLoad, } from './client-operations-reporting-dashboard.service.js';
import { loadSelfEmployedNiMonthSettings } from './client-operations-self-employed-ni-month.service.js';
import { loadClientOperationsRegistryFactsRpc } from './client-operations-registry-facts.rpc.js';
import { buildReportingDashboard, isClientOperationsReportingFilterId, resolveAnnualReportKpiFact, resolveCapitalDeclarationKpiFact, } from './client-operations-reporting-dashboard.pure.js';
const PROFILE_SELECT = [
    'client_id',
    'business_type',
    'payroll_flag',
    'material_brought_flag',
    'vat_status',
    'income_tax_advance_status',
    'national_insurance_status',
    'national_insurance_deductions_status',
    'income_tax_deductions_status',
    'assigned_handler_user_id',
    'notes_summary',
    'salary_data_received_flag',
    'income_data_received_flag',
].join(',');
function assertOrg(ctx) {
    const orgId = ctx.organizationId;
    if (!orgId)
        throw forbidden('Active organization required');
    return orgId;
}
function buildRegistryAllowedActions(ctx) {
    const permissions = ctx.membership?.permissions ?? [];
    const actions = ['open_client_folder', 'open_notes'];
    if (permissions.includes('client_operations.view')) {
        actions.push('view_registry');
    }
    if (permissions.includes('client_operations.edit')) {
        actions.push('client_operations.edit');
        actions.push('open_client_operations_work_year');
        actions.push('set_client_operations_office_work_start');
        actions.push('complete_client_operations_incomplete_work_years');
        actions.push('save_client_operations_historical_sheet');
        actions.push('undo_client_operations_historical_sheet');
        if (roleHasOfficeClientAccess(ctx.membership?.roleCode)) {
            actions.push('confirm_client_operations_legacy_work_start');
        }
    }
    // Core create_client — same gate as POST /organizations/:id/clients. CO UI opens the
    // existing workspace modal; it does not invent a second create command.
    if (roleHasOfficeClientAccess(ctx.membership?.roleCode) && permissions.includes('clients:write')) {
        actions.push('create_core_client');
    }
    return actions;
}
/** Registry columns = system columns + period-visible custom columns (same shape for empty and populated orgs). */
function buildRegistryColumnsForAggregate(input) {
    const needingLegacy = new Set((input.columnsNeedingLegacyBaseline ?? []).map((c) => c.column_id));
    return [
        ...CLIENT_OPERATIONS_REGISTRY_COLUMNS,
        ...input.visibleCustomColumns.map((column) => ({
            key: column.key,
            label: column.label,
            cell_kind: 'custom',
            value_field: null,
            data_type: column.data_type,
            custom_column_id: column.id,
            default_width_px: clampClientOperationsCustomColumnWidth(column.width_px),
            visible: true,
            system: false,
            editable: true,
            freeze_default: false,
            align: 'right',
            settings_available: input.canEdit,
            auto_extend_to_future: column.auto_extend_to_future,
            auto_extend_from_period_key: column.auto_extend_from_period_key,
            visible_period_keys: input.visibilityByColumn.get(column.id) ?? [],
            legacy_baseline_required: needingLegacy.has(column.id),
            legacy_baseline_period_key: column.legacy_baseline_period_key,
        })),
    ];
}
function decorateRegistryPeriod(input) {
    const sheets = buildAvailablePeriodSheets({
        periodKeys: input.availablePeriods,
        workStartPeriodKey: input.workStartPeriodKey,
        protectedWorkingPeriodKeys: input.protectedWorkingPeriodKeys,
    });
    const selected_sheet_kind = sheets.find((sheet) => sheet.operational_period_key === input.selectedPeriodKey)?.sheet_kind ??
        resolveClientOperationsPeriodSheetKind({
            periodKey: input.selectedPeriodKey,
            workStartPeriodKey: input.workStartPeriodKey,
            protectedWorkingPeriodKeys: input.protectedWorkingPeriodKeys,
        });
    return {
        selected_period_key: input.selectedPeriodKey,
        default_period_key: input.defaultPeriodKey,
        available_periods: input.availablePeriods,
        available_period_sheets: sheets,
        selected_sheet_kind,
        work_start_data_protection: buildWorkStartDataProtection({
            workStartPeriodKey: input.workStartPeriodKey,
            protectedWorkingPeriodKeys: input.protectedWorkingPeriodKeys,
        }),
        work_year: input.workYear,
    };
}
async function loadHandlerDisplayNamesByUserIds(_orgId, userIds) {
    // Attribution display for current/historical handlers — includes revoked users.
    return loadMemberDisplayNamesByUserIds(userIds);
}
/** Org handler options for the מטפל בתיק filter dropdown (stable user_id + display_name). */
async function loadOrgHandlerFilterOptions(orgId) {
    const members = await listActiveHandlerEligibleMembers(orgId);
    return members.map((m) => ({ user_id: m.user_id, display_name: m.display_name }));
}
function registryQueryEcho(query, selectedPeriodKey) {
    const q = (query.q ?? '').trim() || null;
    const sort_by = query.sort_by?.trim() || 'priority';
    const sort_dir = query.sort_dir === 'desc' || query.sort_dir === 'asc' ? query.sort_dir : null;
    const active = normalizeClientOperationsRegistryBusinessFilterQuery(query);
    const kpi = query.filter_reporting_kpi?.trim() || null;
    return {
        q,
        sort_by,
        sort_dir,
        operational_period_key: selectedPeriodKey,
        filter_operational_reporting: active.operational_reporting === 'all' ? null : active.operational_reporting,
        filter_material: active.material === 'all' ? null : active.material,
        filter_payroll: active.payroll === 'all' ? null : active.payroll,
        filter_reporting_type: active.reporting_type === 'all' ? null : active.reporting_type,
        filter_business_type: active.business_type === 'all' ? null : active.business_type,
        filter_handler: active.handler === 'all' ? null : active.handler,
        filter_reporting_kpi: isClientOperationsReportingFilterId(kpi) ? kpi : null,
        workspace_scope: query.workspace_scope?.trim() || null,
        workspace_subject_user_id: query.workspace_subject_user_id?.trim() || null,
    };
}
async function loadGrantedFileAssigneesByClient(organizationId, clientIds) {
    const map = new Map();
    if (clientIds && !clientIds.length)
        return map;
    let query = supabaseAdmin
        .from('organization_member_client_grants')
        .select('client_id, user_id')
        .eq('organization_id', organizationId);
    if (clientIds)
        query = query.in('client_id', [...clientIds]);
    const { data, error } = await query;
    if (error)
        throw new Error(error.message ?? 'Failed to load client file assignments');
    for (const row of data ?? []) {
        const clientId = String(row.client_id ?? '').trim();
        const userId = String(row.user_id ?? '').trim();
        if (!clientId || !userId)
            continue;
        const list = map.get(clientId) ?? [];
        if (!list.includes(userId))
            list.push(userId);
        map.set(clientId, list);
    }
    return map;
}
export async function listClientOperationsRegistry(ctx, query = {}) {
    const aggregateStartMs = Date.now();
    // Tenant + RBAC + Stage 3 ACL + Stage 4 workspace before live materialization.
    const orgId = assertOrg(ctx);
    const { workspace, materializationAccess } = await resolveClientOperationsWorkspaceScopeFromContext(ctx, {
        workspace_scope: query.workspace_scope,
        workspace_subject_user_id: query.workspace_subject_user_id,
    });
    const manualWorkspace = manualRowWorkspaceKeyForScope({
        scopeKind: workspace.scope_kind,
        workspaceSubjectUserId: workspace.workspace_subject_user_id,
    });
    const selectedPeriodKey = resolveRegistryOperationalPeriodKey(query.operational_period_key);
    const defaultPeriodKey = resolveDefaultOperationalPeriodKey();
    const personalFormattingPromise = Promise.all([
        loadClientOperationsCellPresentationsForUser({
            organizationId: orgId,
            userId: ctx.user.id,
            operationalPeriodKey: selectedPeriodKey,
        }),
        loadClientOperationsUserSheetLayoutForUser({
            organizationId: orgId,
            userId: ctx.user.id,
        }),
        loadOrganizationClientsAddedGeneration(orgId),
    ]);
    const canEditRegistry = ctx.membership?.permissions?.includes('client_operations.edit') === true;
    const filterActive = normalizeClientOperationsRegistryBusinessFilterQuery(query);
    const anyBusinessFilter = isAnyClientOperationsBusinessFilterActive(filterActive);
    // Live PRE-SEARCH materialization on every request. Business data is never cached.
    // Auth / org / RBAC / Stage 3 ACL / Stage 4 workspace already resolved above.
    const materialization = await buildClientOperationsRegistryPreSearchMaterialization({
        orgId,
        accessScope: materializationAccess,
        manualWorkspace,
        selectedPeriodKey,
        defaultPeriodKey,
        canEditRegistry,
        filterActive,
        anyBusinessFilter,
    });
    // Request-scoped search / sort / business filters on canonical pre-search rows.
    const searchMs = Date.now();
    const q = (query.q ?? '').trim() || null;
    const sort_by = query.sort_by?.trim() || 'priority';
    const sort_dir = query.sort_dir === 'desc' || query.sort_dir === 'asc' ? query.sort_dir : null;
    const filter_reporting_kpi = isClientOperationsReportingFilterId(query.filter_reporting_kpi)
        ? query.filter_reporting_kpi
        : null;
    const filteredCanonicalRows = applyClientOperationsRegistryBusinessFilters(materialization.built_rows, filterActive);
    const rows = ensureMutatedClientsInRegistryRows(applyRegistryQueryToRows(filteredCanonicalRows, {
        q,
        sort_by,
        sort_dir,
        filter_reporting_kpi,
        operational_period_key: selectedPeriodKey,
    }), filteredCanonicalRows, []);
    const isHistoricalSheet = materialization.period.selected_sheet_kind === 'historical';
    recordRequestOperationMeta({ historical: isHistoricalSheet, write: false });
    const reporting_dashboard = isHistoricalSheet
        ? buildReportingDashboard({
            rows: [],
            previous_periods: { incomplete_count: 0, overdue_count: 0, periods: [] },
            sort_by,
            kpi_filter: null,
            selected_period_key: selectedPeriodKey,
            outstanding_period_facts: [],
        })
        : buildReportingDashboard({
            rows: filteredCanonicalRows,
            previous_periods: materialization.reporting_previous_periods,
            sort_by,
            kpi_filter: filter_reporting_kpi,
            selected_period_key: selectedPeriodKey,
            outstanding_period_facts: materialization.reporting_outstanding_payment_periods ?? [],
        });
    // Manual rows: same pipeline as buildManualRowsForRegistryAggregate — values loaded pre-search,
    // `materializeClientOperationsManualRows` applies searchQ per request.
    const manual_rows = isHistoricalSheet || anyBusinessFilter
        ? []
        : materializeClientOperationsManualRows({
            columnKeys: materialization.columns.map((c) => c.key),
            valuesBySlotColumn: materialization.manual_row_values_by_slot_column ?? new Map(),
            searchQ: q,
        });
    const searchAndSortMs = Date.now() - searchMs;
    // Personal formatting is request-scoped (user + period) and never shared across users.
    const [user_cell_formatting, userSheetLayout, clientsAddedGeneration] = await personalFormattingPromise;
    const response = {
        title_he: 'תפעול לקוחות',
        period: {
            ...materialization.period,
            work_year: materialization.period.work_year
                ? {
                    ...materialization.period.work_year,
                    can_confirm_legacy_work_start: roleHasOfficeClientAccess(ctx.membership?.roleCode),
                }
                : materialization.period.work_year,
        },
        historical_sheet: isHistoricalSheet
            ? materialization.historical_sheet ??
                emptyHistoricalSheetAggregate({
                    operationalPeriodKey: selectedPeriodKey,
                    canEdit: canEditRegistry,
                })
            : null,
        user_period_data_copy_source_periods: materialization.user_period_data_copy_source_periods,
        rows: isHistoricalSheet ? [] : rows,
        manual_rows,
        columns: materialization.columns,
        note_types: materialization.note_types,
        toolbar_capabilities: materialization.toolbar_capabilities,
        custom_columns_capability: materialization.custom_columns_capability,
        user_column_period_setup: materialization.user_column_period_setup,
        manual_rows_period_setup: materialization.manual_rows_period_setup,
        columns_needing_legacy_baseline: materialization.columns_needing_legacy_baseline,
        manual_status_paint_modes: manualStatusPaintModesForAggregate(),
        filters: overlayClientOperationsRegistryFilterActive(materialization.filters, filterActive),
        workspace: workspaceAggregateContract(workspace),
        query: registryQueryEcho({
            ...query,
            workspace_scope: workspace.scope_kind === 'OFFICE'
                ? 'office'
                : workspace.scope_kind === 'MY'
                    ? 'my'
                    : 'staff',
            workspace_subject_user_id: workspace.workspace_subject_user_id,
        }, selectedPeriodKey),
        allowed_actions: buildRegistryAllowedActions(ctx),
        reporting_dashboard,
        user_cell_formatting,
        user_hidden_column_keys: userSheetLayout.hidden_column_keys,
        user_system_column_widths: userSheetLayout.system_column_widths,
        clients_needing_setup: buildClientsNeedingSetupAggregate(materialization.clients_needing_setup ?? [], clientsAddedGeneration, userSheetLayout.setup_warning_dismissed_clients_added_token),
    };
    const stage_timings = {
        ...materialization.stage_timings,
        search_sort_manual_rows: searchAndSortMs,
    };
    recordRequestStageTimings({ ...stage_timings, aggregate: Date.now() - aggregateStartMs });
    logClientOperationsTiming({
        event: 'client_operations_registry_aggregate',
        duration_ms: Date.now() - aggregateStartMs,
        stage_timings,
        organization_id: orgId,
        http_status: 200,
    });
    logAggregatePayloadBreakdown('client_operations_registry_aggregate', response, {
        organization_id: orgId,
        duration_ms: Date.now() - aggregateStartMs,
        stage_timings,
    });
    return response;
}
/**
 * Command refresh: full live aggregate. Auth / RBAC / Stage 3 ACL run inside the list.
 */
export async function refreshClientOperationsRegistryAfterMutation(ctx, query, _options) {
    return listClientOperationsRegistry(ctx, query);
}
/**
 * Expensive PRE-SEARCH aggregate build (tenant-scoped, period-resolved, business-filtered rows).
 * Pure read of business truth; never applies `q` / sort. Called directly by commands / other read
 * models, and by GET /registry (live, no materialization cache).
 */
async function buildClientOperationsRegistryPreSearchMaterialization(input) {
    const { orgId, accessScope, manualWorkspace, selectedPeriodKey, defaultPeriodKey, canEditRegistry, filterActive, anyBusinessFilter, onlyClientIds, reuseSharedFrom, } = input;
    const stageTimings = {};
    const markStage = (name, startedMs) => {
        stageTimings[name] = Date.now() - startedMs;
    };
    // Assigned-only scope: empty authorized set ⇒ empty client rows (no org-wide leak).
    const assignedOnlyIds = accessScope.authorized_client_ids === null ? null : accessScope.authorized_client_ids;
    const emptyAssignedScope = Boolean(assignedOnlyIds && assignedOnlyIds.length === 0);
    // Pure read: user-slot / period-setup initialization is ONLY via named commands.
    //
    // PERFORMANCE: every read below depends only on (org, workspace/access scope, selected period) — all
    // known BEFORE any read returns — so they are all started at once. Authorization (workspace + ACL)
    // is already resolved by the caller before this function runs; nothing here widens that scope.
    // Only genuine data dependencies stay sequential:
    //   boot → custom-column extras (needs the custom columns + known periods)
    //   clients → phase 1 facet inputs → snapshots → facets → phase 2 presentation loads
    // The two chains run concurrently and are joined (`sharedInputs`) right before the facet build.
    const timed = (stage, startedMs, promise) => Promise.resolve(promise).then((value) => {
        markStage(stage, startedMs);
        return value;
    });
    // A rejected input that is awaited later must never surface as an unhandled rejection first.
    const settled = (promise) => {
        promise.catch(() => undefined);
        return promise;
    };
    const bootMs = Date.now();
    const reuseChrome = reuseSharedFrom
        ? {
            noteTypes: reuseSharedFrom.note_types,
            period: {
                ...reuseSharedFrom.period,
                selected_period_key: selectedPeriodKey,
                default_period_key: defaultPeriodKey,
                work_year: reuseSharedFrom.period.work_year ??
                    buildClientOperationsWorkYearChrome({
                        knownPeriodKeys: reuseSharedFrom.known_period_keys ?? reuseSharedFrom.period.available_periods,
                        selectedPeriodKey,
                        defaultPeriodKey,
                        workStartPeriodKey: null,
                        persistedPeriodKeys: reuseSharedFrom.known_period_keys ?? reuseSharedFrom.period.available_periods,
                    }),
            },
            historicalSheet: reuseSharedFrom.historical_sheet,
            protectedWorkingPeriodKeys: reuseSharedFrom.protected_working_period_keys ?? [],
            knownPeriodKeys: reuseSharedFrom.known_period_keys ?? reuseSharedFrom.period.available_periods,
            userPeriodDataCopySourcePeriods: reuseSharedFrom.user_period_data_copy_source_periods,
            filtersContract: reuseSharedFrom.filters,
            handlerDisplayByUserId: reuseSharedFrom.handler_display_by_user_id ?? new Map(),
            userColumnsPeriodExtras: {
                visibleColumns: reuseSharedFrom.visible_custom_columns ?? [],
                visibilityByColumn: new Map(),
                user_column_period_setup: reuseSharedFrom.user_column_period_setup,
                columns_needing_legacy_baseline: reuseSharedFrom.columns_needing_legacy_baseline,
            },
            visibleCustomColumns: reuseSharedFrom.visible_custom_columns ?? [],
            customColumnsCapability: reuseSharedFrom.custom_columns_capability,
            toolbarCapabilities: reuseSharedFrom.toolbar_capabilities,
            columns: reuseSharedFrom.columns,
            manualRowsPeriodSetup: reuseSharedFrom.manual_rows_period_setup,
            manualRowValuesBySlotColumn: reuseSharedFrom.manual_row_values_by_slot_column ?? null,
        }
        : null;
    if (reuseChrome)
        markStage('shared_reused_from_peek', bootMs);
    const bootPromise = reuseChrome
        ? Promise.resolve([
            { types: reuseChrome.noteTypes },
            reuseChrome.visibleCustomColumns,
            reuseChrome.period.available_periods,
            reuseChrome.userPeriodDataCopySourcePeriods,
            [],
        ])
        : settled(timed('boot_note_types_columns_periods_handlers', bootMs, Promise.all([
            listOperationalNoteTypes(),
            loadActiveCustomColumnsExtended(orgId),
            listKnownOperationalPeriodKeys(orgId),
            loadUserPeriodDataCopySourcePeriods(orgId, manualWorkspace),
            loadOrgHandlerFilterOptions(orgId),
        ])));
    const userColumnsExtrasPromise = reuseChrome
        ? Promise.resolve(reuseChrome.userColumnsPeriodExtras)
        : settled(timed('user_columns_period_extras', bootMs, bootPromise.then(([, customColumnsExtended, availablePeriods]) => buildUserColumnsPeriodAggregateExtras({
            organizationId: orgId,
            columns: customColumnsExtended,
            selectedPeriodKey,
            availablePeriods,
            canEdit: canEditRegistry,
        }))));
    const manualRowsPeriodSetupPromise = reuseChrome
        ? Promise.resolve(reuseChrome.manualRowsPeriodSetup)
        : settled(timed('manual_rows_period_setup', bootMs, buildManualRowsPeriodSetupForAggregate({
            organizationId: orgId,
            operationalPeriodKey: selectedPeriodKey,
            canEdit: canEditRegistry,
            workspace: manualWorkspace,
        })));
    // Manual cells belong only to the resolved workspace subject. Five slots are still materialized.
    const manualRowValuesPromise = reuseChrome
        ? Promise.resolve(reuseChrome.manualRowValuesBySlotColumn)
        : settled(timed('manual_row_values', bootMs, loadManualRowValuesBySlotColumnForRegistryAggregate({
            organizationId: orgId,
            operationalPeriodKey: selectedPeriodKey,
            workspace: manualWorkspace,
        })));
    const officeWorkStartPromise = reuseChrome
        ? Promise.resolve(reuseChrome.period.work_year?.work_start_period_key ?? null)
        : settled(timed('office_work_start', bootMs, loadOfficeWorkStartPeriodKey(orgId)));
    const protectedWorkingKeysPromise = reuseChrome
        ? Promise.resolve(reuseChrome.protectedWorkingPeriodKeys)
        : settled(timed('protected_working_periods', bootMs, listProtectedWorkingPeriodKeys(orgId)));
    const sharedInputsPromise = reuseChrome
        ? Promise.resolve(reuseChrome)
        : settled((async () => {
            const [[noteTypesResult, customColumns, persistedPeriodKeys, userPeriodDataCopySourcePeriods, handlerFilterOptions], userColumnsPeriodExtras, manualRowsPeriodSetup, manualRowValuesBySlotColumn, workStartPeriodKey, protectedWorkingPeriodKeys,] = await Promise.all([
                bootPromise,
                userColumnsExtrasPromise,
                manualRowsPeriodSetupPromise,
                manualRowValuesPromise,
                officeWorkStartPromise,
                protectedWorkingKeysPromise,
            ]);
            const noteTypes = noteTypesResult.types;
            const workYearDraft = buildClientOperationsWorkYearChrome({
                knownPeriodKeys: persistedPeriodKeys,
                persistedPeriodKeys,
                selectedPeriodKey,
                defaultPeriodKey,
                workStartPeriodKey,
            });
            const knownPeriodKeys = workYearDraft.needs_work_start
                ? persistedPeriodKeys
                : buildAvailableOperationalPeriods({
                    default_period_key: defaultPeriodKey,
                    known_period_keys: persistedPeriodKeys,
                });
            const work_year = buildClientOperationsWorkYearChrome({
                knownPeriodKeys,
                persistedPeriodKeys,
                selectedPeriodKey,
                defaultPeriodKey,
                workStartPeriodKey,
            });
            const availablePeriods = work_year.needs_work_start
                ? []
                : yearTabPeriodKeysForSelectedPeriod({
                    knownPeriodKeys,
                    selectedPeriodKey,
                });
            const period = decorateRegistryPeriod({
                selectedPeriodKey,
                defaultPeriodKey,
                availablePeriods,
                workYear: work_year,
                workStartPeriodKey,
                protectedWorkingPeriodKeys,
            });
            const historicalSheet = period.selected_sheet_kind === 'historical'
                ? await loadClientOperationsHistoricalSheet({
                    organizationId: orgId,
                    operationalPeriodKey: selectedPeriodKey,
                    canEdit: canEditRegistry,
                })
                : null;
            // Static definitions are cheap; handler options already loaded once for this request.
            const filtersContract = buildClientOperationsRegistryFiltersContract({
                active: filterActive,
                handlerOptions: handlerFilterOptions,
            });
            // Reuse org handler options for row display names — no second membership round-trip.
            const handlerDisplayByUserId = new Map(handlerFilterOptions.map((h) => [h.user_id, h.display_name]));
            const visibleCustomColumns = userColumnsPeriodExtras.visibleColumns;
            const customColumnsCapability = buildCustomColumnsCapability({
                current: customColumns.length,
                canEdit: canEditRegistry,
                userSlotsReady: planClientOperationsUserSlotKeysToCreate(customColumns.map((c) => c.key)).length === 0,
            });
            const toolbarCapabilities = buildClientOperationsToolbarCapabilities({
                can_create_custom_column: customColumnsCapability.can_create,
                can_create_reason_he: customColumnsCapability.current >= customColumnsCapability.max
                    ? 'הגעת למגבלת 10 עמודות מותאמות אישית'
                    : null,
            });
            const workingColumns = buildRegistryColumnsForAggregate({
                visibleCustomColumns,
                canEdit: canEditRegistry,
                visibilityByColumn: userColumnsPeriodExtras.visibilityByColumn,
                columnsNeedingLegacyBaseline: userColumnsPeriodExtras.columns_needing_legacy_baseline,
            });
            const columns = period.selected_sheet_kind === 'historical'
                ? buildHistoricalSheetColumns().map((column) => ({
                    key: column.key,
                    label: column.label,
                    label_key: column.label_key,
                    cell_kind: 'text',
                    value_field: null,
                    visible: column.visible,
                    system: true,
                    editable: true,
                    freeze_default: column.freeze_default,
                    align: column.align,
                    default_width_px: column.default_width_px,
                }))
                : workingColumns;
            return {
                noteTypes,
                period,
                historicalSheet,
                protectedWorkingPeriodKeys,
                knownPeriodKeys,
                userPeriodDataCopySourcePeriods,
                filtersContract,
                handlerDisplayByUserId,
                userColumnsPeriodExtras,
                visibleCustomColumns,
                customColumnsCapability,
                toolbarCapabilities,
                columns,
                manualRowsPeriodSetup: period.selected_sheet_kind === 'historical' ? null : manualRowsPeriodSetup,
                manualRowValuesBySlotColumn: period.selected_sheet_kind === 'historical' ? null : manualRowValuesBySlotColumn,
            };
        })());
    const emptyPreviousPeriods = {
        incomplete_count: 0,
        overdue_count: 0,
        periods: [],
    };
    const finishMaterialization = (shared, builtRows, reportingPreviousPeriods = emptyPreviousPeriods, reportingOutstandingPaymentPeriods = [], clientsNeedingSetup = []) => ({
        period: shared.period,
        historical_sheet: shared.historicalSheet ?? null,
        protected_working_period_keys: shared.protectedWorkingPeriodKeys ?? [],
        known_period_keys: shared.knownPeriodKeys,
        user_period_data_copy_source_periods: shared.userPeriodDataCopySourcePeriods,
        built_rows: builtRows,
        columns: shared.columns,
        note_types: shared.noteTypes,
        filters: shared.filtersContract,
        toolbar_capabilities: shared.toolbarCapabilities,
        custom_columns_capability: shared.customColumnsCapability,
        user_column_period_setup: shared.userColumnsPeriodExtras.user_column_period_setup,
        manual_rows_period_setup: shared.manualRowsPeriodSetup,
        columns_needing_legacy_baseline: shared.userColumnsPeriodExtras.columns_needing_legacy_baseline,
        manual_row_values_by_slot_column: shared.manualRowValuesBySlotColumn,
        reporting_previous_periods: reportingPreviousPeriods,
        reporting_outstanding_payment_periods: reportingOutstandingPaymentPeriods,
        handler_display_by_user_id: shared.handlerDisplayByUserId,
        visible_custom_columns: shared.visibleCustomColumns,
        stage_timings: stageTimings,
        materialized_at_ms: Date.now(),
        clients_needing_setup: clientsNeedingSetup,
    });
    const [workStartPeriodKeyForKind, protectedWorkingPeriodKeysForKind] = await Promise.all([
        officeWorkStartPromise,
        protectedWorkingKeysPromise,
    ]);
    if (resolveClientOperationsPeriodSheetKind({
        periodKey: selectedPeriodKey,
        workStartPeriodKey: workStartPeriodKeyForKind,
        protectedWorkingPeriodKeys: protectedWorkingPeriodKeysForKind,
    }) === 'historical') {
        const shared = await sharedInputsPromise;
        markStage('historical_sheet_skip_clients', bootMs);
        return finishMaterialization(shared, []);
    }
    if (emptyAssignedScope) {
        const shared = await sharedInputsPromise;
        markStage('assigned_scope_empty', bootMs);
        return finishMaterialization(shared, []);
    }
    const setupMs = Date.now();
    const incrementalIds = (onlyClientIds ?? []).map((id) => String(id ?? '').trim()).filter(Boolean);
    let scopedClientIds = assignedOnlyIds;
    if (incrementalIds.length) {
        const only = new Set(incrementalIds);
        scopedClientIds = assignedOnlyIds ? assignedOnlyIds.filter((id) => only.has(id)) : incrementalIds;
        if (scopedClientIds.length === 0) {
            return finishMaterialization(await sharedInputsPromise, []);
        }
    }
    let activeClientsQuery = supabaseAdmin
        .from('clients')
        .select('id, display_name, tax_id, created_at, is_archived')
        .eq('organization_id', orgId)
        .eq('is_archived', false)
        .order('display_name', { ascending: true });
    if (scopedClientIds) {
        activeClientsQuery = activeClientsQuery.in('id', scopedClientIds);
    }
    const annualReportTaxYear = resolveAnnualReportTaxYearForOperationalPeriod(selectedPeriodKey);
    const payrollPeriodKey = mapOperationalPeriodKeyToPayrollPeriodKey(selectedPeriodKey);
    const officeWidePhase1 = assignedOnlyIds === null && incrementalIds.length === 0;
    const phase1EarlyIds = scopedClientIds && scopedClientIds.length ? scopedClientIds : null;
    const rpcFacts = await loadClientOperationsRegistryFactsRpc({
        organizationId: orgId,
        periodKey: selectedPeriodKey,
        payrollPeriodKey,
        clientIds: officeWidePhase1 ? null : phase1EarlyIds,
    });
    if (rpcFacts)
        markStage('registry_facts_rpc', setupMs);
    else
        markStage('registry_facts_rpc_fallback', setupMs);
    const startPhase1FacetInputs = (clientIds) => {
        let profilesQuery = supabaseAdmin
            .from('client_operational_profiles')
            .select(PROFILE_SELECT)
            .eq('organization_id', orgId);
        let taxQuery = supabaseAdmin
            .from('client_tax_settings')
            .select('client_id, vat_due_type, vat_frequency, vat_type, income_tax_advance_enabled, income_tax_advance_frequency, national_insurance_type, national_insurance_monthly_amount, national_insurance_standing_order_until, national_insurance_deductions_file_number, income_tax_deductions_enabled, income_tax_deductions_file_number, income_tax_deductions_frequency, income_tax_deductions_handling')
            .eq('organization_id', orgId);
        if (clientIds) {
            profilesQuery = profilesQuery.in('client_id', clientIds);
            taxQuery = taxQuery.in('client_id', clientIds);
        }
        return Promise.all([
            profilesQuery,
            taxQuery,
            loadPeriodApplicabilitySnapshots({
                organizationId: orgId,
                operationalPeriodKey: selectedPeriodKey,
                clientIds,
            }),
            loadPeriodMaterialFacts({
                organizationId: orgId,
                operationalPeriodKey: selectedPeriodKey,
                clientIds,
            }),
            loadPayrollPeriodWorkflowState({
                organizationId: orgId,
                payrollPeriodKey,
                clientIds,
            }),
            loadManualCellStatusesForPeriod({
                organizationId: orgId,
                operationalPeriodKey: selectedPeriodKey,
                clientIds,
            }),
            loadGrantedFileAssigneesByClient(orgId, clientIds),
        ]);
    };
    const phase1EarlyPromise = rpcFacts || !(officeWidePhase1 || phase1EarlyIds)
        ? null
        : startPhase1FacetInputs(phase1EarlyIds);
    const niMonthSettingsEarlyPromise = rpcFacts || !(officeWidePhase1 || phase1EarlyIds)
        ? null
        : loadSelfEmployedNiMonthSettings({
            organizationId: orgId,
            clientIds: phase1EarlyIds,
            throughPeriodKey: selectedPeriodKey,
        });
    const activeClients = rpcFacts
        ? rpcFacts.clients
        : (await timed('active_clients', setupMs, activeClientsQuery)).data;
    const activeSafe = (activeClients ?? []).filter((c) => shouldIncludeArchivedClientInOperationalPeriodRegistry({
        is_current_or_default_period: selectedPeriodKey === defaultPeriodKey,
        is_archived: Boolean(c.is_archived),
        has_frozen_period_membership: false,
    }));
    // Active registry is live non-archived clients only. Frozen period membership stays in the
    // database for history and does not re-attach archived clients to current or previous months.
    let safeClients = activeSafe;
    // Created-after-period protection.
    safeClients = safeClients.filter((c) => clientExistsInOperationalPeriod({
        client_created_at: c.created_at,
        operational_period_key: selectedPeriodKey,
    }));
    if (safeClients.length === 0) {
        // Empty-client org still exposes five backend-owned manual slots (values may be empty),
        // unless a business filter is active (manual rows cannot match client business filters).
        return finishMaterialization(await sharedInputsPromise, [], emptyPreviousPeriods, [], []);
    }
    const clientIds = safeClients.map((c) => c.id);
    const niMonthSettingsPromise = rpcFacts
        ? Promise.resolve(rpcFacts.niMonthSettingsByClient)
        : (niMonthSettingsEarlyPromise
            ?? loadSelfEmployedNiMonthSettings({
                organizationId: orgId,
                clientIds,
                throughPeriodKey: selectedPeriodKey,
            }));
    // Phase 1 — set-based inputs required to compute row filter facets (all clients).
    const phase1Ms = Date.now();
    const [{ data: profiles }, { data: taxSettingsRows }, existingSnapshots, materialFacts, payrollWorkflowByClient, manualStatusesByClientColumn, grantedAssigneesByClient,] = rpcFacts
        ? [
            { data: rpcFacts.profiles },
            { data: rpcFacts.taxSettingsRows },
            rpcFacts.snapshots,
            rpcFacts.materialFacts,
            rpcFacts.payrollWorkflowByClient,
            rpcFacts.manualStatusesByClientColumn,
            rpcFacts.grantedAssigneesByClient,
        ]
        : phase1EarlyPromise
            ? await phase1EarlyPromise
            : await startPhase1FacetInputs(clientIds);
    markStage('phase1_facet_inputs', phase1Ms);
    const profilesByClientId = new Map();
    for (const p of (profiles ?? [])) {
        profilesByClientId.set(p.client_id, p);
    }
    const taxByClient = new Map();
    for (const t of (taxSettingsRows ?? [])) {
        taxByClient.set(t.client_id, {
            vat_due_type: t.vat_due_type,
            vat_frequency: t.vat_frequency,
            vat_type: t.vat_type,
            income_tax_advance_enabled: Boolean(t.income_tax_advance_enabled),
            income_tax_advance_frequency: t.income_tax_advance_frequency,
            national_insurance_type: t.national_insurance_type,
            national_insurance_monthly_amount: t.national_insurance_monthly_amount,
            national_insurance_standing_order_until: t.national_insurance_standing_order_until,
            national_insurance_deductions_file_number: t.national_insurance_deductions_file_number,
            income_tax_deductions_enabled: Boolean(t.income_tax_deductions_enabled),
            income_tax_deductions_file_number: t.income_tax_deductions_file_number,
            income_tax_deductions_frequency: t.income_tax_deductions_frequency,
            income_tax_deductions_handling: t.income_tax_deductions_handling ?? null,
        });
    }
    const niMonthSettingsByClient = await niMonthSettingsPromise;
    // GET is read-only: existing snapshots only. Never invent historical applicability for archived clients — membership only via frozen snapshot/material.
    const snapshots = existingSnapshots;
    // Join the boot / custom-column chain that ran concurrently with clients → phase 1 → snapshots.
    const sharedInputs = await sharedInputsPromise;
    const { period, visibleCustomColumns, handlerDisplayByUserId } = sharedInputs;
    const customColumnKeys = new Set(visibleCustomColumns.map((c) => c.key));
    const paintableColumnKeys = [
        ...CLIENT_OPERATIONS_REGISTRY_COLUMNS.map((c) => c.key).filter((key) => isClientOperationsManualStatusPaintableColumnKey(key)),
        ...visibleCustomColumns.map((c) => c.key),
    ];
    if (!period.work_year.needs_work_start) {
        period.available_periods = mergeSelectedPeriodIntoAvailablePeriods({
            availablePeriods: period.available_periods,
            selectedPeriodKey,
        });
    }
    // Early membership + filter facets (before expensive presentation loads).
    // Registry membership != cell applicability — shouldEmitOperationalPeriodRegistryRow owns row visibility.
    const facetBuildMs = Date.now();
    const facetSeeds = [];
    const clientsNeedingSetup = [];
    for (const c of safeClients) {
        const setupProfile = profilesByClientId.get(c.id);
        const setupTax = taxByClient.get(c.id);
        const setupGap = clientReportingSetupGaps({
            business_type: setupProfile?.business_type ?? null,
            vat_type: setupTax?.vat_type ?? null,
            vat_frequency: setupTax?.vat_frequency ?? null,
            vat_due_type: setupTax?.vat_due_type ?? null,
            income_tax_advance_enabled: setupTax?.income_tax_advance_enabled ?? null,
            income_tax_advance_frequency: setupTax?.income_tax_advance_frequency ?? null,
            income_tax_advance_profile_status: setupProfile?.income_tax_advance_status ?? null,
            national_insurance_type: setupTax?.national_insurance_type ?? null,
        });
        if (setupGap.missing.length > 0) {
            clientsNeedingSetup.push(buildClientNeedingSetup({
                client_id: c.id,
                display_name: c.display_name,
                gap: setupGap,
            }));
        }
        const snapshot = snapshots.get(c.id);
        const hasMaterialMembership = materialFacts.has(c.id);
        if (!shouldEmitOperationalPeriodRegistryRow({
            is_archived: Boolean(c.is_archived),
            has_applicability_snapshot: Boolean(snapshot),
            has_material_fact: hasMaterialMembership,
            snapshot_row_visible: snapshot?.row_visible ?? null,
        })) {
            continue;
        }
        const p = profilesByClientId.get(c.id);
        const tax = taxByClient.get(c.id);
        // Current/open period: live tax is canonical (empty pre-setup snapshot must not shadow).
        // Later months and unpinned historical periods use the same live tax.
        // Only a historical period with pinned inputs keeps frozen configuration.
        // Due is recomputed from that source's frequency — never snapshot.*_applicable.
        const obligation = resolveRegistryObligationSemantics({
            periodKey: selectedPeriodKey,
            openPeriodKey: defaultPeriodKey,
            business_type: p?.business_type ?? null,
            live: {
                vat_type: tax?.vat_type ?? null,
                vat_frequency: tax?.vat_frequency ?? null,
                payroll_flag: p?.payroll_flag ?? null,
                income_tax_advance_enabled: tax?.income_tax_advance_enabled ?? null,
                income_tax_advance_frequency: tax?.income_tax_advance_frequency ?? null,
                income_tax_deductions_enabled: tax?.income_tax_deductions_enabled ?? null,
                income_tax_deductions_file_number: tax?.income_tax_deductions_file_number ?? null,
                income_tax_deductions_frequency: tax?.income_tax_deductions_frequency ?? null,
                income_tax_deductions_handling: tax?.income_tax_deductions_handling ?? null,
                national_insurance_type: tax?.national_insurance_type ?? null,
                national_insurance_monthly_amount: tax?.national_insurance_monthly_amount ?? null,
                national_insurance_deductions_file_number: tax?.national_insurance_deductions_file_number ?? null,
            },
            snapshot,
        });
        const vatConfigured = obligation.vat.configured;
        const vatDue = obligation.vat.due;
        const vatApplicable = vatDue;
        const hasPayroll = obligation.payroll.due;
        const payrollConfigured = obligation.payroll.configured;
        const advanceConfigured = obligation.income_tax_advance.configured;
        const advanceDue = obligation.income_tax_advance.due;
        const niConfigured = obligation.national_insurance.configured;
        const niDeductionsConfigured = obligation.national_insurance_deductions.configured;
        const periodFact = materialFacts.get(c.id);
        const periodicVat = obligation.vat.vat_type !== 'patur';
        const materialBroughtCell = resolveMaterialBroughtForPeriod({
            period_fact: periodFact?.material_brought,
            has_period_fact: materialFacts.has(c.id),
            legacy_profile_flag: p?.material_brought_flag ?? null,
            operational_period_key: selectedPeriodKey,
            default_period_key: defaultPeriodKey,
            vat_configured: periodicVat && vatConfigured,
            vat_due: periodicVat && vatDue,
        });
        const incomeTaxAdvanceCell = resolveIncomeTaxAdvanceMaterialForPeriod({
            period_fact: periodFact?.income_tax_advance_material_brought,
            has_period_fact: materialFacts.has(c.id),
            legacy_profile_flag: null,
            operational_period_key: selectedPeriodKey,
            default_period_key: defaultPeriodKey,
            advance_configured: advanceConfigured,
            advance_due: advanceDue,
        });
        const payrollCell = resolvePayrollMaterialForPeriod({
            payroll_configured: payrollConfigured,
            payroll_due: hasPayroll,
            salary_data_received: payrollWorkflowByClient.get(c.id)?.salary_data_received,
        });
        const incomeTaxDeductionsDue = obligation.income_tax_deductions.due;
        const incomeTaxDeductionsConfigured = obligation.income_tax_deductions.configured;
        const material_cells = buildMaterialCells({
            vat: materialBroughtCell,
            income_tax_advance: incomeTaxAdvanceCell,
            payroll: payrollCell,
        });
        const period_applicability = {
            vat_applicable: vatApplicable,
            payroll_applicable: hasPayroll,
            income_tax_advance_applicable: advanceDue,
            income_tax_deductions_applicable: incomeTaxDeductionsDue,
            national_insurance_applicable: niConfigured,
            national_insurance_deductions_applicable: niDeductionsConfigured,
            row_visible: snapshot?.row_visible ?? true,
        };
        const manual_cell_statuses = buildManualStatusCapabilitiesForRow({
            clientId: c.id,
            columnKeys: paintableColumnKeys,
            customColumnKeys,
            statuses: manualStatusesByClientColumn,
            materialSquareCount: countMaterialOperationalSquares({
                vatApplicable: materialBroughtCell.configured,
                incomeTaxAdvanceApplicable: incomeTaxAdvanceCell.configured,
                payrollApplicable: payrollCell.configured,
            }),
            niDeductionsSquareCount: 0,
            incomeTaxDeductionsSquareCount: incomeTaxDeductionsConfigured ? 1 : 0,
        });
        const advanceEnabledForFacet = obligation.income_tax_advance.enabled;
        const advanceFrequencyForFacet = obligation.income_tax_advance.frequency;
        const vatTypeForFacet = obligation.vat.vat_type;
        const vatFrequencyForFacet = obligation.vat.vat_frequency;
        const itdFrequencyForFacet = obligation.income_tax_deductions.frequency;
        const filter_facets = buildClientOperationsRegistryRowFilterFacets({
            period_applicability,
            manual_cell_statuses,
            material_cells,
            payroll_applicable: hasPayroll,
            business_type: p?.business_type ?? null,
            assigned_handler_user_id: p?.assigned_handler_user_id ?? null,
            income_tax_advance_profile_status: p?.income_tax_advance_status ?? null,
            income_tax_advance_enabled: advanceEnabledForFacet,
            income_tax_advance_frequency: advanceFrequencyForFacet,
            vat_type: vatTypeForFacet,
            vat_frequency: vatFrequencyForFacet,
            income_tax_deductions_configured: incomeTaxDeductionsConfigured,
            income_tax_deductions_frequency: itdFrequencyForFacet,
        });
        facetSeeds.push({
            client: c,
            filter_facets,
            hasPayroll,
            vatApplicable,
            advanceDue,
            niConfigured,
            niDeductionsConfigured,
            incomeTaxDeductionsDue,
            incomeTaxDeductionsConfigured,
            materialBroughtCell,
            incomeTaxAdvanceCell,
            payrollCell,
            obligation,
        });
    }
    markStage('facet_build_and_early_filter', facetBuildMs);
    const matchingClientIds = facetSeeds.map((s) => s.client.id);
    const matchingIdSet = new Set(matchingClientIds);
    const niDeductionsConfiguredClientIds = facetSeeds
        .filter((s) => s.niDeductionsConfigured)
        .map((s) => s.client.id);
    const previousPeriodKeys = previousIncompletePeriodKeys({
        knownPeriodKeys: sharedInputs.knownPeriodKeys,
        selectedPeriodKey,
        workStartPeriodKey: sharedInputs.period.work_year.work_start_period_key,
        protectedWorkingPeriodKeys: sharedInputs.protectedWorkingPeriodKeys,
    });
    // Phase 2 — presentation-only set-based loads for matching clients (or all when unfiltered).
    const phase2Ms = Date.now();
    const [notesByClient, customValuesByClientAndColumn, incomeTaxDeductionsReportedByClient, annualReportInstancesByClient, capitalInstancesByClient, niDeductionsPeriodFlagsByClient, niDeductions126FactsByClient, earliestNiDeductionsApplicableByClient, reportingDashboardLoad, capitalKpiInstances, annualAndCapitalSubmissionFacts, filingEvidenceByClient,] = matchingClientIds.length
        ? await Promise.all([
            loadNotesAggregatesByClient(orgId, matchingClientIds),
            loadPeriodCustomColumnValues(orgId, selectedPeriodKey, matchingClientIds, visibleCustomColumns),
            loadIncomeTaxDeductionsPeriodReported({
                organizationId: orgId,
                operationalPeriodKey: selectedPeriodKey,
                clientIds: matchingClientIds,
            }),
            loadAnnualReportYearInstancesForClients({
                organizationId: orgId,
                clientIds: matchingClientIds,
                taxYear: annualReportTaxYear,
            }),
            loadCapitalDeclarationInstancesForClients({
                organizationId: orgId,
                clientIds: matchingClientIds,
            }),
            loadNiDeductionsPeriodFlagsForClients({
                organizationId: orgId,
                clientIds: matchingClientIds,
                operationalPeriodKey: selectedPeriodKey,
            }),
            // Full-history facts (126 cycles / earliest applicable snapshot) are consumed ONLY when the client's
            // NI-deductions obligation is configured and due (`buildNiDeductionsRegistryCellForClient`), so
            // they are never read for clients without that obligation.
            loadNiDeductions126CycleFactsForClients({
                organizationId: orgId,
                clientIds: niDeductionsConfiguredClientIds,
            }),
            loadEarliestNiDeductionsApplicablePeriodKeysForClients({
                organizationId: orgId,
                clientIds: niDeductionsConfiguredClientIds,
            }),
            loadClientOperationsReportingDashboardInputs({
                organizationId: orgId,
                clientIds: matchingClientIds,
                selectedPeriodKey,
                previousPeriodKeys,
                knownWorkingPeriodKeys: sharedInputs.knownPeriodKeys,
            }),
            loadCapitalDeclarationKpiInstances({
                organizationId: orgId,
                clientIds: matchingClientIds,
            }),
            loadAnnualSubmissionFactsForClients({
                organizationId: orgId,
                clientIds: matchingClientIds,
            }),
            loadClientOperationsFilingEvidenceByClient({
                organizationId: orgId,
                clientIds: matchingClientIds,
            }),
        ])
        : [
            new Map(),
            new Map(),
            new Map(),
            new Map(),
            new Map(),
            new Map(),
            new Map(),
            new Map(),
            await loadClientOperationsReportingDashboardInputs({
                organizationId: orgId,
                clientIds: [],
                selectedPeriodKey,
                previousPeriodKeys: [],
                knownWorkingPeriodKeys: sharedInputs.knownPeriodKeys,
            }),
            [],
            [],
            new Map(),
        ];
    markStage('phase2_presentation_loads', phase2Ms);
    const annualSubmissionFacts = annualAndCapitalSubmissionFacts.filter((row) => row.tab_scope !== 'capital_declaration');
    const capitalSubmissionFacts = annualAndCapitalSubmissionFacts.filter((row) => row.tab_scope === 'capital_declaration');
    const vatDueMs = Date.now();
    const vatDueDisplayByClient = new Map();
    for (const [clientId, tax] of taxByClient) {
        vatDueDisplayByClient.set(clientId, vatDueDisplayHeFromCalendarDueMap({
            selectedPeriodKey,
            vat_type: tax.vat_type,
            vat_due_type: tax.vat_due_type,
            vat_frequency: tax.vat_frequency,
            calendarDueByKey: reportingDashboardLoad.calendarDueByKey,
        }));
    }
    markStage('vat_due_display', vatDueMs);
    const annualSubmissionsByClientId = new Map();
    const annualSubmissionsByClient = new Set();
    for (const row of annualSubmissionFacts) {
        const list = annualSubmissionsByClientId.get(row.client_id) ?? [];
        list.push(row);
        annualSubmissionsByClientId.set(row.client_id, list);
        if (row.tax_year === annualReportTaxYear && row.submitted_on) {
            annualSubmissionsByClient.add(row.client_id);
        }
    }
    const capitalSubmittedOnByInstanceId = new Map();
    const capitalFilingConfirmedAtByInstanceId = new Map();
    const capitalSubmissionIdByInstanceId = new Map();
    for (const row of capitalSubmissionFacts) {
        if (!row.capital_declaration_instance_id)
            continue;
        if (row.submitted_on && !capitalSubmittedOnByInstanceId.has(row.capital_declaration_instance_id)) {
            capitalSubmittedOnByInstanceId.set(row.capital_declaration_instance_id, row.submitted_on);
            capitalSubmissionIdByInstanceId.set(row.capital_declaration_instance_id, row.id);
        }
        if (row.created_at && !capitalFilingConfirmedAtByInstanceId.has(row.capital_declaration_instance_id)) {
            capitalFilingConfirmedAtByInstanceId.set(row.capital_declaration_instance_id, row.created_at);
        }
    }
    const [dateRevisionsByInstanceId, submissionFileMap] = await Promise.all([
        matchingClientIds.length
            ? loadAnnualDateRevisionsForClients({
                organizationId: orgId,
                clientIds: matchingClientIds,
                instanceIds: [...annualReportInstancesByClient.values()].flatMap((rows) => rows.map((row) => row.id)),
            })
            : Promise.resolve(new Map()),
        loadAnnualSubmissionFilesForSubmissions({
            organizationId: orgId,
            submissionIds: [
                ...annualSubmissionFacts.map((row) => row.id),
                ...capitalSubmissionFacts.map((row) => row.id),
            ],
        }),
    ]);
    const capitalFilesByInstanceId = new Map();
    for (const [instanceId, submissionId] of capitalSubmissionIdByInstanceId) {
        capitalFilesByInstanceId.set(instanceId, submissionFileMap.get(submissionId) ?? []);
    }
    const annualReportCells = projectAnnualReportCells({
        clientIds: matchingClientIds,
        taxYear: annualReportTaxYear,
        operationalPeriodKey: selectedPeriodKey,
        instancesByClientId: annualReportInstancesByClient,
        canEdit: canEditRegistry,
        submissionsByClientId: annualSubmissionsByClientId,
        filesBySubmissionId: submissionFileMap,
        dateRevisionsByInstanceId,
    });
    const capitalDeclarationCells = projectCapitalDeclarationCells({
        clientIds: matchingClientIds,
        operationalPeriodKey: selectedPeriodKey,
        instancesByClientId: capitalInstancesByClient,
        canEdit: canEditRegistry,
        submittedOnByInstanceId: capitalSubmittedOnByInstanceId,
        filingConfirmedAtByInstanceId: capitalFilingConfirmedAtByInstanceId,
        filesByInstanceId: capitalFilesByInstanceId,
    });
    const capitalOpenByClient = new Map();
    const capitalCompletedByClient = new Map();
    for (const inst of capitalKpiInstances) {
        if (inst.status === 'open') {
            capitalOpenByClient.set(inst.client_id, inst);
        }
        else if (inst.status === 'completed') {
            const list = capitalCompletedByClient.get(inst.client_id) ?? [];
            list.push(inst);
            capitalCompletedByClient.set(inst.client_id, list);
        }
    }
    const presentationMs = Date.now();
    const builtRows = facetSeeds.flatMap((seed) => {
        const c = seed.client;
        if (!matchingIdSet.has(c.id))
            return [];
        const snapshot = snapshots.get(c.id);
        const p = profilesByClientId.get(c.id);
        const noteAgg = buildNotesCellDisplayHe(notesByClient.get(c.id) ?? []);
        const tax = taxByClient.get(c.id);
        const bt = p?.business_type ?? null;
        const vatTypeForDisplay = seed.obligation.vat.vat_type;
        const vatFrequencyForDisplay = seed.obligation.vat.vat_frequency;
        const vat_due_registry_display_he = tax
            ? vatDueDisplayByClient.get(c.id) ?? null
            : null;
        const vatFromTax = computeVatRegistryColumnDisplayHe(bt, vatTypeForDisplay, vatFrequencyForDisplay);
        const niFromTax = tax
            ? formatNationalInsuranceRegistryDisplayHe(tax.national_insurance_type, tax.national_insurance_monthly_amount)
            : null;
        const incomeDedProfile = p?.income_tax_deductions_status ?? null;
        const niDedFromTax = tax != null
            ? computeNationalInsuranceDeductionsRegistryDisplayHe({
                income_tax_deductions_enabled: tax.income_tax_deductions_enabled,
                income_tax_deductions_file_number: tax.income_tax_deductions_file_number,
                income_tax_deductions_frequency: tax.income_tax_deductions_frequency,
                income_tax_deductions_handling: tax.income_tax_deductions_handling,
            }, incomeDedProfile)
            : computeNationalInsuranceDeductionsRegistryDisplayHe(null, incomeDedProfile);
        const { hasPayroll, vatApplicable, advanceDue, niConfigured, niDeductionsConfigured, materialBroughtCell, incomeTaxAdvanceCell, payrollCell, } = seed;
        const material_brought_flag = materialBroughtCell.applicable ? materialBroughtCell.value : null;
        const payroll_flag = hasPayroll ? true : null;
        const annual_report_cell = annualReportCells.get(c.id) ?? {
            applicable: true,
            editable: canEditRegistry,
            tax_year: annualReportTaxYear,
            instance_id: null,
            operational_target_date: null,
            filing: {
                square_chrome: 'empty',
                tab_tax_year: annualReportTaxYear,
                filed_for_tab_tax_year: false,
                tab_submitted_on: null,
                can_open_modal: canEditRegistry,
                other_year_confirm_required_code: 'ANNUAL_OTHER_TAX_YEAR_CONFIRM_REQUIRED',
                modal: {
                    title_key: 'clientOperations.registry.reporting.annualCapital.annualTitle',
                    confirm_key: 'clientOperations.registry.reporting.annualCapital.filedAction',
                    cancel_key: 'clientOperations.registry.reporting.filing.cancel',
                    client_label_key: 'clientOperations.registry.reporting.filing.client',
                    tax_year_label_key: 'clientOperations.annual.taxYear',
                    filed_on_label_key: 'clientOperations.registry.reporting.filing.filedOn',
                    form_1301_label_key: 'clientOperations.registry.reporting.annualCapital.form1301',
                    additional_files_label_key: 'clientOperations.registry.reporting.annualCapital.additionalFiles',
                    tax_year: annualReportTaxYear,
                    tax_year_options: [{ tax_year: annualReportTaxYear, is_tab_year: true, already_filed: false, submitted_on: null }],
                    submitted_on: null,
                    files: [],
                },
            },
        };
        const capital_declaration_cell = capitalDeclarationCells.get(c.id) ?? {
            applicable: true,
            editable: canEditRegistry,
            instance_id: null,
            tax_year: null,
            operational_target_date: null,
            sequence_no: null,
            instance_status: null,
            assignment_state: 'unassigned',
            allowed_actions: {
                can_set_date: canEditRegistry,
                can_open_modal: canEditRegistry,
                can_file: canEditRegistry,
                can_open_new: false,
            },
            can_open: false,
            filing: {
                square_chrome: 'empty',
                square_visible: true,
                instance_id: null,
                sequence_no: null,
                filed: false,
                submitted_on: null,
                operational_target_date: null,
                can_open_modal: canEditRegistry,
                modal: {
                    title_key: 'clientOperations.registry.reporting.annualCapital.capitalTitle',
                    confirm_key: 'clientOperations.registry.reporting.annualCapital.filedAction',
                    cancel_key: 'clientOperations.registry.reporting.filing.cancel',
                    client_label_key: 'clientOperations.registry.reporting.filing.client',
                    due_date_label_key: 'clientOperations.registry.reporting.annualCapital.dueDate',
                    filed_on_label_key: 'clientOperations.registry.reporting.filing.filedOn',
                    files_label_key: 'clientOperations.registry.reporting.annualCapital.additionalFiles',
                    instance_id: null,
                    sequence_no: null,
                    operational_target_date: null,
                    submitted_on: null,
                    files: [],
                },
            },
        };
        // NI deductions: configured (= file) is due every month when configured (no separate cadence).
        const national_insurance_deductions_cell = buildNiDeductionsRegistryCellForClient({
            configured: niDeductionsConfigured,
            due: niDeductionsConfigured,
            periodFlags: niDeductionsPeriodFlagsByClient.get(c.id),
            cycleFacts: niDeductions126FactsByClient.get(c.id),
            operationalPeriodKey: selectedPeriodKey,
            earliestApplicablePeriodKey: earliestNiDeductionsApplicableByClient.get(c.id) ?? null,
        });
        const income_tax_deductions_cell = buildIncomeTaxDeductionsRegistryCell({
            configured: seed.incomeTaxDeductionsConfigured,
            due: seed.incomeTaxDeductionsDue,
            completed: incomeTaxDeductionsReportedByClient.get(c.id) ?? false,
            handling: seed.obligation.income_tax_deductions.handling,
        });
        const pcn_cell = resolvePcnRegistryCell({
            vat_due_type: tax?.vat_due_type ?? null,
            vat_applicable: vatApplicable,
        });
        const pcn_display = pcn_cell.display;
        const vat_status = vatFromTax ?? p?.vat_status ?? null;
        const income_tax_advance_status = formatIncomeTaxAdvanceRegistryFrequencyDisplayHe({
            enabled: seed.obligation.income_tax_advance.enabled,
            frequency: seed.obligation.income_tax_advance.frequency,
        });
        const national_insurance_status = niFromTax ?? p?.national_insurance_status ?? null;
        const national_insurance_deductions_status = niDedFromTax ?? p?.national_insurance_deductions_status ?? null;
        const income_tax_deductions_status = p?.income_tax_deductions_status ?? null;
        const assigned_handler_user_id = p?.assigned_handler_user_id ?? null;
        const material_cells = buildMaterialCells({
            vat: materialBroughtCell,
            income_tax_advance: incomeTaxAdvanceCell,
            payroll: payrollCell,
        });
        const manual_cell_statuses = buildManualStatusCapabilitiesForRow({
            clientId: c.id,
            columnKeys: paintableColumnKeys,
            customColumnKeys,
            statuses: manualStatusesByClientColumn,
            materialSquareCount: countMaterialOperationalSquares({
                vatApplicable: materialBroughtCell.configured,
                incomeTaxAdvanceApplicable: incomeTaxAdvanceCell.configured,
                payrollApplicable: payrollCell.configured,
            }),
            niDeductionsSquareCount: countNiDeductionsOperationalSquares({
                applicable: Boolean(national_insurance_deductions_cell.configured),
                form102Applicable: Boolean(national_insurance_deductions_cell.items?.['102']?.configured ??
                    national_insurance_deductions_cell.items?.['102']?.applicable),
                form100Applicable: Boolean(national_insurance_deductions_cell.items?.['100']?.configured ??
                    national_insurance_deductions_cell.items?.['100']?.applicable),
                form126Applicable: Boolean(national_insurance_deductions_cell.items?.['126']?.configured ??
                    national_insurance_deductions_cell.items?.['126']?.applicable),
            }),
            incomeTaxDeductionsSquareCount: income_tax_deductions_cell.configured ? 1 : 0,
        });
        const base = {
            client_id: c.id,
            client_name: c.display_name,
            created_at: c.created_at ?? null,
            tax_id: c.tax_id,
            business_type: bt,
            payroll_flag,
            material_brought_flag,
            period_applicability: {
                vat_applicable: vatApplicable,
                payroll_applicable: hasPayroll,
                income_tax_advance_applicable: advanceDue,
                income_tax_deductions_applicable: seed.incomeTaxDeductionsDue,
                national_insurance_applicable: niConfigured,
                national_insurance_deductions_applicable: niDeductionsConfigured,
                row_visible: snapshot?.row_visible ?? true,
            },
            material_brought_cell: materialBroughtCell,
            material_cells,
            annual_report_cell,
            capital_declaration_cell,
            national_insurance_deductions_cell,
            income_tax_deductions_cell,
            pcn_display,
            pcn_cell,
            vat_status,
            income_tax_advance_status,
            national_insurance_status,
            national_insurance_deductions_status,
            income_tax_deductions_status,
            assigned_handler_user_id,
            notes_cell_text_he: noteAgg.cell_text_he,
            operational_notes_count: noteAgg.count,
            vat_due_registry_display_he,
        };
        const mergedRow = mergeUserCustomCellsIntoRowPeriodAware({
            ...base,
            cells: buildRegistryRowCells({
                ...base,
                annual_report_display_he: formatOperationalDateDisplayHe(annual_report_cell.operational_target_date),
                capital_declaration_display_he: formatOperationalDateDisplayHe(capital_declaration_cell.operational_target_date),
                assigned_handler_display_he: formatAssignedFileEmployeesDisplay({
                    handlerUserId: assigned_handler_user_id,
                    handlerName: assigned_handler_user_id
                        ? (handlerDisplayByUserId.get(assigned_handler_user_id) ?? null)
                        : null,
                    grantedUserIds: grantedAssigneesByClient.get(c.id) ?? [],
                    nameByUserId: handlerDisplayByUserId,
                }).display,
            }),
            manual_cell_statuses,
            filter_facets: seed.filter_facets,
        }, visibleCustomColumns, customValuesByClientAndColumn);
        const assignedEmployees = formatAssignedFileEmployeesDisplay({
            handlerUserId: assigned_handler_user_id,
            handlerName: assigned_handler_user_id
                ? (handlerDisplayByUserId.get(assigned_handler_user_id) ?? null)
                : null,
            grantedUserIds: grantedAssigneesByClient.get(c.id) ?? [],
            nameByUserId: handlerDisplayByUserId,
        });
        const labeled = {
            ...mergedRow,
            cells: { ...mergedRow.cells, handler: assignedEmployees.display ?? '—' },
            assigned_employees: assignedEmployees,
            cell_label_keys: buildRegistryRowCellLabelKeys(mergedRow.cells),
        };
        return [
            attachReportingPresentationToRegistryRow({
                row: labeled,
                tax: tax
                    ? {
                        vat_type: tax.vat_type,
                        vat_due_type: tax.vat_due_type,
                        vat_frequency: tax.vat_frequency,
                        income_tax_advance_enabled: tax.income_tax_advance_enabled,
                    }
                    : null,
                facts: reportingDashboardLoad.factsByClient.get(c.id) ?? [],
                paymentFacts: reportingDashboardLoad.paymentFactsByClient.get(c.id) ?? [],
                calendarDueByKey: reportingDashboardLoad.calendarDueByKey,
                selectedPeriodKey,
                today: reportingDashboardLoad.today,
                payrollWorkflow: payrollWorkflowByClient.get(c.id) ?? null,
                niApplicable: niConfigured,
                niStandingOrderUntil: tax?.national_insurance_standing_order_until ?? null,
                niMonthSettings: niMonthSettingsByClient.get(c.id) ?? [],
                evidenceRows: filingEvidenceByClient.get(c.id) ?? [],
                reportingKpi: (() => {
                    const annual = resolveAnnualReportKpiFact({
                        hasSubmissionForTaxYear: annualSubmissionsByClient.has(c.id),
                    });
                    const capital = resolveCapitalDeclarationKpiFact({
                        open: capitalOpenByClient.get(c.id) ?? null,
                        datedCompleted: capitalCompletedByClient.get(c.id) ?? [],
                    });
                    return {
                        annual_required: annual.required,
                        annual_submitted: annual.submitted,
                        capital_required: capital.required,
                        capital_submitted: capital.submitted,
                    };
                })(),
            }),
        ];
    });
    markStage('presentation_row_build', presentationMs);
    const reportingPreviousPeriods = buildPreviousPeriodFactsFromLoad({
        selectedPeriodKey,
        previousPeriodKeys,
        load: reportingDashboardLoad,
        today: reportingDashboardLoad.today,
        taxByClient: new Map([...taxByClient.entries()].map(([clientId, tax]) => [
            clientId,
            {
                vat_type: tax.vat_type,
                vat_due_type: tax.vat_due_type,
                vat_frequency: tax.vat_frequency,
                income_tax_advance_enabled: tax.income_tax_advance_enabled,
            },
        ])),
    });
    return finishMaterialization(sharedInputs, builtRows, reportingPreviousPeriods, outstandingPaymentPeriodFactsFromLoad(reportingDashboardLoad), clientsNeedingSetup);
}
export async function getClientOperationsCase(ctx, clientId, options) {
    const caseStarted = Date.now();
    const stage_timings = {};
    const timed = async (name, promise) => {
        const started = Date.now();
        try {
            return await promise;
        }
        finally {
            stage_timings[name] = Date.now() - started;
        }
    };
    const orgId = assertOrg(ctx);
    if (isCurrentAuthorizedClient(orgId, clientId)) {
        stage_timings.acl = 0;
    }
    else {
        await timed('acl', assertCanAccessClientFromContext(ctx, clientId));
        enterAuthorizedClient(orgId, clientId);
    }
    const chartView = options?.feesPriceChartView ?? 'last_15';
    const historyOpen = options?.historyOpenSection ?? null;
    // GET case is strictly read-only: no recompute, no folder/profile seeding.
    // Recompute stays on named commands and the night pass. Command refresh
    // also uses this read path so it cannot mutate again.
    // Core client row, handler options, and every tab start together — none of the tab
    // readers need the first_db result to query (they filter by org+client themselves).
    const firstDbP = timed('first_db_client_contact_profile', Promise.all([
        supabaseAdmin
            .from('clients')
            .select('id, display_name, tax_id, status, email, phone, address, city, notes, treatment_started_on, business_opened_on, ended_at')
            .eq('organization_id', orgId)
            .eq('id', clientId)
            .single(),
        supabaseAdmin
            .from('client_contacts')
            .select('full_name, email, phone, title')
            .eq('organization_id', orgId)
            .eq('client_id', clientId)
            .eq('is_primary', true)
            .maybeSingle(),
        supabaseAdmin
            .from('client_operational_profiles')
            .select(PROFILE_SELECT)
            .eq('organization_id', orgId)
            .eq('client_id', clientId)
            .maybeSingle(),
    ]));
    const handlerNamesP = firstDbP.then(([, , profileRow]) => {
        const handlerId = profileRow.data?.assigned_handler_user_id ?? null;
        return handlerId
            ? loadMemberDisplayNamesByUserIds([handlerId])
            : Promise.resolve(new Map());
    });
    const [[{ data: client, error: clientErr }, { data: primaryContact }, { data: profile }], handlerDisplayMap, handlerEligible, [tax_settings, accounting, accounting_settings_tab, fees_tab, payroll_tab, annual_tab, capital_declaration_tab, client_documents_tab, client_history_tab, docflowVisible,], client_obligations_tab, client_tasks_tab,] = await Promise.all([
        firstDbP,
        handlerNamesP,
        timed('handlers_eligible', listActiveHandlerEligibleMembers(orgId)),
        Promise.all([
            timed('tab_tax_settings', getClientTaxSettings(ctx, clientId)),
            timed('tab_business_profile', getClientBusinessProfileSection(ctx, clientId)),
            timed('tab_accounting', getAccountingSettingsTabReadModel(ctx, clientId, { readOnly: true })),
            timed('tab_fees', getFeesTabReadModel(ctx, clientId, chartView, { readOnly: true })),
            timed('tab_payroll', getPayrollTabReadModel(ctx, clientId, { readOnly: true })),
            timed('tab_annual', getAnnualTabReadModel(ctx, clientId, undefined, { readOnly: true, skipClientCheck: true })),
            timed('tab_capital', getAnnualTabReadModel(ctx, clientId, 'capital_declaration', { readOnly: true, skipClientCheck: true })),
            timed('tab_documents', getClientDocumentsTabReadModel(ctx, clientId, {
                readOnly: true,
                skipEnsureDefaultFolders: true,
            })),
            timed('tab_history', getClientHistoryTabReadModel(ctx, clientId, historyOpen)),
            timed('module_docflow', orgHasActiveModule(orgId, 'docflow')),
        ]),
        timed('tab_obligations', getClientObligationsTabReadModel(ctx, clientId)),
        timed('tab_tasks', getClientTasksTabReadModel(ctx, clientId)),
    ]);
    if (clientErr) {
        if (clientErr.code === 'PGRST116' || !client)
            throw forbidden('Client not found');
        const errMsg = 'message' in clientErr ? String(clientErr.message ?? '') : '';
        throw new AppError(500, errMsg || 'clients query failed', 'SUPABASE_ERROR');
    }
    if (!client)
        throw forbidden('Client not found');
    const handlerId = profile?.assigned_handler_user_id ?? null;
    const assignedHandlerFullName = handlerId ? handlerDisplayMap.get(handlerId) ?? null : null;
    const handler_user_options = handlerEligible.map((m) => ({
        user_id: m.user_id,
        email: m.email,
        display_name: m.display_name,
    }));
    recordRequestStageTimings({ ...stage_timings, aggregate: Date.now() - caseStarted });
    logClientOperationsTiming({
        event: 'client_operations_case_aggregate',
        duration_ms: Date.now() - caseStarted,
        stage_timings,
        organization_id: orgId,
    });
    return {
        client: {
            id: client.id,
            client_name: client.display_name,
            tax_id: client.tax_id,
            status: client.status ?? null,
            started_at: client.treatment_started_on ?? null,
            business_opened_on: client.business_opened_on ?? null,
            ended_at: client.ended_at ?? null,
            email: client.email ?? null,
            phone: client.phone ?? null,
            address: client.address ?? null,
            city: client.city ?? null,
            notes: client.notes ?? null,
        },
        primary_contact: primaryContact
            ? {
                full_name: primaryContact.full_name ?? null,
                email: primaryContact.email ?? null,
                phone: primaryContact.phone ?? null,
                title: primaryContact.title ?? null,
            }
            : null,
        handler_user_options,
        profile: (() => {
            const p = profile;
            return {
                business_type: p?.business_type ?? null,
                payroll_flag: p?.payroll_flag ?? null,
                material_brought_flag: p?.material_brought_flag ?? null,
                vat_status: p?.vat_status ?? null,
                income_tax_advance_status: p?.income_tax_advance_status ?? null,
                national_insurance_status: p?.national_insurance_status ?? null,
                national_insurance_deductions_status: p?.national_insurance_deductions_status ?? null,
                income_tax_deductions_status: p?.income_tax_deductions_status ?? null,
                assigned_handler_user_id: p?.assigned_handler_user_id ?? null,
                assigned_handler_user_full_name: assignedHandlerFullName,
                notes_summary: p?.notes_summary ?? null,
                salary_data_received_flag: p?.salary_data_received_flag ?? null,
                income_data_received_flag: p?.income_data_received_flag ?? null,
            };
        })(),
        tax_settings,
        tax_tab: buildTaxTabWorkspaceReadModel(tax_settings),
        accounting,
        accounting_settings_tab,
        fees_tab,
        payroll_tab,
        annual_tab,
        capital_declaration_tab,
        client_documents_tab,
        client_history_tab,
        client_obligations_tab,
        client_tasks_tab,
        docflow_tab: { visible: docflowVisible },
    };
}
const MODULE_ID_TTL_MS = 30_000;
const moduleIdByCodeCache = new Map();
async function orgHasActiveModule(orgId, moduleCode) {
    const cached = moduleIdByCodeCache.get(moduleCode);
    let moduleId = cached && cached.expiresAtMs > Date.now() ? cached.id : '';
    if (!moduleId) {
        const { data: mod } = await supabaseAdmin
            .from('modules')
            .select('id')
            .eq('code', moduleCode)
            .maybeSingle();
        moduleId = typeof mod?.id === 'string' ? mod.id : '';
        if (moduleId)
            moduleIdByCodeCache.set(moduleCode, { id: moduleId, expiresAtMs: Date.now() + MODULE_ID_TTL_MS });
    }
    if (!moduleId)
        return false;
    const { data: row } = await supabaseAdmin
        .from('organization_modules')
        .select('id')
        .eq('organization_id', orgId)
        .eq('module_id', moduleId)
        .eq('status', 'active')
        .maybeSingle();
    return Boolean(row);
}
const ALLOWED_BUSINESS_TYPES = new Set(['עוסק פטור', 'עוסק מורשה', 'שותפות', 'חברה', 'תאגיד', 'אחר']);
const ALLOWED_CLIENT_STATUSES = new Set(['active', 'inactive', 'pending']);
function normalizeOptionalString(v) {
    if (v === undefined)
        return null;
    if (v === null)
        return null;
    if (typeof v !== 'string')
        return null;
    const s = v.trim();
    return s === '' ? null : s;
}
/** Empty incoming contact must not wipe a stored clients.email / clients.phone value. */
function coalesceContactField(incoming, existing) {
    if (incoming === undefined)
        return existing ?? null;
    const n = normalizeOptionalString(incoming);
    if (!n)
        return existing ?? null;
    return n;
}
function parseAddressCombined(addressText) {
    const trimmed = addressText.trim();
    if (!trimmed)
        return { street: null, city: null };
    // UI uses ` · ` between address and city.
    const partsByMiddleDot = trimmed.split(' · ').map((p) => p.trim()).filter(Boolean);
    if (partsByMiddleDot.length >= 2) {
        const city = partsByMiddleDot[partsByMiddleDot.length - 1] ?? null;
        const street = partsByMiddleDot.slice(0, -1).join(' · ') || null;
        return { street, city };
    }
    // Fallback: split on middle dot with optional spaces.
    const partsByDot = trimmed.split(/\s*·\s*/g).map((p) => p.trim()).filter(Boolean);
    if (partsByDot.length >= 2) {
        const city = partsByDot[partsByDot.length - 1] ?? null;
        const street = partsByDot.slice(0, -1).join(' · ') || null;
        return { street, city };
    }
    return { street: trimmed, city: null };
}
function parseEndedAtDate(dateValue) {
    if (dateValue === undefined)
        return null;
    if (dateValue === null)
        return null;
    if (typeof dateValue !== 'string')
        return null;
    const s = dateValue.trim();
    if (!s)
        return null;
    const iso = new Date(`${s}T00:00:00.000Z`).toISOString();
    return iso;
}
function resolveOptionalIsoDateOnly(value, existing, field) {
    if (value === undefined)
        return existing ?? null;
    if (value === null || (typeof value === 'string' && !value.trim()))
        return null;
    const parsed = parseIsoDateOnly(value);
    if (!parsed)
        throw badRequest(`Invalid ${field}`);
    return parsed;
}
/**
 * Save only the "פרטי לקוח" first-tab fields (clients + client_operational_profiles + primary client contact).
 * Backend owns all validations and uniqueness rules.
 * Security: assigned_handler_user_id is NOT writable here for Staff — use assign_client_handler.
 */
export async function updateClientOperationsClientProfile(ctx, clientId, body) {
    const orgId = assertOrg(ctx);
    if (!isCurrentAuthorizedClient(orgId, clientId)) {
        await assertCanAccessClientFromContext(ctx, clientId);
        enterAuthorizedClient(orgId, clientId);
    }
    const clientName = String(body.client_name ?? '').trim();
    const taxId = String(body.government_id ?? '').trim();
    const businessType = String(body.business_type ?? '').trim();
    const status = String(body.status ?? '').trim();
    if (!clientName)
        throw badRequest('שם לקוח is required');
    if (!taxId)
        throw badRequest('ת.ז / ח.פ is required');
    if (!businessType)
        throw badRequest('סוג עסק is required');
    if (!ALLOWED_BUSINESS_TYPES.has(businessType))
        throw badRequest('Invalid business type');
    if (!status || !ALLOWED_CLIENT_STATUSES.has(status))
        throw badRequest('Invalid client status');
    const [{ data: existingClient }, { data: existingProfile }] = await Promise.all([
        supabaseAdmin
            .from('clients')
            .select('id, display_name, tax_id, status, email, phone, address, city, ended_at, treatment_started_on, business_opened_on')
            .eq('organization_id', orgId)
            .eq('id', clientId)
            .maybeSingle(),
        supabaseAdmin
            .from('client_operational_profiles')
            .select('assigned_handler_user_id, business_type')
            .eq('organization_id', orgId)
            .eq('client_id', clientId)
            .maybeSingle(),
    ]);
    if (!existingClient)
        throw forbidden('Client not found');
    // Enforce uniqueness of tax_id (government_id) within org.
    if (taxId !== existingClient.tax_id) {
        const { data: dup } = await supabaseAdmin
            .from('clients')
            .select('id')
            .eq('organization_id', orgId)
            .eq('tax_id', taxId)
            .maybeSingle();
        if (dup)
            throw conflict('A client with this tax ID (HP) already exists');
    }
    const phone = coalesceContactField(body.phone, existingClient.phone);
    const email = coalesceContactField(body.email, existingClient.email);
    const newPhone = phone?.trim() ?? null;
    const newEmail = email?.trim() ?? null;
    if (!newPhone && !newEmail) {
        throw badRequest('Client must have at least one contact method: phone or email.');
    }
    const endedAt = body.ended_at !== undefined ? parseEndedAtDate(body.ended_at) : (existingClient.ended_at ?? null);
    const treatmentStartedOn = resolveOptionalIsoDateOnly(body.treatment_started_on, existingClient.treatment_started_on ?? null, 'treatment_started_on');
    // Privilege escalation guard: Staff/Viewer cannot change responsible handler via update_profile.
    const previousHandler = existingProfile?.assigned_handler_user_id ?? null;
    let assigned_handler_user_id = previousHandler;
    if (body.assigned_handler_user_id !== undefined) {
        const requested = body.assigned_handler_user_id ? String(body.assigned_handler_user_id) : null;
        if (requested !== previousHandler) {
            if (!canManageClientHandlerAssignment(ctx.membership?.roleCode)) {
                throw forbidden('Only Owner or Admin may change assigned handler', 'CLIENT_HANDLER_ASSIGNMENT_FORBIDDEN');
            }
            if (requested)
                await assertUserIsActiveHandlerEligible(orgId, requested);
            const { assertNoIncompatibleActiveTodosForHandlerChange } = await import('./client-operations-todo.service.js');
            await assertNoIncompatibleActiveTodosForHandlerChange({
                organizationId: orgId,
                clientId,
                afterHandlerUserId: requested,
            });
            assigned_handler_user_id = requested;
        }
    }
    const addressCombined = body.address !== undefined ? body.address : null;
    const combined = addressCombined !== undefined && addressCombined !== null
        ? String(addressCombined)
        : [existingClient.address, existingClient.city].filter(Boolean).join(' · ');
    const parsedAddress = parseAddressCombined(combined || '');
    // 1) Update clients table fields.
    const { data: updatedClient, error: updateClientError } = await supabaseAdmin
        .from('clients')
        .update({
        updated_at: new Date().toISOString(),
        display_name: clientName,
        tax_id: taxId,
        status,
        email: newEmail,
        phone: newPhone,
        address: parsedAddress.street,
        city: parsedAddress.city,
        ended_at: endedAt,
        treatment_started_on: treatmentStartedOn,
    })
        .eq('organization_id', orgId)
        .eq('id', clientId)
        .select()
        .maybeSingle();
    if (updateClientError || !updatedClient) {
        console.error('[client-operations] profile update failed', updateClientError?.message ?? 'unknown');
        throw new AppError(500, PUBLIC_DATABASE_ERROR_MESSAGE, 'CLIENT_PROFILE_UPDATE_FAILED');
    }
    // 2) Update module profile: business type + assigned handler.
    await supabaseAdmin.from('client_operational_profiles').upsert({
        organization_id: orgId,
        client_id: clientId,
        business_type: businessType,
        assigned_handler_user_id: assigned_handler_user_id,
        updated_at: new Date().toISOString(),
    }, { onConflict: 'organization_id,client_id' });
    await syncVatPaturForOsekPaturBusinessType(ctx, clientId, businessType);
    // 3) Update primary contact full_name (and optionally phone/email for display consistency).
    const { data: primaryContact } = await supabaseAdmin
        .from('client_contacts')
        .select('id, full_name')
        .eq('organization_id', orgId)
        .eq('client_id', clientId)
        .eq('is_primary', true)
        .maybeSingle();
    if (body.contact_person !== undefined) {
        const contactFullName = normalizeOptionalString(body.contact_person);
        // Allow profile save when contact name is blank; keep existing primary contact name unchanged.
        if (contactFullName) {
            if (primaryContact) {
                await supabaseAdmin
                    .from('client_contacts')
                    .update({
                    full_name: contactFullName,
                    email: newEmail,
                    phone: newPhone,
                    updated_at: new Date().toISOString(),
                })
                    .eq('id', primaryContact.id)
                    .eq('organization_id', orgId);
            }
            else {
                await supabaseAdmin.from('client_contacts').insert({
                    organization_id: orgId,
                    client_id: clientId,
                    full_name: contactFullName,
                    email: newEmail,
                    phone: newPhone,
                    title: null,
                    is_primary: true,
                    status: 'active',
                    created_by: ctx.user.id,
                });
            }
        }
    }
    const changes = {};
    if (String(existingClient.display_name ?? '').trim() !== clientName) {
        changes.display_name = { before: existingClient.display_name, after: clientName };
    }
    if (String(existingClient.tax_id ?? '').trim() !== taxId) {
        changes.tax_id = { before: existingClient.tax_id, after: taxId };
    }
    if (String(existingClient.status ?? '').trim() !== status) {
        changes.status = { before: existingClient.status, after: status };
    }
    if ((existingClient.email ?? null) !== newEmail)
        changes.email = { before: existingClient.email, after: newEmail };
    if ((existingClient.phone ?? null) !== newPhone)
        changes.phone = { before: existingClient.phone, after: newPhone };
    if ((existingClient.ended_at ?? null) !== endedAt)
        changes.ended_at = { before: existingClient.ended_at, after: endedAt };
    const prevTreatment = existingClient.treatment_started_on ?? null;
    if ((prevTreatment ?? null) !== treatmentStartedOn) {
        changes.treatment_started_on = { before: prevTreatment, after: treatmentStartedOn };
    }
    if ((existingClient.address ?? null) !== parsedAddress.street || (existingClient.city ?? null) !== parsedAddress.city) {
        changes.address = { before: { street: existingClient.address, city: existingClient.city }, after: parsedAddress };
    }
    const prevBt = existingProfile?.business_type ?? null;
    if (prevBt !== businessType)
        changes.business_type = { before: prevBt, after: businessType };
    if ((existingProfile?.assigned_handler_user_id ?? null) !== assigned_handler_user_id) {
        changes.assigned_handler_user_id = {
            before: existingProfile?.assigned_handler_user_id ?? null,
            after: assigned_handler_user_id,
        };
    }
    if (body.contact_person !== undefined) {
        const contactFullName = normalizeOptionalString(body.contact_person);
        const prevName = primaryContact?.full_name ?? null;
        if (contactFullName !== prevName) {
            changes.primary_contact_full_name = { before: prevName, after: contactFullName };
        }
    }
    if (Object.keys(changes).length > 0) {
        await writeAudit({
            organizationId: orgId,
            actorUserId: ctx.user.id,
            moduleCode: 'client-operations',
            entityType: 'client_operations_workspace_profile',
            entityId: clientId,
            action: AUDIT_ACTIONS.CLIENT_OPERATIONS_WORKSPACE_PROFILE_UPDATED,
            payload: { client_id: clientId, changes },
        });
    }
}
async function upsertAssignedHandler(params) {
    const { data: existing } = await supabaseAdmin
        .from('client_operational_profiles')
        .select('assigned_handler_user_id, business_type')
        .eq('organization_id', params.organizationId)
        .eq('client_id', params.clientId)
        .maybeSingle();
    const before = existing?.assigned_handler_user_id ?? null;
    const after = params.assignedHandlerUserId;
    if (before === after)
        return { before, after };
    const now = new Date().toISOString();
    if (existing) {
        const { error } = await supabaseAdmin
            .from('client_operational_profiles')
            .update({ assigned_handler_user_id: after, updated_at: now })
            .eq('organization_id', params.organizationId)
            .eq('client_id', params.clientId);
        if (error)
            throw new AppError(500, error.message || 'Failed to update handler', 'SUPABASE_ERROR');
    }
    else {
        const { error } = await supabaseAdmin.from('client_operational_profiles').insert({
            organization_id: params.organizationId,
            client_id: params.clientId,
            assigned_handler_user_id: after,
            business_type: null,
            created_at: now,
            updated_at: now,
        });
        if (error)
            throw new AppError(500, error.message || 'Failed to create profile for handler', 'SUPABASE_ERROR');
    }
    return { before, after };
}
/**
 * Named security-sensitive command: assign / reassign / unassign responsible handler.
 * Owner/Admin only. Updates responsibility only — does not grant or remove visibility.
 */
export async function assignClientHandler(ctx, params) {
    const orgId = assertOrg(ctx);
    if (!canManageClientHandlerAssignment(ctx.membership?.roleCode)) {
        throw forbidden('Only Owner or Admin may assign client handlers', 'CLIENT_HANDLER_ASSIGNMENT_FORBIDDEN');
    }
    const clientId = String(params.client_id ?? '').trim();
    if (!clientId)
        throw badRequest('client_id required');
    const { data: client } = await supabaseAdmin
        .from('clients')
        .select('id')
        .eq('organization_id', orgId)
        .eq('id', clientId)
        .maybeSingle();
    if (!client)
        throw forbidden('Client not found');
    const handlerId = params.assigned_handler_user_id == null || String(params.assigned_handler_user_id).trim() === ''
        ? null
        : String(params.assigned_handler_user_id).trim();
    if (handlerId)
        await assertUserIsActiveHandlerEligible(orgId, handlerId);
    // Peek current handler to know if change is needed; block before write when ToDos conflict.
    const { data: existingProfile } = await supabaseAdmin
        .from('client_operational_profiles')
        .select('assigned_handler_user_id')
        .eq('organization_id', orgId)
        .eq('client_id', clientId)
        .maybeSingle();
    const before = existingProfile?.assigned_handler_user_id ??
        null;
    if (before !== handlerId) {
        const { assertNoIncompatibleActiveTodosForHandlerChange } = await import('./client-operations-todo.service.js');
        await assertNoIncompatibleActiveTodosForHandlerChange({
            organizationId: orgId,
            clientId,
            afterHandlerUserId: handlerId,
        });
    }
    const { before: beforeWritten, after } = await upsertAssignedHandler({
        organizationId: orgId,
        clientId,
        assignedHandlerUserId: handlerId,
    });
    if (beforeWritten !== after) {
        await writeAudit({
            organizationId: orgId,
            actorUserId: ctx.user.id,
            moduleCode: 'client-operations',
            entityType: 'client_operational_profile',
            entityId: clientId,
            action: AUDIT_ACTIONS.CLIENT_OPERATIONS_CLIENT_HANDLER_ASSIGNED,
            payload: {
                client_id: clientId,
                before_handler_user_id: beforeWritten,
                after_handler_user_id: after,
            },
        });
    }
    return getClientOperationsCase(ctx, clientId);
}
/**
 * Named Owner/Admin bulk assignment. Validates all clients, applies handler, one audit event.
 */
export async function bulkAssignClientHandler(ctx, params) {
    const orgId = assertOrg(ctx);
    if (!canManageClientHandlerAssignment(ctx.membership?.roleCode)) {
        throw forbidden('Only Owner or Admin may assign client handlers', 'CLIENT_HANDLER_ASSIGNMENT_FORBIDDEN');
    }
    const rawIds = Array.isArray(params.client_ids) ? params.client_ids : [];
    const clientIds = [...new Set(rawIds.map((id) => String(id ?? '').trim()).filter(Boolean))];
    if (!clientIds.length)
        throw badRequest('client_ids required');
    if (clientIds.length > 500)
        throw badRequest('client_ids exceeds maximum of 500');
    const handlerId = params.assigned_handler_user_id == null || String(params.assigned_handler_user_id).trim() === ''
        ? null
        : String(params.assigned_handler_user_id).trim();
    if (handlerId)
        await assertUserIsActiveHandlerEligible(orgId, handlerId);
    const { data: owned } = await supabaseAdmin
        .from('clients')
        .select('id')
        .eq('organization_id', orgId)
        .in('id', clientIds);
    const ownedIds = new Set((owned ?? []).map((r) => String(r.id)));
    if (ownedIds.size !== clientIds.length) {
        throw forbidden('One or more clients were not found in this organization');
    }
    const { assertNoIncompatibleActiveTodosForHandlerChange } = await import('./client-operations-todo.service.js');
    for (const clientId of clientIds) {
        await assertNoIncompatibleActiveTodosForHandlerChange({
            organizationId: orgId,
            clientId,
            afterHandlerUserId: handlerId,
        });
    }
    const updated = [];
    const unchanged = [];
    const details = [];
    for (const clientId of clientIds) {
        const { before, after } = await upsertAssignedHandler({
            organizationId: orgId,
            clientId,
            assignedHandlerUserId: handlerId,
        });
        details.push({ client_id: clientId, before, after });
        if (before === after)
            unchanged.push(clientId);
        else
            updated.push(clientId);
    }
    await writeAudit({
        organizationId: orgId,
        actorUserId: ctx.user.id,
        moduleCode: 'client-operations',
        entityType: 'client_operational_profile',
        entityId: orgId,
        action: AUDIT_ACTIONS.CLIENT_OPERATIONS_CLIENT_HANDLER_BULK_ASSIGNED,
        payload: {
            assigned_handler_user_id: handlerId,
            updated_client_ids: updated,
            unchanged_client_ids: unchanged,
            changes: details.filter((d) => d.before !== d.after),
        },
    });
    return {
        organization_id: orgId,
        assigned_handler_user_id: handlerId,
        updated_client_ids: updated,
        unchanged_client_ids: unchanged,
    };
}
