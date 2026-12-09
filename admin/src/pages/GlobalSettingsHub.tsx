import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FiUpload, FiExternalLink } from 'react-icons/fi';
import { api, paymentsApi, subscriptionApi } from '../api/client';
import Modal from '../components/Modal';
import './GlobalSettingsHub.css';

type Tab = 'general' | 'hardware' | 'kds' | 'invoicing';

interface Catalogue {
  invoiceTemplates: Array<{ id: number; name: string; description: string; layout: string; accentColor: string; showLogo: boolean }>;
  posThemes: Array<{ id: number; name: string; description: string; primary: string; secondary: string; accent: string; bg: string; text: string }>;
  businessProfiles: Array<{ id: string; name: string; description: string; kind: string }>;
  currencies: Array<{ code: string; name: string; symbol: string }>;
  planTiers: Array<{ id: string; name: string; price: number; devices: number; tagline: string }>;
}

interface PosHardware {
  printerName?: string;
  printerIp?: string;
  paperWidth?: string;
  drawerKickEnabled?: boolean;
  scannerEnabled?: boolean;
  scannerPrefix?: string;
  scannerSuffix?: string;
}

interface InvoiceSettings {
  bankName?: string;
  bankAccountName?: string;
  bankAccount?: string;
  swiftCode?: string;
  taxNumber?: string;
}

/** ESC/POS cash-drawer pulse: pin 2 via timer 0. Referenced, never edited. */
const DRAWER_KICK_BYTES = '\\x1B\\x70\\x00\\x19\\xFA';

/**
 * Payment rails mirroring the WiFi portal checkout (wifi.preyone.com) and the
 * POS/invoice Upgrade modal: same three Pesepay rails, same logo artwork
 * (shipped in admin/public/images/pay), same backend contract. Currency
 * availability follows PESEPAY_RAILS server-side: EcoCash USD+ZiG, InnBucks
 * and O'mari USD only. (PayGo was dropped — it is ZiG-only, not offered on
 * the WiFi portal, and picking it in USD always failed initiation.)
 */
const RAILS = [
  { key: 'ecocash', label: 'EcoCash', logo: '/images/pay/ecocash.png', hint: 'Pay from your EcoCash wallet', currencies: ['USD', 'ZiG'] },
  { key: 'innbucks', label: 'InnBucks', logo: '/images/pay/innbucks.png', hint: 'Authorise in the InnBucks app', currencies: ['USD'] },
  { key: 'omari', label: "O'mari", logo: '/images/pay/omari.webp', hint: 'Approve with your phone PIN', currencies: ['USD'] },
] as const;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface CheckoutSession {
  success: boolean;
  tier: string;
  name: string;
  amount: number;
  currencyCode: string;
  paymentMethod: string;
  reference: string;
  invoiceNumber?: string;
  clientEmail?: string;
  intentId?: string | null;
  statusToken?: string | null;
  redirectUrl?: string;
  instructions?: string;
}

