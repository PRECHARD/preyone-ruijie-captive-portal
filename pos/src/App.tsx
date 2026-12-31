import { useCallback, useEffect, useRef, useState } from 'react';
import {
  api,
  auth,
  ApiError,
  installSessionHeartbeat,
  syncOfflineQueue,
  pendingOfflineCount,
  type StaffUser,
  type MethodTotal,
  type Shift,
  type SubscriptionPlans,
} from './api';
import PinLogin from './components/PinLogin';
import ShiftGate from './components/ShiftGate';
import Terminal from './components/Terminal';
import XReportModal from './components/XReportModal';
import StockManager from './components/StockManager';
import HistoryView from './components/HistoryView';
import SettingsView from './components/SettingsView';
import AccountingView from './components/AccountingView';
import CloudSyncIndicator from './components/CloudSyncIndicator';
import Modal from './components/Modal';
import ThemeToggle from './components/ThemeToggle';
import UpgradeModal from './components/UpgradeModal';
import { applyCssVars } from './theme';
import Icon from './components/Icon';
import SharedToast from '../../shared/ui/src/Toast';
import { WhatsAppFab } from './components/WhatsAppFab';
import { formatMoney } from './utils/money';

export interface Toast {
  msg: string;
  kind: 'ok' | 'error';
}

type PosView = 'home' | 'stock' | 'settings' | 'accounting';

interface PosRoute {
  view: PosView;
  homeTab: 'register' | 'documents';
  settingsTab: string;
}

/**
 * Hash routing for the till: `#/register`, `#/documents`, `#/stock`,
 * `#/finance`, `#/settings/:tab`. Refresh and the browser back button restore
 * the view, and a view can be linked/bookmarked. Unknown hashes land on the
 * register.
 */
function routeFromHash(): PosRoute {
  const parts = window.location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  const head = parts[0] || 'register';
  if (head === 'documents') return { view: 'home', homeTab: 'documents', settingsTab: '' };
  if (head === 'stock') return { view: 'stock', homeTab: 'register', settingsTab: '' };
  if (head === 'finance' || head === 'accounting') {
    return { view: 'accounting', homeTab: 'register', settingsTab: '' };
  }
  if (head === 'settings') {
    return { view: 'settings', homeTab: 'register', settingsTab: parts[1] || '' };
  }
  return { view: 'home', homeTab: 'register', settingsTab: '' };
}

