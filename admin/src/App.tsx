import { useState, useEffect, useCallback, useMemo } from 'react';
import { useAuth } from './context/AuthContext';
import Layout from './components/Layout';
import LockScreen from './components/LockScreen';
import IdleWarningDialog from './components/IdleWarningDialog';
import Login from './pages/Login';
import WifiDashboard from './pages/WifiDashboard';
import VoucherConsumptionTab from './components/wifi/VoucherConsumptionTab';
import TransitOperationsDashboard from './pages/TransitOperationsDashboard';
import PosDashboard from './pages/PosDashboard';
import Vouchers from './pages/Vouchers';
import Support from './pages/Support';
import Users from './pages/Users';
import Sessions from './pages/Sessions';
import MySales from './pages/MySales';
import TimeAttendance from './pages/TimeAttendance';
import AccessLog from './pages/AccessLog';
import MacMgmt from './pages/MacMgmt';
import Alerts from './pages/Alerts';
import ApHealth from './pages/ApHealth';
import Bandwidth from './pages/Bandwidth';
import PeakHours from './pages/PeakHours';
import StaffManagement from './pages/StaffManagement';
import Reports from './pages/Reports';
import CeoNotices from './pages/CeoNotices';
import AdminUsers from './pages/AdminUsers';
import Packages from './pages/Packages';
import ApDevices from './pages/ApDevices';
import Broadcasts from './pages/Broadcasts';
import AuditLog from './pages/AuditLog';
import Backup from './pages/Backup';
import Settings from './pages/Settings';
import GlobalSettingsHub from './pages/GlobalSettingsHub';
import StarlinkAdmin from './pages/StarlinkAdmin';
import SystemHealth from './pages/SystemHealth';
import Tenants from './pages/Tenants';
import GlobalRevenue from './pages/GlobalRevenue';
import GatewaySettings from './pages/GatewaySettings';
import PlatformSettings from './pages/PlatformSettings';
import PlatformAudit from './pages/PlatformAudit';
import Fleet from './pages/Fleet';
import Trips from './pages/Trips';
import Tickets from './pages/Tickets';
import Financials from './pages/Financials';
import TransitDevices from './pages/TransitDevices';
import CompanyProfile from './pages/CompanyProfile';
import LiveShifts from './pages/LiveShifts';
import PosSales from './pages/PosSales';
import PosInventory from './pages/PosInventory';
import PosCustomers from './pages/PosCustomers';
import PosReports from './pages/PosReports';
import PosDevices from './pages/PosDevices';
import PosCompanyProfile from './pages/PosCompanyProfile';
import Accounting from './pages/Accounting';
import KnowledgeBaseManager from './pages/KnowledgeBaseManager';
import CustomersLoyalty from './pages/CustomersLoyalty';
import Promotions from './pages/Promotions';
import DiscountCommissions from './pages/DiscountCommissions';
import type { AuthUser } from './context/AuthContext';
import { FiAlertOctagon } from 'react-icons/fi';
import { WORKSPACE_KEY, type Workspace, loadWorkspace, persistWorkspace, workspaceForSection } from './workspace';
import { currentRoute, isStarlinkCustomerPath, writeHash } from './routes';

