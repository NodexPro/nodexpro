import './styles/nx-typography.css';
import {
  Component,
  lazy,
  Suspense,
  useEffect,
  useState,
  type ComponentType,
  type ErrorInfo,
  type ReactNode,
} from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider } from './contexts/AuthContext';
import { RequireAuth } from './components/guards/RequireAuth';
import { RequireOrg } from './components/guards/RequireOrg';
import { AppShell } from './components/layout/AppShell';
import { I18nProvider } from './i18n/I18nProvider';
import { ClientOperationsRouteErrorBoundary } from './components/client-operations/ClientOperationsRouteErrorBoundary';

function lazyPage<M extends Record<string, unknown>>(
  loader: () => Promise<M>,
  exportName: keyof M,
) {
  return lazy(() =>
    loader().then((mod) => ({ default: mod[exportName] as unknown as ComponentType })),
  );
}

const LandingPage = lazyPage(() => import('./pages/LandingPage'), 'LandingPage');
const OfficeMailComposePage = lazyPage(
  () => import('./pages/OfficeMailComposePage'),
  'OfficeMailComposePage',
);
const ClientSecureDocumentIntakePage = lazyPage(
  () => import('./pages/ClientSecureDocumentIntakePage'),
  'ClientSecureDocumentIntakePage',
);
const LandingClientOperationsPage = lazyPage(
  () => import('./pages/LandingClientOperationsPage'),
  'LandingClientOperationsPage',
);
const Login = lazyPage(() => import('./pages/Login'), 'Login');
const ForgotPassword = lazyPage(() => import('./pages/ForgotPassword'), 'ForgotPassword');
const ResetPassword = lazyPage(() => import('./pages/ResetPassword'), 'ResetPassword');
const AuthConfirm = lazyPage(() => import('./pages/AuthConfirm'), 'AuthConfirm');
const Register = lazyPage(() => import('./pages/Register'), 'Register');
const CreateOrganization = lazyPage(() => import('./pages/CreateOrganization'), 'CreateOrganization');
const SelectOrganization = lazyPage(() => import('./pages/SelectOrganization'), 'SelectOrganization');
const Dashboard = lazyPage(() => import('./pages/Dashboard'), 'Dashboard');
const Settings = lazyPage(() => import('./pages/Settings'), 'Settings');
const UsersRoles = lazyPage(() => import('./pages/UsersRoles'), 'UsersRoles');
const Modules = lazyPage(() => import('./pages/Modules'), 'Modules');
const Billing = lazyPage(() => import('./pages/Billing'), 'Billing');
const ExampleModulePage = lazyPage(() => import('./pages/ExampleModulePage'), 'ExampleModulePage');
const Clients = lazyPage(() => import('./pages/Clients'), 'Clients');
const ClientCard = lazyPage(() => import('./pages/ClientCard'), 'ClientCard');
const Documents = lazyPage(() => import('./pages/Documents'), 'Documents');
const DocumentCard = lazyPage(() => import('./pages/DocumentCard'), 'DocumentCard');
const InviteAccept = lazyPage(() => import('./pages/InviteAccept'), 'InviteAccept');
const ClientPortalInvite = lazyPage(() => import('./pages/ClientPortalInvite'), 'ClientPortalInvite');
const ClientPortalDocflow = lazyPage(() => import('./pages/ClientPortalDocflow'), 'ClientPortalDocflow');
const PlatformOwnerLogin = lazyPage(() => import('./pages/PlatformOwnerLogin'), 'PlatformOwnerLogin');
const PlatformOwnerLegalControl = lazyPage(
  () => import('./pages/PlatformOwnerLegalControl'),
  'PlatformOwnerLegalControl',
);
const PlatformOwnerTaxesPage = lazyPage(
  () => import('./pages/PlatformOwnerTaxesPage'),
  'PlatformOwnerTaxesPage',
);
const PlatformOwnerShell = lazyPage(() => import('./pages/PlatformOwnerShell'), 'PlatformOwnerShell');
const PlatformOwnerCurrenciesPage = lazyPage(
  () => import('./pages/PlatformOwnerCurrenciesPage'),
  'PlatformOwnerCurrenciesPage',
);
const PlatformOwnerLanguagesPage = lazyPage(
  () => import('./pages/PlatformOwnerLanguagesPage'),
  'PlatformOwnerLanguagesPage',
);
const PlatformOwnerSecurityPage = lazyPage(
  () => import('./pages/PlatformOwnerSecurityPage'),
  'PlatformOwnerSecurityPage',
);
const PlatformOwnerPaymentsPage = lazyPage(
  () => import('./pages/PlatformOwnerPaymentsPage'),
  'PlatformOwnerPaymentsPage',
);
const OfficePaymentsPage = lazyPage(() => import('./pages/OfficePaymentsPage'), 'OfficePaymentsPage');
const VerifyAdditionalEmail = lazyPage(
  () => import('./pages/VerifyAdditionalEmail'),
  'VerifyAdditionalEmail',
);
const PlatformOwnerModulesPage = lazyPage(
  () => import('./pages/owner-modules/PlatformOwnerModulesPage'),
  'PlatformOwnerModulesPage',
);
const PlatformOwnerModuleDetailPage = lazyPage(
  () => import('./pages/owner-modules/PlatformOwnerModuleDetailPage'),
  'PlatformOwnerModuleDetailPage',
);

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

class RouteChunkErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('route chunk failed', error, info.componentStack);
  }

  render(): ReactNode {
    if (this.state.error) {
      return (
        <div className="nx-co-route-error" role="alert">
          <p className="nx-co-route-error__title">Failed to load this screen.</p>
          <button
            type="button"
            className="nx-btn nx-btn-primary nx-btn-taxes-compact"
            onClick={() => window.location.reload()}
          >
            Refresh
          </button>
        </div>
      );
    }
    return this.props.children;
  }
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
    <RouteChunkErrorBoundary>
    <Suspense fallback={<RouteChunkFallback />}>
    <Routes>
      <Route path="/" element={<LandingPage />} />
      <Route path="/mail" element={<OfficeMailComposePage />} />
      <Route path="/collect" element={<ClientSecureDocumentIntakePage />} />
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
    </Suspense>
    </RouteChunkErrorBoundary>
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