export default function GlobalSettingsHub() {
  const [tab, setTab] = useState<Tab>('general');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [catalogue, setCatalogue] = useState<Catalogue | null>(null);

  // Editable company state (camelCase; mapped from the snake_case row).
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [supportPhone, setSupportPhone] = useState('');
  const [website, setWebsite] = useState('');
  const [address, setAddress] = useState('');
  const [currency, setCurrency] = useState('USD');
  const [taxPct, setTaxPct] = useState(0);
  const [invoicePrefix, setInvoicePrefix] = useState('INV-');
  const [quotePrefix, setQuotePrefix] = useState('QUO-');
  const [receiptFooter, setReceiptFooter] = useState('');
  const [termsText, setTermsText] = useState('');
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [businessProfile, setBusinessProfile] = useState('retail');
  const [invoiceTemplateId, setInvoiceTemplateId] = useState(1);
  const [posThemeId, setPosThemeId] = useState(1);
  const [posHardware, setPosHardware] = useState<PosHardware>({});
  const [invoiceSettings, setInvoiceSettings] = useState<InvoiceSettings>({});
  // Module toggles are independent of the business profile: a retail tenant can
  // switch the kitchen screen on without re-profiling, and a restaurant can run
  // the till without the floor plan.
  const [kdsEnabled, setKdsEnabled] = useState(false);
  const [tableServiceEnabled, setTableServiceEnabled] = useState(false);

  // Billing snapshot for the General tab header.
  const [plan, setPlan] = useState<{ plan_type?: string; subscription_status?: string; subscription_expires_at?: string | null; max_devices?: number } | null>(null);
  const [showUpgrade, setShowUpgrade] = useState(false);

  const fileRef = useRef<HTMLInputElement | null>(null);

  const hydrate = useCallback((row: any) => {
    if (!row) return;
    setName(row.name ?? '');
    setEmail(row.email ?? '');
    setSupportPhone(row.support_phone ?? '');
    setWebsite(row.website ?? '');
    setAddress(row.address ?? '');
    setCurrency(row.currency ?? 'USD');
    setTaxPct(Number(row.tax_pct) || 0);
    setInvoicePrefix(row.invoice_prefix ?? 'INV-');
    setQuotePrefix(row.quote_prefix ?? 'QUO-');
    setReceiptFooter(row.receipt_footer ?? '');
    setTermsText(row.terms_text ?? '');
    setLogoUrl(row.logo_url ?? null);
    setBusinessProfile(row.business_profile ?? 'retail');
    setInvoiceTemplateId(Number(row.invoice_template_id) || 1);
    setPosThemeId(Number(row.pos_theme_id) || 1);
    setPosHardware((row.pos_hardware ?? {}) as PosHardware);
    setInvoiceSettings((row.invoice_settings ?? {}) as InvoiceSettings);
    setKdsEnabled(Boolean(row.kds_enabled));
    setTableServiceEnabled(Boolean(row.table_service_enabled));
    setPlan({
      plan_type: row.plan_type,
      subscription_status: row.subscription_status,
      subscription_expires_at: row.subscription_expires_at,
      max_devices: Number(row.max_devices) || 0,
    });
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [cat, company] = await Promise.all([api.get<Catalogue>('/catalogues'), api.get<any>('/company')]);
      setCatalogue(cat);
      hydrate(company);
    } catch (e) {
      setMsg({ kind: 'err', text: e instanceof Error ? e.message : 'Could not load settings' });
    } finally {
      setLoading(false);
    }
  }, [hydrate]);

  useEffect(() => { void load(); }, [load]);

  const save = useCallback(async (extra: Record<string, unknown> = {}) => {
    setSaving(true);
    setMsg(null);
    try {
      const body = {
        name, email, supportPhone, website, address, currency, taxPct,
        invoicePrefix, quotePrefix, receiptFooter, termsText,
        logoUrl, businessProfile, invoiceTemplateId, posThemeId,
        posHardware, invoiceSettings,
        kdsEnabled, tableServiceEnabled,
        ...extra,
      };
      const updated = await api.put<any>('/company', body);
      hydrate(updated);
      setMsg({ kind: 'ok', text: 'Settings saved.' });
    } catch (e) {
      setMsg({ kind: 'err', text: e instanceof Error ? e.message : 'Save failed' });
    } finally {
      setSaving(false);
    }
  }, [name, email, supportPhone, website, address, currency, taxPct, invoicePrefix, quotePrefix,
      receiptFooter, termsText, logoUrl, businessProfile, invoiceTemplateId, posThemeId,
      posHardware, invoiceSettings, kdsEnabled, tableServiceEnabled, hydrate]);

  const onPickLogo = async (file: File) => {
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('Could not read file'));
      reader.readAsDataURL(file);
    });
    try {
      const { logoUrl: validated } = await api.post<{ logoUrl: string }>('/company/logo', { dataUrl });
      setLogoUrl(validated);
      setMsg({ kind: 'ok', text: 'Logo ready — remember to save.' });
    } catch (e) {
      setMsg({ kind: 'err', text: e instanceof Error ? e.message : 'Logo rejected' });
    }
  };

  const selectedTemplate = useMemo(
    () => catalogue?.invoiceTemplates?.find((t) => t.id === invoiceTemplateId) ?? null,
    [catalogue, invoiceTemplateId],
  );
  const selectedTheme = useMemo(
    () => catalogue?.posThemes?.find((t) => t.id === posThemeId) ?? null,
    [catalogue, posThemeId],
  );
  const selectedProfile = useMemo(
    () => catalogue?.businessProfiles?.find((p) => p.id === businessProfile) ?? null,
    [catalogue, businessProfile],
  );

  const tabs: Array<{ id: Tab; label: string }> = [
    { id: 'general', label: 'General' },
    { id: 'hardware', label: 'POS Hardware & Layout' },
    { id: 'kds', label: 'Fast Food & KDS' },
    { id: 'invoicing', label: 'Invoicing & Taxes' },
  ];

  if (loading) return <div className="page"><div className="hint">Loading settings…</div></div>;

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h2 className="page-title">Global Settings Hub</h2>
          <p className="page-desc">Company profile, POS hardware, service mode, invoicing &amp; taxes — all in one place.</p>
        </div>
        <button className="btn-primary" disabled={saving} onClick={() => void save()}>
          {saving ? 'Saving…' : 'Save changes'}
        </button>
      </div>

      {msg && (
        <div className={`form-status ${msg.kind === 'ok' ? 'form-status--success' : 'form-status--error'}`}>{msg.text}</div>
      )}

      <div className="gsh-tabs">
        {tabs.map((t) => (
          <button key={t.id} className={`gsh-tab ${tab === t.id ? 'active' : ''}`} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </div>

      {/* ── General ─────────────────────────────────────────────── */}
      {tab === 'general' && (
        <>
          <section className="card">
            <div className="auth-form">
              <div className="auth-field">
                <label>Company name</label>
                <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Business name" />
              </div>
              <div className="auth-field">
                <label>Support email</label>
                <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="hello@example.com" />
              </div>
              <div className="auth-field">
                <label>Support phone</label>
                <input value={supportPhone} onChange={(e) => setSupportPhone(e.target.value)} placeholder="+263 …" />
              </div>
              <div className="auth-field">
                <label>Website</label>
                <input value={website} onChange={(e) => setWebsite(e.target.value)} placeholder="https://…" />
              </div>
              <div className="auth-field">
                <label>Address</label>
                <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Street, city" />
              </div>
              <div className="auth-field">
                <label>Currency</label>
                <select value={currency} onChange={(e) => setCurrency(e.target.value)}>
                  {(catalogue?.currencies ?? [{ code: 'USD', name: 'US Dollar' }, { code: 'ZWG', name: 'Zimbabwe Gold (ZiG)' }, { code: 'ZAR', name: 'South African Rand' }]).map((c) => (
                    <option key={c.code} value={c.code}>{c.code} — {c.name}</option>
                  ))}
                </select>
              </div>
            </div>
          </section>

          <section className="card">
            <div className="auth-form">
              <div className="auth-field">
                <label>Company logo</label>
                <div className="gsh-logo-row">
                  <div className="gsh-logo-preview">
                    {logoUrl ? <img src={logoUrl} alt="Logo" /> : <FiUpload aria-hidden />}
                  </div>
                  <div>
                    <input
                      ref={fileRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
                      style={{ display: 'none' }}
                      onChange={(e) => { const f = e.target.files?.[0]; if (f) void onPickLogo(f); e.target.value = ''; }}
                    />
                    <button className="btn-secondary" onClick={() => fileRef.current?.click()}>
                      <FiUpload /> Upload logo
                    </button>
                    <div className="hint">PNG, JPG, WebP or SVG up to 2 MB. Stored with the company profile.</div>
                  </div>
                </div>
              </div>
            </div>
          </section>

          <section className="card">
            <div className="auth-form">
              <div className="auth-field">
                <label>Plan</label>
                <div className="hint">
                  {catalogue?.planTiers.find((t) => t.id === plan?.plan_type)?.name ?? plan?.plan_type ?? '—'} · {plan?.subscription_status ?? 'unknown'}
                  {plan?.max_devices ? ` · up to ${plan.max_devices >= 9999 ? 'unlimited' : plan.max_devices} device(s)` : ''}
                </div>
                <button className="btn-secondary" onClick={() => setShowUpgrade(true)}>Upgrade my plan</button>
              </div>
            </div>
          </section>
        </>
      )}

      {/* ── POS Hardware & Layout ───────────────────────────────── */}
      {tab === 'hardware' && (
        <>
          <section className="card">
            <div className="auth-form">
              <div className="auth-field">
                <label>ESC/POS thermal printer</label>
                <input
                  value={posHardware.printerName ?? ''}
                  onChange={(e) => setPosHardware({ ...posHardware, printerName: e.target.value })}
                  placeholder="Printer name (e.g. XPrinter XP-80C)"
                />
              </div>
              <div className="auth-field">
                <label>Printer IP (network printers)</label>
                <input
                  value={posHardware.printerIp ?? ''}
                  onChange={(e) => setPosHardware({ ...posHardware, printerIp: e.target.value })}
                  placeholder="192.168.1.50"
                />
              </div>
              <div className="auth-field">
                <label>Paper width</label>
                <select
                  value={posHardware.paperWidth ?? '80mm'}
                  onChange={(e) => setPosHardware({ ...posHardware, paperWidth: e.target.value })}
                >
                  <option value="58mm">58 mm</option>
                  <option value="80mm">80 mm</option>
                </select>
              </div>
            </div>
          </section>

          <section className="card">
            <div className="auth-form">
              <div className="auth-field">
                <label>Cash drawer auto-kick</label>
                <label className="hint" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <input
                    type="checkbox"
                    checked={!!posHardware.drawerKickEnabled}
                    onChange={(e) => setPosHardware({ ...posHardware, drawerKickEnabled: e.target.checked })}
                  />
                  Kick the drawer automatically after cash payments
                </label>
                <div className="hint">
                  ESC/POS pulse (pin 2, timer 0): <code>{DRAWER_KICK_BYTES}</code>
                </div>
              </div>
            </div>
          </section>

          <section className="card">
            <div className="auth-form">
              <div className="auth-field">
                <label>Barcode scanner</label>
                <label className="hint" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <input
                    type="checkbox"
                    checked={!!posHardware.scannerEnabled}
                    onChange={(e) => setPosHardware({ ...posHardware, scannerEnabled: e.target.checked })}
                  />
                  Enable barcode scanning at the till
                </label>
              </div>
              <div className="auth-field">
                <label>Prefix (optional)</label>
                <input
                  value={posHardware.scannerPrefix ?? ''}
                  onChange={(e) => setPosHardware({ ...posHardware, scannerPrefix: e.target.value })}
                  placeholder="e.g. SKU:"
                />
              </div>
              <div className="auth-field">
                <label>Suffix / terminator (optional)</label>
                <input
                  value={posHardware.scannerSuffix ?? ''}
                  onChange={(e) => setPosHardware({ ...posHardware, scannerSuffix: e.target.value })}
                  placeholder="e.g. Enter"
                />
              </div>
            </div>
          </section>

          <section className="card">
            <span className="gsh-section-label">POS theme — {selectedTheme?.name ?? `#${posThemeId}`}</span>
            <div className="gsh-grid gsh-theme-grid">
              {(catalogue?.posThemes ?? []).map((t) => (
                <button
                  key={t.id}
                  className={`gsh-theme ${posThemeId === t.id ? 'selected' : ''}`}
                  onClick={() => setPosThemeId(t.id)}
                >
                  <span className="gsh-theme-swatch">
                    <span style={{ background: t.bg }} />
                    <span style={{ background: t.primary }} />
                    <span style={{ background: t.accent }} />
                  </span>
                  <span className="gsh-theme-name">{t.name}</span>
                  <span className="gsh-theme-desc">{t.description}</span>
                </button>
              ))}
            </div>
          </section>
        </>
      )}

      {/* ── Fast Food & KDS ─────────────────────────────────────── */}
      {tab === 'kds' && (
        <>
          <section className="card">
            <span className="gsh-section-label">Business profile</span>
            <div className="gsh-grid gsh-profile-grid">
              {(catalogue?.businessProfiles ?? []).map((p) => (
                <button
                  key={p.id}
                  className={`gsh-profile ${businessProfile === p.id ? 'selected' : ''}`}
                  onClick={() => setBusinessProfile(p.id)}
                >
                  <span className="gsh-profile-title">{p.name}</span>
                  <span className="gsh-profile-desc">{p.description}</span>
                  {p.kind !== 'general' && <span className="gsh-profile-kind">{p.kind === 'qsr' ? 'Quick service' : 'Fine dining'}</span>}
                </button>
              ))}
            </div>
            {selectedProfile && (
              <div className="hint" style={{ marginTop: 14 }}>
                Active mode: <strong>{selectedProfile.name}</strong>. {selectedProfile.kind === 'qsr'
                  ? 'The till will use colour product tiles, modifier popups and KOT routing.'
                  : selectedProfile.kind === 'restaurant'
                    ? 'The till will use an interactive floor plan with table management and bill splitting.'
                    : 'The till will use the standard retail layout.'}
              </div>
            )}
          </section>

          <section className="card">
            <span className="gsh-section-label">Live module switches</span>
            <div className="auth-form">
              <div className="auth-field">
                <label className="hint" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <input
                    type="checkbox"
                    checked={kdsEnabled}
                    onChange={(e) => setKdsEnabled(e.target.checked)}
                  />
                  Enable the kitchen display (KDS routing &amp; modifier tickets)
                </label>
                <div className="hint">
                  Adds the KDS workspace to the till. Fast Food / QSR profiles enable this by default; it can be
                  switched independently for any merchant.
                </div>
              </div>
              <div className="auth-field">
                <label className="hint" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <input
                    type="checkbox"
                    checked={tableServiceEnabled}
                    onChange={(e) => setTableServiceEnabled(e.target.checked)}
                  />
                  Enable fine-dining table service &amp; the floor plan
                </label>
                <div className="hint">
                  Adds the TABLES workspace, table assignment at checkout and bill splitting. Restaurant profiles
                  enable this by default.
                </div>
              </div>
            </div>
          </section>

          <section className="card">
            <span className="gsh-section-label">Station printer routing</span>
            <div className="hint">
              Kitchen / bar station routing rules follow the KDS switch above. The business mode selected in
              this tab still drives the default layout the till loads, and the two toggles are saved with the
              rest of the hub so <strong>pos.preyone.com</strong> updates on the next sign-in.
            </div>
          </section>
        </>
      )}

      {/* ── Invoicing & Taxes ───────────────────────────────────── */}
      {tab === 'invoicing' && (
        <>
          <section className="card">
            <div className="auth-form">
              <div className="auth-field">
                <label>Tax rate (%)</label>
                <input
                  type="number" min={0} max={100} step="0.5"
                  value={taxPct}
                  onChange={(e) => setTaxPct(Number(e.target.value) || 0)}
                />
              </div>
              <div className="auth-field">
                <label>Invoice prefix</label>
                <input value={invoicePrefix} onChange={(e) => setInvoicePrefix(e.target.value)} placeholder="INV-" />
              </div>
              <div className="auth-field">
                <label>Quote prefix</label>
                <input value={quotePrefix} onChange={(e) => setQuotePrefix(e.target.value)} placeholder="QUO-" />
              </div>
              <div className="auth-field">
                <label>Receipt footer</label>
                <input value={receiptFooter} onChange={(e) => setReceiptFooter(e.target.value)} placeholder="Thank you for your business!" />
              </div>
              <div className="auth-field">
                <label>Terms &amp; conditions</label>
                <textarea rows={3} value={termsText} onChange={(e) => setTermsText(e.target.value)} placeholder="Payment terms, warranty…" />
              </div>
            </div>
          </section>

          <section className="card">
            <span className="gsh-section-label">Bank remittance details</span>
            <div className="auth-form">
              <div className="auth-field">
                <label>Bank name</label>
                <input value={invoiceSettings.bankName ?? ''} onChange={(e) => setInvoiceSettings({ ...invoiceSettings, bankName: e.target.value })} />
              </div>
              <div className="auth-field">
                <label>Account name</label>
                <input value={invoiceSettings.bankAccountName ?? ''} onChange={(e) => setInvoiceSettings({ ...invoiceSettings, bankAccountName: e.target.value })} />
              </div>
              <div className="auth-field">
                <label>Account number</label>
                <input value={invoiceSettings.bankAccount ?? ''} onChange={(e) => setInvoiceSettings({ ...invoiceSettings, bankAccount: e.target.value })} />
              </div>
              <div className="auth-field">
                <label>SWIFT / branch code</label>
                <input value={invoiceSettings.swiftCode ?? ''} onChange={(e) => setInvoiceSettings({ ...invoiceSettings, swiftCode: e.target.value })} />
              </div>
              <div className="auth-field">
                <label>Tax / VAT number</label>
                <input value={invoiceSettings.taxNumber ?? ''} onChange={(e) => setInvoiceSettings({ ...invoiceSettings, taxNumber: e.target.value })} />
              </div>
            </div>
          </section>

          <section className="card">
            <span className="gsh-section-label">Invoice template — {selectedTemplate?.name ?? `#${invoiceTemplateId}`}</span>
            <div className="gsh-grid gsh-tpl-grid">
              {(catalogue?.invoiceTemplates ?? []).map((t) => (
                <button
                  key={t.id}
                  className={`gsh-tpl ${invoiceTemplateId === t.id ? 'selected' : ''}`}
                  onClick={() => setInvoiceTemplateId(t.id)}
                >
                  <span className="gsh-tpl-mini">
                    <span className="gsh-tpl-mini-head" style={{ background: t.accentColor }} />
                    <span className="gsh-tpl-mini-body">
                      <i /><i className="short" /><i /><i className="short" /><i className="total" />
                    </span>
                  </span>
                  <span className="gsh-tpl-name">{t.name}</span>
                  <span className="gsh-tpl-meta">{t.layout}</span>
                </button>
              ))}
            </div>

            {selectedTemplate && (
              <div style={{ marginTop: 18 }}>
                <span className="gsh-section-label">Live preview</span>
                <div className="gsh-preview">
                  <div className="gsh-preview-head" style={{ background: selectedTemplate.accentColor }}>
                    <h4>{name || 'Your Company'}</h4>
                    <p>{invoicePrefix}100247 · {new Date().toLocaleDateString()}</p>
                  </div>
                  <div className="gsh-preview-body">
                    <div className="gsh-preview-row"><span>2 × Coffee beans 1kg</span><span>$18.00</span></div>
                    <div className="gsh-preview-row"><span>1 × Espresso machine</span><span>$240.00</span></div>
                    <div className="gsh-preview-row"><span>Subtotal</span><span>$258.00</span></div>
                    <div className="gsh-preview-row"><span>Tax ({taxPct}%)</span><span>${((258 * taxPct) / 100).toFixed(2)}</span></div>
                    <div className="gsh-preview-total"><span>Total</span><span>${(258 + (258 * taxPct) / 100).toFixed(2)}</span></div>
                  </div>
                </div>
              </div>
            )}
          </section>
        </>
      )}

      {showUpgrade && (
        <UpgradeModal
          tiers={catalogue?.planTiers ?? []}
          currentPlan={plan?.plan_type ?? null}
          initialFullName={name}
          initialEmail={email}
          initialPhone={supportPhone}
          onClose={() => setShowUpgrade(false)}
          onUpgraded={() => { setShowUpgrade(false); void load(); }}
        />
      )}
    </div>
  );
}

/* ── Upgrade modal: same Pesepay rail + design as the WiFi portal checkout
   (wifi.preyone.com pay-method tiles) and the POS Upgrade modal — logo rail
   tiles, name/email/phone fields (required by the subscription checkout
   contract; the old admin modal sent none and every attempt 400'd),
   hosted-page hand-off, intent-status polling with failed/success/cancel. ── */
export function UpgradeModal({ tiers, currentPlan, initialFullName = '', initialEmail = '', initialPhone = '', onClose, onUpgraded }: {
  tiers: Array<{ id: string; name: string; price: number; devices: number; tagline: string }>;
  currentPlan: string | null;
  initialFullName?: string;
  initialEmail?: string;
  initialPhone?: string;
  onClose: () => void;
  onUpgraded: () => void;
}) {
  const [tier, setTier] = useState(() => {
    const idx = tiers.findIndex((t) => t.id === currentPlan);
    return idx >= 0 ? tiers[Math.min(idx + 1, tiers.length - 1)].id : (tiers[1]?.id ?? tiers[0]?.id ?? '');
  });
  const [currencyCode, setCurrencyCode] = useState<'USD' | 'ZiG'>('USD');
  const [rail, setRail] = useState<string>('ecocash');
  const [fullName, setFullName] = useState(initialFullName);
  const [email, setEmail] = useState(initialEmail);
  const [phone, setPhone] = useState(initialPhone);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [session, setSession] = useState<CheckoutSession | null>(null);
  const [phase, setPhase] = useState<'form' | 'awaiting' | 'failed' | 'success'>('form');
  const pollRef = useRef<number | null>(null);

  const selected = tiers.find((t) => t.id === tier);
  const selectedRail = RAILS.find((r) => r.key === rail) ?? RAILS[0];
  const amountLabel = `${currencyCode === 'ZiG' ? 'ZiG ' : '$'}${selected?.price ?? 0}`;

  const selectCurrency = (c: 'USD' | 'ZiG') => {
    setCurrencyCode(c);
    // InnBucks/O'mari are USD-only server-side; ZiG falls back to EcoCash.
    const current = RAILS.find((r) => r.key === rail);
    if (current && !(current.currencies as readonly string[]).includes(c)) setRail('ecocash');
  };

  useEffect(() => () => { if (pollRef.current) window.clearInterval(pollRef.current); }, []);

  useEffect(() => {
    if (!session || phase !== 'awaiting') return;
    const started = Date.now();
    const poll = async () => {
      if (Date.now() - started > 300_000) {
        setError('Still waiting for confirmation. If you were charged, contact support with the reference.');
        return;
      }
      try {
        if (session.intentId && session.statusToken) {
          const status = await paymentsApi.get<{ status: string }>(
            `/pesepay/status/${encodeURIComponent(session.intentId)}?token=${encodeURIComponent(session.statusToken)}`
          );
          if (status.status === 'FAILED') {
            setPhase('failed');
            setError('Payment was unsuccessful. No money was taken — please try again.');
            return;
          }
          if (status.status === 'SUCCESS') {
            setPhase('success');
            return;
          }
        }
        const fresh = await subscriptionApi.get<any>('/plans');
        if (fresh?.current?.plan_type === session.tier) {
          setPhase('success');
        }
      } catch { /* transient poll failure — keep waiting */ }
    };
    pollRef.current = window.setInterval(() => { void poll(); }, 4000);
    return () => { if (pollRef.current) window.clearInterval(pollRef.current); pollRef.current = null; };
  }, [session, phase]);

  const start = async () => {
    if (!selected) { setError('Select a plan first.'); return; }
    if (!fullName.trim()) { setError('Enter the client or company name for the invoice.'); return; }
    if (!EMAIL_RE.test(email.trim())) { setError('Enter a valid email address — the payment invoice is sent there.'); return; }
    if (!/^\+?\d{9,15}$/.test(phone.replace(/[\s-]/g, ''))) { setError('Enter a valid phone number for the payment.'); return; }
    setBusy(true);
    setError('');
    try {
      const s = await subscriptionApi.post<CheckoutSession>('/checkout', {
        tier,
        currencyCode,
        paymentMethod: rail,
        fullName: fullName.trim(),
        email: email.trim(),
        phone: phone.trim(),
      });
      setSession(s);
      setPhase('awaiting');
      if (s.redirectUrl) window.open(s.redirectUrl, '_blank', 'noopener');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Checkout failed');
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    if (session?.intentId && session?.statusToken) {
      try {
        await paymentsApi.post('/pesepay/cancel', { intentId: session.intentId, token: session.statusToken });
      } catch { /* best effort */ }
    }
    setPhase('failed');
    setError('Payment was cancelled. No money was taken — retry when ready.');
  };

  const title = phase === 'success'
    ? 'Payment received'
    : phase === 'failed'
      ? 'Payment was unsuccessful'
      : 'Upgrade my plan';

  return (
    <Modal open onClose={onClose} title={title} wide>
      {phase === 'form' && (
        <>
          <div className="gsh-tier-grid">
            {tiers.map((t) => (
              <button key={t.id} className={`gsh-tier ${tier === t.id ? 'selected' : ''}`} onClick={() => setTier(t.id)}>
                {currentPlan === t.id && <span className="gsh-tier-current">CURRENT</span>}
                <span className="gsh-tier-name">{t.name}</span>
                <span className="gsh-tier-price">${t.price}<small>/mo</small></span>
                <span className="gsh-tier-devices">{t.devices >= 9999 ? 'Unlimited devices' : `${t.devices} device(s)`}</span>
                {t.tagline ? <span className="hint">{t.tagline}</span> : null}
              </button>
            ))}
          </div>

          <div className="gsh-pay-label">Where should we send the invoice?</div>
          <div className="auth-field">
            <label>Client / company name</label>
            <input value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Company name" />
          </div>
          <div className="auth-field">
            <label>Email address</label>
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="billing@company.com" />
          </div>
          <div className="auth-field">
            <label>Phone number</label>
            <input type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+263 77 123 4567" />
          </div>

          <div className="gsh-pay-label">Choose a payment method</div>
          <div className="gsh-pay-rails">
            {RAILS.map((r) => {
              const available = (r.currencies as readonly string[]).includes(currencyCode);
              return (
                <button
                  key={r.key}
                  type="button"
                  disabled={!available}
                  title={available ? r.hint : `${r.label} is USD only`}
                  className={`gsh-pay-rail${rail === r.key ? ' selected' : ''}${available ? '' : ' disabled'}`}
                  onClick={() => setRail(r.key)}
                >
                  <img
                    className="gsh-pay-rail-logo"
                    src={r.logo}
                    alt={r.label}
                    onError={(e) => { (e.currentTarget as HTMLImageElement).remove(); }}
                  />
                  <strong>{r.label}</strong>
                  <small>{available ? r.hint : 'USD only'}</small>
                  <span className="gsh-pay-rail-check" aria-hidden>✓</span>
                </button>
              );
            })}
          </div>

          <div className="auth-field">
            <label>Currency</label>
            <div className="method-tabs" style={{ display: 'flex', gap: 6 }}>
              {(['USD', 'ZiG'] as const).map((c) => (
                <button key={c} className={`btn-secondary ${currencyCode === c ? 'active' : ''}`} onClick={() => selectCurrency(c)}>
                  {c}
                </button>
              ))}
            </div>
          </div>

          {error && <div className="form-status form-status--error">{error}</div>}
          <div className="gsh-pay-summary">
            <span>{selected?.name || 'Plan'} · {selectedRail.label}</span>
            <strong>{amountLabel}</strong>
          </div>
          <button className="btn-primary" disabled={busy || tiers.length === 0} onClick={() => void start()}>
            {busy ? 'Starting secure payment…' : `Pay ${amountLabel} with ${selectedRail.label}`}
          </button>
          <p className="hint" style={{ marginTop: 8 }}>
            Secure payment by Preyone Payment. Your invoice is emailed as soon as the payment settles.
          </p>
        </>
      )}

      {phase === 'awaiting' && session && (
        <div className="gsh-pay-stage">
          <h4>Check your {selectedRail.label} phone</h4>
          <p>Approve the payment request to activate {session.name}. Keep this window open.</p>
          {session.instructions && <p className="gsh-pay-instructions">{session.instructions}</p>}
          <div className="gsh-pay-ref"><span>Reference</span><strong>{session.reference}</strong></div>
          {session.invoiceNumber && (
            <div className="gsh-pay-ref"><span>Invoice</span><strong>{session.invoiceNumber}</strong></div>
          )}
          {error && <div className="form-status form-status--error">{error}</div>}
          {session.redirectUrl && (
            <button className="btn-primary" onClick={() => window.open(session.redirectUrl, '_blank', 'noopener')}>
              <FiExternalLink /> Reopen payment page
            </button>
          )}
          <button className="btn-secondary" onClick={() => void cancel()}>Cancel payment</button>
        </div>
      )}

      {(phase === 'failed' || phase === 'success') && session && (
        <div className="gsh-pay-stage">
          <div className={phase === 'success' ? 'gsh-pay-mark ok' : 'gsh-pay-mark fail'} aria-hidden>
            {phase === 'success' ? '✓' : '!'}
          </div>
          <h4>{phase === 'success' ? 'Payment received' : 'Payment was unsuccessful'}</h4>
          <p>
            {phase === 'success'
              ? `${session.name} is now active. The receipt and invoice were sent to ${session.clientEmail || email}.`
              : error || 'No money has been taken for this attempt — you can retry with the same or another payment method.'}
          </p>
          <div className="gsh-pay-ref"><span>Reference</span><strong>{session.reference}</strong></div>
          <div className="gsh-pay-actions">
            {phase === 'failed' && (
              <button className="btn-primary" onClick={() => { setPhase('form'); setSession(null); setError(''); }}>
                Try again
              </button>
            )}
            <button className="btn-secondary" onClick={onUpgraded}>Close</button>
          </div>
        </div>
      )}
    </Modal>
  );
}