const sectionRoles: Record<string, string[]> = {
  overview: ['Staff', 'Manager', 'CEO'],
  vouchers: ['Staff', 'Manager', 'CEO'],
  consumption: ['Staff', 'Manager', 'CEO'],
  users: ['Staff', 'Manager', 'CEO'],
  sessions: ['Staff', 'Manager', 'CEO'],
  'my-sales': ['Staff', 'Manager', 'CEO'],
  support: ['Manager', 'CEO'],
  time: ['Staff', 'Manager', 'CEO'],
  'access-log': ['Staff', 'Manager', 'CEO'],
  'mac-mgmt': ['CEO'],
  alerts: ['Staff', 'Manager', 'CEO'],
  'ap-health': ['Staff', 'Manager', 'CEO'],
  bandwidth: ['Staff', 'Manager', 'CEO'],
  broadcasts: ['Staff', 'Manager', 'CEO'],
  'peak-hours': ['Manager', 'CEO'],
  staff: ['Manager', 'CEO'],
  reports: ['Manager', 'CEO'],
  'ceo-notices': ['CEO'],
  'admin-users': ['Manager', 'CEO'],
  packages: ['CEO'],
  'ap-devices': ['CEO'],
  'audit-log': ['CEO'],
  backup: ['CEO'],
  settings: ['CEO'],
  'pos-settings': ['CEO'],
  'pos-sales': ['Staff', 'Manager', 'CEO', 'Cashier'],
  'pos-inventory': ['Staff', 'Manager', 'CEO', 'Cashier'],
  'pos-customers': ['Staff', 'Manager', 'CEO', 'Cashier'],
  'pos-reports': ['Manager', 'CEO'],
  'pos-devices': ['Manager', 'CEO'],
  'pos-company': ['CEO'],
  accounting: ['CEO', 'Manager', 'Cashier'],
  starlink: ['Manager', 'CEO'],
  'knowledge-base': ['Manager', 'CEO'],
  'wifi-customers': ['Manager', 'CEO'],
  'wifi-promotions': ['Manager', 'CEO'],
  'wifi-discounts': ['Manager', 'CEO'],
};

/** Platform (Level 0) sections — CEO operators with no company binding only. */
const LEVEL0_SECTIONS = ['system-health', 'tenants', 'global-revenue', 'gateway-settings', 'platform-audit', 'platform-settings'];

/** Company (Level 1-3) sections and the permissions that unlock them. */
const TRANSIT_SECTIONS: Record<string, string[]> = {
  'fleet': ['company.admin', 'operations.manage'],
  'trips': ['company.admin', 'operations.manage'],
  'tickets': ['company.admin', 'operations.manage', 'finance.view'],
  'financials': ['company.admin', 'finance.view'],
  'transit-devices': ['company.admin', 'operations.manage'],
  'company-profile': ['company.admin', 'operations.manage'],
  'live-shifts': ['company.admin', 'operations.manage', 'finance.view'],
};

const FIELD_STAFF_ROLES = ['CONDUCTOR', 'DRIVER', 'TICKET_SELLER'];

function sectionAllowed(user: AuthUser, section: string): boolean {
  if (section === 'knowledge-base') return user.role === 'Manager' || user.role === 'CEO';
  const userPerms = user.permissions || [];
  if (user.companyId) {
    if (section === 'overview') return true;
    const transitPerms = TRANSIT_SECTIONS[section];
    const transitOk = !!transitPerms && userPerms.some(p => transitPerms.includes(p));
    if (transitOk) return true;
    // system.developer (platform super-admin) also retains access to all
    // platform WiFi sections even when bound to a transit company.
    if (userPerms.includes('system.developer')) {
      if (LEVEL0_SECTIONS.includes(section)) return user.role === 'CEO';
      return (sectionRoles[section] || []).includes(user.role);
    }
    return false;
  }
  // Level 0 platform operators may manage any tenant company's transit sections
  // (same permission gate as company admins), then fall back to platform sections.
  const transitPerms = TRANSIT_SECTIONS[section];
  if (transitPerms && userPerms.some(p => transitPerms.includes(p))) return true;
  if (LEVEL0_SECTIONS.includes(section)) return user.role === 'CEO';
  return (sectionRoles[section] || []).includes(user.role);
}

function FieldStaffGate({ onLogout }: { onLogout: () => void }) {
  return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--bg)' }}>
      <div className="tx-gate">
        <div className="tx-gate-icon"><FiAlertOctagon /></div>
        <div className="tx-gate-title">Access Denied</div>
        <p className="tx-gate-desc">Drivers and Conductors must use the Preyone Transit Mobile App.</p>
        <button className="tx-gate-btn" onClick={onLogout}>Back to Sign In</button>
      </div>
    </div>
  );
}