export default function App() {
  const [user, setUser] = useState<StaffUser | null>(auth.user());
  const [shift, setShift] = useState<Shift | null>(null);
  const [shiftTotals, setShiftTotals] = useState<MethodTotal[]>([]);
  const [shiftLoading, setShiftLoading] = useState(true);
  const [showX, setShowX] = useState(false);
  const [view, setView] = useState<PosView>(() => routeFromHash().view);
  const [homeTab, setHomeTab] = useState<'register' | 'documents'>(() => routeFromHash().homeTab);
  const [settingsTab, setSettingsTab] = useState<string>(() => routeFromHash().settingsTab);
  const [accountOpen, setAccountOpen] = useState(false);
  const [currency, setCurrency] = useState('USD');
  const [online, setOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine
  );

  useEffect(() => {
    const down = () => setOnline(false);
    const up = async () => {
      setOnline(true);
      const pending = pendingOfflineCount();
      if (pending > 0) {
        notify(`Back online. Syncing ${pending} queued sale(s)...`);
        const r = await syncOfflineQueue().catch(() => ({ synced: 0, remaining: pending }));
        if (r.synced > 0) notify(`Synced ${r.synced} queued sale(s).${r.remaining ? ' ' + r.remaining + ' still pending.' : ''}`);
      }
    };
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    if (navigator.onLine && pendingOfflineCount() > 0) { void up(); }
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);
  const accountRef = useRef<HTMLDivElement>(null);
  const [switching, setSwitching] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const [plan, setPlan] = useState<SubscriptionPlans['current']>(null);
  const [planNonce, setPlanNonce] = useState(0);
  const [upgradeOpen, setUpgradeOpen] = useState(false);

  const toastTimer = useRef<number | null>(null);
  const notify = useCallback((msg: string, kind: 'ok' | 'error' = 'ok') => {
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    toastTimer.current = null;
    setToast({ msg, kind });
    // Errors stay until dismissed: a failed sale/payment must never vanish
    // before the cashier has read it. Success notices fade after 3s.
    if (kind === 'ok') {
      toastTimer.current = window.setTimeout(() => setToast(null), 3000);
    }
  }, []);

  const dismissToast = useCallback(() => {
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    toastTimer.current = null;
    setToast(null);
  }, []);

  const applyRoute = useCallback((route: PosRoute) => {
    setView(route.view);
    setHomeTab(route.homeTab);
    if (route.settingsTab) setSettingsTab(route.settingsTab);
  }, []);

  useEffect(() => {
    const onHashChange = () => applyRoute(routeFromHash());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [applyRoute]);

  const go = useCallback(
    (hash: string) => {
      setAccountOpen(false);
      if (window.location.hash === hash) {
        applyRoute(routeFromHash());
      } else {
        window.location.hash = hash;
      }
    },
    [applyRoute]
  );

  useEffect(() => {
    if (!accountOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!accountRef.current?.contains(event.target as Node)) setAccountOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setAccountOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [accountOpen]);

  useEffect(() => {
    if (!user) return;
    let alive = true;
    api
      .company()
      .then((c) => {
        if (alive && c.currency) setCurrency(c.currency);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [user]);

  useEffect(() => {
    if (user) installSessionHeartbeat();
  }, [user]);

  const refreshShift = useCallback(async () => {
    try {
      const data = await api.currentShift();
      setShift(data ? data.shift : null);
      setShiftTotals(data ? data.totalsByMethod : []);
    } catch {
      setShift(null);
      setShiftTotals([]);
    } finally {
      setShiftLoading(false);
    }
  }, []);

  useEffect(() => {
    if (user) refreshShift();
  }, [user, refreshShift]);

  // Subscription state drives the lapse banner. It is read from the same
  // /api/subscription/plans contract the Settings > Billing pane uses, so the
  // till and the invoice workspace always agree on "expired" vs "suspended".
  // Cached locally so offline mode can fail closed (no entitlement bypass).
  useEffect(() => {
    if (!user) {
      setPlan(null);
      return;
    }
    let alive = true;
    try {
      const cached = localStorage.getItem('pos_plan_cache');
      if (cached) setPlan(JSON.parse(cached));
    } catch { /* ignore */ }
    api
      .subscriptionPlans()
      .then((res) => {
        if (!alive) return;
        setPlan(res.current);
        try { localStorage.setItem('pos_plan_cache', JSON.stringify(res.current ?? null)); } catch {}
      })
      .catch(() => {
        /* Keep cached plan. If there is no cache and we're offline, fail closed below. */
      });
    return () => {
      alive = false;
    };
  }, [user, planNonce]);

  const planLapsed = Boolean(plan) && (
    plan!.subscription_status === 'suspended' ||
    plan!.subscription_status === 'expired' ||
    (Boolean(plan!.subscription_expires_at) &&
      Date.parse(plan!.subscription_expires_at as string) <= Date.now())
  );

  // Inherit Settings & Branding palette once the PIN session is live.
  useEffect(() => {
    if (!user) return;
    let alive = true;
    api
      .theme()
      .then((res) => {
        if (alive) applyCssVars(res.css);
      })
      .catch(() => {
        /* cosmetic — keep CSS fallbacks */
      });
    return () => {
      alive = false;
    };
  }, [user]);

  const handleLoggedIn = (token: string, u: StaffUser) => {
    auth.save(token, u);
    setUser(u);
    setShiftLoading(true);
  };

  const logout = () => {
    auth.clear();
    setUser(null);
    setShift(null);
    setShowX(false);
  };

  const sessionExpired = useCallback(
    (e: unknown) => {
      if (e instanceof ApiError && e.status === 401) {
        logout();
        notify('Session expired — sign in again', 'error');
        return true;
      }
      return false;
    },
    [notify]
  );

  const shiftValue = shiftTotals.reduce((s, t) => s + Number(t.total || 0), 0);

  return (
    <>
      {!user ? (
        <PinLogin onLoggedIn={handleLoggedIn} />
      ) : (
        <div className="app-shell">
          <header className="topbar">
            <div className="topbar-brand">
              <img className="topbar-logo" src="/images/preyonelogomainzw-email.png" alt="Preyone" />
              <div>
                <div className="brand-name">PREYONE POS</div>
                <div className="brand-sub">ENTERPRISE</div>
              </div>
            </div>
            <div className="spacer" />
            <nav className="topbar-nav" aria-label="Primary">
              <button
                type="button"
                className={`topnav-btn${view === 'home' && homeTab === 'register' ? ' is-active' : ''}`}
                aria-current={view === 'home' && homeTab === 'register' ? 'page' : undefined}
                onClick={() => go('#/register')}
              >
                <Icon name="register" /> Register
              </button>
              <button
                type="button"
                className={`topnav-btn${view === 'home' && homeTab === 'documents' ? ' is-active' : ''}`}
                aria-current={view === 'home' && homeTab === 'documents' ? 'page' : undefined}
                onClick={() => go('#/documents')}
              >
                <Icon name="docs" /> Documents
              </button>
              {user.role !== 'Cashier' && (
                <button
                  type="button"
                  className={`topnav-btn${view === 'stock' ? ' is-active' : ''}`}
                  aria-current={view === 'stock' ? 'page' : undefined}
                  onClick={() => go('#/stock')}
                >
                  <Icon name="stock" /> Stock
                </button>
              )}
              <button
                type="button"
                className={`topnav-btn${view === 'accounting' ? ' is-active' : ''}`}
                aria-current={view === 'accounting' ? 'page' : undefined}
                onClick={() => go('#/finance')}
              >
                <Icon name="finance" /> Finance
              </button>
              <button
                type="button"
                className={`topnav-btn${view === 'settings' ? ' is-active' : ''}`}
                aria-current={view === 'settings' ? 'page' : undefined}
                onClick={() => go('#/settings')}
              >
                <Icon name="settings" /> Settings
              </button>
            </nav>
            {shift && (
              <button
                type="button"
                className="topbar-shift"
                onClick={() => setShowX(true)}
                title="Open the X-report / close shift"
                aria-label={`Shift open, ${formatMoney(shiftValue, currency)} in the drawer. Open X-report.`}
              >
                <span className="topbar-shift-dot" aria-hidden />
                <Icon name="shift" />
                <span>Shift open · {formatMoney(shiftValue, currency)}</span>
              </button>
            )}
            <CloudSyncIndicator />
            <ThemeToggle className="topbar-theme-toggle" />
            <div className="account-menu-wrap" ref={accountRef}>
              <button
                type="button"
                className="account-btn"
                aria-haspopup="menu"
                aria-expanded={accountOpen}
                onClick={() => setAccountOpen((v) => !v)}
              >
                <Icon name="user" />
                <span className="account-btn-name">{user.fullName}</span>
                <Icon name="chevron" className={`account-chevron${accountOpen ? ' open' : ''}`} />
              </button>
              {accountOpen && (
                <div className="account-menu" role="menu" aria-label="Account">
                  <div className="account-menu-head">
                    <strong>{user.fullName}</strong>
                    <span>{user.role}</span>
                  </div>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setAccountOpen(false);
                      setSwitching(true);
                    }}
                  >
                    <Icon name="switch" /> Switch cashier
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setAccountOpen(false);
                      logout();
                    }}
                  >
                    <Icon name="logout" /> Sign out
                  </button>
                </div>
              )}
            </div>
          </header>

          {!online && (
            <div className="offline-banner" role="alert">
              <strong>You're offline.</strong>
              <span>Sales you save will be queued locally and synced automatically when the connection returns.</span>
            </div>
          )}
          {online && pendingOfflineCount() > 0 && (
            <div className="offline-banner" role="status">
              <strong>Pending sync.</strong>
              <span>{pendingOfflineCount()} sale(s) saved offline waiting to sync.</span>
            </div>
          )}

          {planLapsed && (
            <div className="plan-alert" role="alert">
              <span className="plan-alert-icon" aria-hidden>!</span>
              <div className="plan-alert-copy">
                <strong>Your Preyone plan has expired or been suspended.</strong>
                <span>
                  Renew to keep device registration and plan updates active. Sales, receipts and
                  printing keep working.
                </span>
              </div>
              <button className="plan-alert-action" type="button" onClick={() => setUpgradeOpen(true)}>
                Renew now
              </button>
            </div>
          )}

          {view === 'settings' ? (
            <SettingsView
              user={user}
              notify={notify}
              onApiError={sessionExpired}
              initialTab={settingsTab}
              onTabChange={(tab) => go(`#/settings/${tab}`)}
            />
          ) : view === 'accounting' ? (
            <AccountingView user={user} notify={notify} onApiError={sessionExpired} />
          ) : shiftLoading ? (
            <div className="center-card" role="status" aria-label="Checking till">
              <div className="skeleton sk-title" />
              <div className="skeleton sk-line" />
              <div className="skeleton sk-line sk-short" />
              <div className="skeleton sk-button" />
            </div>
          ) : !shift ? (
            <ShiftGate
              onOpened={(s) => {
                setShift(s);
                notify('Shift opened');
                refreshShift().catch(() => {});
              }}
              onError={(m) => {
                if (!sessionExpired(m)) notify(m, 'error');
              }}
            />
          ) : null}

          {shift && !shiftLoading && (
            <>
              {view === 'stock' && <StockManager />}
              {/* The register stays mounted (hidden) across views so an
                  in-progress cart survives a trip to Stock, Finance, Settings
                  or Documents. */}
              <div
                className="home-pane"
                style={{ display: view === 'home' ? undefined : 'none' }}
                aria-hidden={view !== 'home'}
              >
                <div className="home-tabs">
                  <button
                    type="button"
                    className={`hist-tab${homeTab === 'register' ? ' on' : ''}`}
                    aria-pressed={homeTab === 'register'}
                    onClick={() => go('#/register')}
                  >
                    Register
                  </button>
                  <button
                    type="button"
                    className={`hist-tab${homeTab === 'documents' ? ' on' : ''}`}
                    aria-pressed={homeTab === 'documents'}
                    onClick={() => go('#/documents')}
                  >
                    Documents
                  </button>
                </div>
                <div className="home-body">
                  <div
                    style={{
                      display: homeTab === 'register' ? 'flex' : 'none',
                      flexDirection: 'column',
                      flex: 1,
                      minWidth: 0,
                      minHeight: 0,
                    }}
                    aria-hidden={homeTab !== 'register'}
                  >
                    <Terminal
                      user={user}
                      notify={notify}
                      onApiError={sessionExpired}
                      onShiftChanged={refreshShift}
                      shiftId={shift.id}
                    />
                  </div>
                  {homeTab === 'documents' && view === 'home' && (
                    <HistoryView notify={notify} onApiError={sessionExpired} />
                  )}
                </div>
              </div>
            </>
          )}

          {switching && (
            <Modal onClose={() => setSwitching(false)} ariaLabel="Switch cashier">
                <h3 className="modal-title">Switch cashier</h3>
                <p className="hint">Select the next operator and enter their PIN to hand over the till.</p>
                <PinLogin
                  compact
                  onLoggedIn={(t, u) => {
                    handleLoggedIn(t, u);
                    setSwitching(false);
                    notify(`Now serving as ${u.fullName}`);
                  }}
                />
                <button className="secondary-btn" onClick={() => setSwitching(false)}>Cancel</button>
            </Modal>
          )}
        </div>
      )}

      {shift && showX && (
        <XReportModal
          shift={shift}
          totals={shiftTotals}
          onClose={() => setShowX(false)}
          onClosed={() => {
            setShowX(false);
            setShift(null);
            setShiftTotals([]);
            notify('Shift closed');
          }}
          onError={(m) => {
            if (!sessionExpired(m)) notify(m, 'error');
          }}
        />
      )}

      {upgradeOpen && (
        <UpgradeModal
          appName="POS"
          onClose={() => setUpgradeOpen(false)}
          onUpgraded={(planType) => {
            setUpgradeOpen(false);
            setPlanNonce((n) => n + 1);
            notify(`Plan upgraded to ${planType.replace('_', ' ')}`);
          }}
        />
      )}

      <SharedToast toast={toast} onDismiss={dismissToast} />
      <WhatsAppFab />
    </>
  );
}
