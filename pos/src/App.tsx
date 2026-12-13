import { useCallback, useEffect, useRef, useState } from 'react';
import {
  api,
  auth,
  ApiError,
  installSessionHeartbeat,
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

export interface Toast {
  msg: string;
  kind: 'ok' | 'error';
}

export default function App() {
  const [user, setUser] = useState<StaffUser | null>(auth.user());
  const [shift, setShift] = useState<Shift | null>(null);
  const [shiftTotals, setShiftTotals] = useState<MethodTotal[]>([]);
  const [shiftLoading, setShiftLoading] = useState(true);
  const [showX, setShowX] = useState(false);
  const [view, setView] = useState<'home' | 'stock' | 'settings' | 'accounting'>('home');
  const [homeTab, setHomeTab] = useState<'register' | 'documents'>('register');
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
  useEffect(() => {
    if (!user) {
      setPlan(null);
      return;
    }
    let alive = true;
    api
      .subscriptionPlans()
      .then((res) => {
        if (alive) setPlan(res.current);
      })
      .catch(() => {
        /* Billing lookup is advisory: never block the till on it. */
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
            <button className={`chip ${view === 'home' ? 'ok' : ''}`} onClick={() => setView('home')}>HOME</button>
            {user.role !== 'Cashier' && (
              <button className={`chip ${view === 'stock' ? 'ok' : ''}`} onClick={() => setView('stock')}>STOCK</button>
            )}
            <button className={`chip ${view === 'accounting' ? 'ok' : ''}`} onClick={() => setView('accounting')}>
              FINANCE
            </button>
            <button className={`chip ${view === 'settings' ? 'ok' : ''}`} onClick={() => setView('settings')}>
              SETTINGS
            </button>
            {shift && (
              <button className="chip ok" onClick={() => setShowX(true)}>
                SHIFT OPEN · ${shiftValue.toFixed(2)}
              </button>
            )}
            <CloudSyncIndicator />
            <ThemeToggle className="topbar-theme-toggle" />
            <span className="chip">{user.fullName}</span>
            <button className="ghost-btn" onClick={() => setSwitching(true)} title="Hand the till to another cashier">
              Switch
            </button>
            <button className="ghost-btn" onClick={logout}>Sign out</button>
          </header>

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
            <SettingsView user={user} notify={notify} onApiError={sessionExpired} />
          ) : view === 'accounting' ? (
            <AccountingView user={user} notify={notify} onApiError={sessionExpired} />
          ) : shiftLoading ? (
            <div className="empty-note">Checking till…</div>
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
          ) : view === 'stock' ? (
            <StockManager />
          ) : (
            <div className="home-pane">
              <div className="home-tabs">
                <button
                  className={`hist-tab${homeTab === 'register' ? ' on' : ''}`}
                  onClick={() => setHomeTab('register')}
                >
                  Register
                </button>
                <button
                  className={`hist-tab${homeTab === 'documents' ? ' on' : ''}`}
                  onClick={() => setHomeTab('documents')}
                >
                  Invoices &amp; Quotes
                </button>
              </div>
              <div className="home-body">
                {homeTab === 'register' ? (
                  <Terminal
                    user={user}
                    notify={notify}
                    onApiError={sessionExpired}
                    onShiftChanged={refreshShift}
                    shiftId={shift.id}
                  />
                ) : (
                  <HistoryView notify={notify} onApiError={sessionExpired} />
                )}
              </div>
            </div>
          )}

          {switching && (
            <Modal onClose={() => setSwitching(false)} ariaLabel="Switch cashier">
                <h3 className="modal-title">Switch cashier</h3>
                <p className="hint">Select the next operator and enter their PIN to hand over the till.</p>
                <PinLogin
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

      {toast && (
        <div
          className={`toast ${toast.kind}`}
          role={toast.kind === 'error' ? 'alert' : 'status'}
          aria-live={toast.kind === 'error' ? 'assertive' : 'polite'}
        >
          <span className="toast-msg">{toast.msg}</span>
          <button
            type="button"
            className="toast-close"
            onClick={dismissToast}
            aria-label="Dismiss notification"
          >
            ✕
          </button>
        </div>
      )}
    </>
  );
}