export default function App() {
  const { user, loading, logout, locked } = useAuth();
  // A deep link wins over the persisted workspace: arriving at
  // #/transit/tenants must land on Transit regardless of what this browser
  // last used, otherwise the page stays unreachable by URL.
  const initial = useMemo(currentRoute, []);
  // /starlink/portal on this host is the old customer-portal link. Open the
  // management dashboard instead of leaving the URL on that path.
  const fromStarlinkPath = typeof window !== 'undefined' && isStarlinkCustomerPath(window.location.pathname);
  const [section, setSection] = useState(initial.section || (fromStarlinkPath ? 'starlink' : 'overview'));
  const [workspace, setWorkspace] = useState<Workspace>(initial.workspace || loadWorkspace);
  // Voucher deep link (`#/ultranet/consumption?voucher=<code>`), used by the
  // FUP alert email and the admin FUP alert row. Kept in state so URL
  // normalisation preserves it and hash navigation lands on the same voucher.
  const [focusVoucher, setFocusVoucher] = useState<string | null>(initial.query?.voucher ?? null);

  // Brand each workspace's document title accordingly.
  useEffect(() => {
    document.title =
      workspace === 'transit' ? 'Preyone Transit Operations | Admin Console'
      : workspace === 'pos' ? 'Preyone POS | Admin Console'
      : 'Preyone UltraNet WiFi | Admin Console';
  }, [workspace]);

  // Drop /starlink/portal (and /starlink/auth) off the admin host so a refresh
  // cannot boot the customer shell. Hash-only replaceState would keep the path.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!isStarlinkCustomerPath(window.location.pathname)) return;
    window.history.replaceState(null, '', `/#/ultranet/starlink`);
  }, []);

  // Normalise the URL once the route is known so a bare deep link
  // (#/tenants) is rewritten to its canonical, shareable form (#/transit/tenants).
  // Preserve a Consumption voucher deep link.
  useEffect(() => {
    if (!user) return;
    if (isStarlinkCustomerPath(window.location.pathname)) return;
    const query = section === 'consumption' && focusVoucher ? { voucher: focusVoucher } : undefined;
    writeHash(workspace, section, true, query);
  }, [user, workspace, section, focusVoucher]);

  // Company-bound admins only have Transit sections; default them there on
  // first login (afterwards their persisted choice is respected).
  useEffect(() => {
    if (user?.companyId && !localStorage.getItem(WORKSPACE_KEY)) {
      persistWorkspace('transit');
      setWorkspace('transit');
    }
  }, [user]);

  // Navigate to a section, switching the workspace automatically when the
  // section lives in a specific domain (e.g. Vouchers → UltraNet WiFi).
  const go = useCallback((s: string) => {
    if (!user) return;
    const target = sectionAllowed(user, s) ? s : 'overview';
    setSection(target);
    setFocusVoucher(null);
    const scope = workspaceForSection(target);
    if (scope === 'ultranet' || scope === 'transit' || scope === 'pos') {
      persistWorkspace(scope);
      setWorkspace(scope);
      writeHash(scope, target);
      return;
    }
    writeHash(workspace, target);
  }, [user, workspace]);

  // Back/forward navigation. State is updated first and only when it actually
  // differs, so the fragment written by go() does not bounce back as an event.
  useEffect(() => {
    const onHashChange = () => {
      const next = currentRoute();
      if (next.section && next.section !== section) setSection(next.section);
      if (next.workspace && next.workspace !== workspace) {
        persistWorkspace(next.workspace);
        setWorkspace(next.workspace);
      }
      setFocusVoucher(next.query?.voucher ?? null);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [section, workspace]);

  // Let pages (e.g. Tenants after provisioning) navigate to a section.
  useEffect(() => {
    const handler = (e: Event) => {
      if (!user) return;
      const target = (e as CustomEvent<string>).detail;
      if (target) go(target);
    };
    window.addEventListener('app-navigate', handler);
    return () => window.removeEventListener('app-navigate', handler);
  }, [user, go]);

  const changeWorkspace = (next: Workspace) => {
    const currentScope = workspaceForSection(section);
    persistWorkspace(next);
    setWorkspace(next);
    setFocusVoucher(null);
    if (currentScope !== 'both' && currentScope !== next) {
      setSection('overview');
      writeHash(next, 'overview');
      return;
    }
    writeHash(next, section);
  };

  if (loading) return null;
  if (!user) return <Login />;

  // Defensive: field staff can never hold a web-portal session.
  if (FIELD_STAFF_ROLES.includes(user.role)) {
    return <FieldStaffGate onLogout={logout} />;
  }

  const safeSection = sectionAllowed(user, section) ? section : 'overview';
  if (safeSection !== section) setSection('overview');

  return (
    <>
      {/* Session policy overlays. The console stays MOUNTED underneath both so
          in-progress forms keep their state across a lock/unlock cycle. */}
      <IdleWarningDialog />
      {locked && <LockScreen />}
      <Layout activeSection={safeSection} onNavigate={go} workspace={workspace} onWorkspaceChange={changeWorkspace}>
      {safeSection === 'overview' && (
        workspace === 'transit' ? <TransitOperationsDashboard onNavigate={setSection} />
        : workspace === 'pos' ? <PosDashboard onNavigate={setSection} />
        : <WifiDashboard onNavigate={setSection} />
      )}
      {safeSection === 'vouchers' && <Vouchers />}
      {safeSection === 'consumption' && <VoucherConsumptionTab focusVoucher={focusVoucher} />}
      {safeSection === 'support' && <Support />}
      {safeSection === 'users' && <Users />}
      {safeSection === 'sessions' && <Sessions />}
      {safeSection === 'my-sales' && <MySales />}
      {safeSection === 'time' && <TimeAttendance />}
      {safeSection === 'access-log' && <AccessLog />}
      {safeSection === 'mac-mgmt' && (
        <MacMgmt onNavigate={go} canGateway={sectionAllowed(user, 'gateway-settings')} />
      )}
      {safeSection === 'alerts' && <Alerts />}
      {safeSection === 'ap-health' && (
        <ApHealth onNavigate={go} canManageDevices={sectionAllowed(user, 'ap-devices')} />
      )}
      {safeSection === 'bandwidth' && <Bandwidth />}
      {safeSection === 'peak-hours' && <PeakHours />}
      {safeSection === 'staff' && (
        <StaffManagement onNavigate={go} canAdminUsers={sectionAllowed(user, 'admin-users')} />
      )}
      {safeSection === 'reports' && (
        <Reports onNavigate={go} canPeakHours={sectionAllowed(user, 'peak-hours')} />
      )}
      {safeSection === 'ceo-notices' && <CeoNotices />}
      {safeSection === 'wifi-customers' && <CustomersLoyalty />}
      {safeSection === 'wifi-promotions' && <Promotions />}
      {safeSection === 'wifi-discounts' && <DiscountCommissions />}
      {safeSection === 'admin-users' && <AdminUsers />}
      {safeSection === 'packages' && <Packages />}
      {safeSection === 'ap-devices' && <ApDevices />}
      {safeSection === 'broadcasts' && <Broadcasts />}
      {safeSection === 'audit-log' && (
        <AuditLog onNavigate={go} canPlatform={sectionAllowed(user, 'platform-audit')} />
      )}
      {safeSection === 'backup' && <Backup />}
      {safeSection === 'settings' && <Settings />}
      {safeSection === 'pos-settings' && <GlobalSettingsHub />}
      {safeSection === 'system-health' && <SystemHealth />}
      {safeSection === 'tenants' && <Tenants />}
      {safeSection === 'global-revenue' && <GlobalRevenue />}
      {safeSection === 'gateway-settings' && <GatewaySettings />}
      {safeSection === 'platform-settings' && <PlatformSettings />}
      {safeSection === 'platform-audit' && <PlatformAudit />}
      {safeSection === 'fleet' && <Fleet />}
      {safeSection === 'trips' && <Trips />}
      {safeSection === 'tickets' && <Tickets />}
      {safeSection === 'financials' && <Financials />}
      {safeSection === 'transit-devices' && <TransitDevices />}
      {safeSection === 'company-profile' && <CompanyProfile />}
      {safeSection === 'live-shifts' && <LiveShifts />}
      {safeSection === 'pos-sales' && <PosSales />}
      {safeSection === 'pos-inventory' && <PosInventory />}
      {safeSection === 'pos-customers' && <PosCustomers />}
      {safeSection === 'pos-reports' && <PosReports />}
      {safeSection === 'pos-devices' && <PosDevices />}
      {safeSection === 'pos-company' && <PosCompanyProfile />}
      {safeSection === 'accounting' && <Accounting />}
      {safeSection === 'starlink' && <StarlinkAdmin />}
      {safeSection === 'knowledge-base' && <KnowledgeBaseManager />}
      </Layout>
    </>
  );
}