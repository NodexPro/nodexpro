import { lazy, Suspense, useEffect, useState } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider } from './contexts/AuthContext';
import { RequireAuth } from './components/guards/RequireAuth';
import { RequireOrg } from './components/guards/RequireOrg';
import { AppShell } from './components/layout/AppShell';
import { Login } from './pages/Login';
import { ForgotPassword } from './pages/ForgotPassword';
import { ResetPassword } from './pages/ResetPassword';
import { AuthConfirm } from './pages/AuthConfirm';
import { Register } from './pages/Register';
import { CreateOrganization } from './pages/CreateOrganization';
import { SelectOrganization } from './pages/SelectOrganization';
import { Dashboard } from './pages/Dashboard';
import { Settings } from './pages/Settings';
import { UsersRoles } from './pages/UsersRoles';
import { Modules } from './pages/Modules';
import { Billing } from './pages/Billing';
import { ExampleModulePage } from './pages/ExampleModulePage';
import { Clients } from './pages/Clients';
import { ClientCard } from './pages/ClientCard';
import { Documents } from './pages/Documents';
import { DocumentCard } from './pages/DocumentCard';
import { InviteAccept } from './pages/InviteAccept';
import { ClientPortalInvite } from './pages/ClientPortalInvite';
import { ClientPortalDocflow } from './pages/ClientPortalDocflow';
import { PlatformOwnerLogin } from './pages/PlatformOwnerLogin';
import { PlatformOwnerLegalControl } from './pages/PlatformOwnerLegalControl';
import { PlatformOwnerTaxesPage } from './pages/PlatformOwnerTaxesPage';
import { PlatformOwnerShell } from './pages/PlatformOwnerShell';
import { PlatformOwnerCurrenciesPage } from './pages/PlatformOwnerCurrenciesPage';
import { PlatformOwnerLanguagesPage } from './pages/PlatformOwnerLanguagesPage';
import { PlatformOwnerSecurityPage } from './pages/PlatformOwnerSecurityPage';
import { PlatformOwnerPaymentsPage } from './pages/PlatformOwnerPaymentsPage';
import { OfficePaymentsPage } from './pages/OfficePaymentsPage';
import { VerifyAdditionalEmail } from './pages/VerifyAdditionalEmail';
import { PlatformOwnerModulesPage } from './pages/owner-modules/PlatformOwnerModulesPage';
import { PlatformOwnerModuleDetailPage } from './pages/owner-modules/PlatformOwnerModuleDetailPage';
import { LandingPage } from './pages/LandingPage';
import { LandingClientOperationsPage } from './pages/LandingClientOperationsPage';
import { I18nProvider } from './i18n/I18nProvider';
import { ClientOperationsRouteErrorBoundary } from './components/client-operations/ClientOperationsRouteErrorBoundary';

const ClientOperationsRegistry = lazy(() =>
  import('./pages/ClientOperationsRegistry').then((m) => ({ default: m.ClientOperationsRegistry })),
);
const ClientOperationsClientCase = lazy(() =>
  import('./pages/ClientOperationsClientCase').then((m) => ({ default: m.ClientOperationsClientCase })),
);
const WorkEngineQueue = lazy(() =>
  import('./pages/WorkEngineQueue').then((m) => ({ default: m.WorkEngineQueue })),
);
const IncomeWorkspacePage = lazy(() =>
  import('./pages/IncomeWorkspacePage').then((m) => ({ default: m.IncomeWorkspacePage })),
);
const AccountingEntriesWorkspacePage = lazy(() =>
  import('./pages/AccountingEntriesWorkspacePage').then((m) => ({
    default: m.AccountingEntriesWorkspacePage,
  })),
);
const DocflowCommunicationReviewPage = lazy(() =>
  import('./pages/DocflowCommunicationReviewPage').then((m) => ({
    default: m.DocflowCommunicationReviewPage,
  })),
);
const DocflowInvitesManagementPage = lazy(() =>
  import('./pages/DocflowInvitesManagementPage').then((m) => ({ default: m.DocflowInvitesManagementPage })),
);
const DocflowMessengerPage = lazy(() =>
  import('./pages/DocflowMessengerPage').then((m) => ({ default: m.DocflowMessengerPage })),
);

function RouteChunkFallback() {
  return <p className="nx-we-queue__subtitle">טוען…</p>;
}

function PwaUpdatePrompt() {
  const [waitingWorker, setWaitingWorker] = useState<ServiceWorker | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
    let disposed = false;

    const onControllerChange = () => {
      window.location.reload();
    };

    const register = async () => {
      try {
        const reg = await navigator.serviceWorker.register('/sw.js');
        if (disposed) return;

        if (reg.waiting) {
          setWaitingWorker(reg.waiting);
        }

        reg.addEventListener('updatefound', () => {
          const installing = reg.installing;
          if (!installing) return;
          installing.addEventListener('statechange', () => {
            if (installing.state === 'installed' && navigator.serviceWorker.controller) {
              setWaitingWorker(reg.waiting ?? installing);
            }
          });
        });
      } catch {
        // Ignore registration errors - app still works without offline shell.
      }
    };

    navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);
    void register();

    return () => {
      disposed = true;
      navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
    };
  }, []);

  if (!waitingWorker) return null;

  return (
    <div
      style={{
        position: 'fixed',
        insetInlineStart: 12,
        insetInlineEnd: 12,
        bottom: 12,
        zIndex: 9999,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 10,
        background: '#111827',
        color: '#F9FAFB',
        border: '1px solid #374151',
        borderRadius: 10,
        padding: '10px 12px',
        boxShadow: '0 8px 24px rgba(0,0,0,0.28)',
      }}
      role="status"
      aria-live="polite"
    >
      <span style={{ fontSize: 13.5 }}>New version available - refresh</span>
      <button
        type="button"
        className="nx-btn nx-btn-taxes-compact"
        onClick={() => waitingWorker.postMessage({ type: 'SKIP_WAITING' })}
      >
        Refresh
      </button>
    </div>
  );
}

function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<LandingPage />} />
      <Route path="/modules/client-operations" element={<LandingClientOperationsPage />} />
      <Route path="/login" element={<Login />} />
      <Route path="/auth/confirm" element={<AuthConfirm />} />
      <Route path="/auth/callback" element={<AuthConfirm />} />
      <Route path="/verify-additional-email" element={<VerifyAdditionalEmail />} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/reset-password" element={<ResetPassword />} />
      <Route path="/platform-owner/login" element={<PlatformOwnerLogin />} />
      <Route path="/platform-owner" element={<PlatformOwnerShell />}>
        <Route index element={<Navigate to="legal-control" replace />} />
        <Route path="legal-control" element={<PlatformOwnerLegalControl />} />
        <Route path="taxes" element={<PlatformOwnerTaxesPage />} />
        <Route path="modules" element={<PlatformOwnerModulesPage />} />
        <Route path="modules/:moduleCode" element={<PlatformOwnerModuleDetailPage />} />
        <Route path="currencies" element={<PlatformOwnerCurrenciesPage />} />
        <Route path="languages" element={<PlatformOwnerLanguagesPage />} />
        <Route path="security" element={<PlatformOwnerSecurityPage />} />
        <Route path="payments" element={<PlatformOwnerPaymentsPage />} />
      </Route>
      <Route path="/register" element={<Register />} />
      <Route path="/invite/accept" element={<InviteAccept />} />
      <Route path="/invite/:token" element={<ClientPortalInvite />} />
      <Route path="/client-portal/invite/:token" element={<ClientPortalInvite />} />
      <Route path="/client-portal/docflow" element={<ClientPortalDocflow />} />
      <Route path="/onboarding" element={<RequireAuth><CreateOrganization /></RequireAuth>} />
      <Route path="/select-org" element={<RequireAuth><SelectOrganization /></RequireAuth>} />
      <Route element={<RequireAuth><RequireOrg><AppShell /></RequireOrg></RequireAuth>}>
        <Route path="dashboard" element={<Dashboard />} />
        <Route path="settings" element={<Settings />} />
        <Route path="settings/payments" element={<OfficePaymentsPage />} />
        <Route path="users-roles" element={<UsersRoles />} />
        <Route path="clients" element={<Clients />} />
        <Route path="clients/:clientId" element={<ClientCard />} />
        <Route path="documents" element={<Documents />} />
        <Route path="documents/:documentId" element={<DocumentCard />} />
        <Route
          path="accounting-base"
          element={
            <Suspense fallback={<RouteChunkFallback />}>
              <AccountingEntriesWorkspacePage />
            </Suspense>
          }
        />
        <Route path="modules" element={<Modules />} />
        <Route path="billing" element={<Billing />} />
        <Route path="m/example" element={<ExampleModulePage />} />
        <Route
          path="m/docflow/invites"
          element={
            <Suspense fallback={<RouteChunkFallback />}>
              <DocflowInvitesManagementPage />
            </Suspense>
          }
        />
        <Route
          path="m/docflow/review"
          element={
            <Suspense fallback={<RouteChunkFallback />}>
              <DocflowCommunicationReviewPage />
            </Suspense>
          }
        />
        <Route
          path="m/docflow/messenger"
          element={
            <Suspense fallback={<RouteChunkFallback />}>
              <DocflowMessengerPage />
            </Suspense>
          }
        />
        <Route
          path="m/income"
          element={
            <Suspense fallback={<RouteChunkFallback />}>
              <IncomeWorkspacePage />
            </Suspense>
          }
        />
        <Route
          path="m/client-operations"
          element={
            <ClientOperationsRouteErrorBoundary>
              <Suspense fallback={<RouteChunkFallback />}>
                <ClientOperationsRegistry />
              </Suspense>
            </ClientOperationsRouteErrorBoundary>
          }
        />
        <Route
          path="m/client-operations/clients/:clientId"
          element={
            <ClientOperationsRouteErrorBoundary>
              <Suspense fallback={<RouteChunkFallback />}>
                <ClientOperationsClientCase />
              </Suspense>
            </ClientOperationsRouteErrorBoundary>
          }
        />
        <Route
          path="work-engine/queue"
          element={
            <Suspense fallback={<RouteChunkFallback />}>
              <WorkEngineQueue />
            </Suspense>
          }
        />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <PwaUpdatePrompt />
      <I18nProvider>
        <AuthProvider>
          <AppRoutes />
        </AuthProvider>
      </I18nProvider>
    </BrowserRouter>
  );
}
