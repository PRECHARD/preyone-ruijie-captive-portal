import React, { createContext, useContext, useEffect, useMemo, useState } from "react";
import { Link, NavLink, Route, Routes, useNavigate, useSearchParams } from "react-router-dom";
import { api, fmtDate, fmtMoney, daysHoursLeft } from "./lib/api";
import { strings, type Lang, type T } from "./lib/i18n";

type Customer = { id: string; fullName?: string | null; email?: string; status?: string };
type Loyalty = {
  consecutive_months: number; current_tier_streak: number; prelite_stamps: number; free_prelite_credits: number;
  min_qualifying_price?: number | string | null; last_monthly_package_code?: string | null; grace_deadline_at?: string | null; last_monthly_expires_at?: string | null;
};
type Voucher = { id: string; code: string; package_tier?: string; price_amount?: number; duration_min?: number; data_limit_gb?: number; is_uncapped?: boolean; expires_at?: string; created_at?: string; activated_at?: string; is_disabled?: boolean };

const LangCtx = createContext<{ lang: Lang; setLang: (l: Lang) => void; t: T }>({ lang: "en", setLang: () => {}, t: strings.en });
const useLang = () => useContext(LangCtx);

const TIERS = [
  { code: "PreLite", name: "PreLite", label: "Daily Basic", price: 1.0, period: "24 hours", data: "5GB", discount: 0, monthly: false, prelite: true },
  { code: "PreLite Plus", name: "PreLite Plus", label: "Starter", price: 1.99, period: "2 days", data: "10GB", discount: 0, monthly: false },
  { code: "PreLink", name: "PreLink", label: "Weekly Standard", price: 4.99, period: "7 days", data: "20GB", discount: 0, monthly: false },
  { code: "PreLinkPlus", name: "PreLinkPlus", label: "Weekly Unlimited", price: 6.99, period: "7 days", data: "Unlimited", discount: 0, monthly: false },
  { code: "PreGo", name: "PreGo", label: "PreGo", price: 7.99, period: "30 days", data: "30GB", discount: 0, monthly: true },
  { code: "PreFlow", name: "PreFlow", label: "PreFlow", price: 9.99, period: "30 days", data: "40GB", discount: 1, monthly: true },
  { code: "PreCore", name: "PreCore", label: "PreCore", price: 14.99, period: "30 days", data: "Unlimited", discount: 2, monthly: true },
  { code: "PreBizPlus", name: "PreBizPlus", label: "Business", price: 19.99, period: "30 days", data: "Unlimited", discount: 3, monthly: true },
  { code: "PreFam", name: "PreFam", label: "Family Pack", price: 24.99, period: "30 days", data: "Unlimited", discount: 5, monthly: true },
  { code: "PreBizPro", name: "PreBizPro", label: "Business Pro", price: 29.99, period: "30 days", data: "Unlimited", discount: 5, monthly: true },
  { code: "PreMax", name: "PreMax", label: "Monthly Pro", price: 34.99, period: "30 days", data: "Unlimited", discount: 5, monthly: true },
  { code: "PreUltra", name: "PreUltra", label: "Monthly Unlimited", price: 44.99, period: "30 days", data: "Unlimited", discount: 5, monthly: true },
  { code: "PreExecutive", name: "PreExecutive", label: "VIP Tier", price: 59.99, period: "30 days", data: "Unlimited", discount: 5, monthly: true },
];

function Shell({ customer, onLogout, children }: { customer: Customer | null; onLogout: () => void; children: React.ReactNode }) {
  const { lang, setLang, t } = useLang();
  return (
    <div className="shell">
      <div className="topbar">
        <div className="brand">
          <img src="https://wifi.preyone.com/images/preyonelogomainzw.png" alt="Preyone" style={{height:54, width:'auto'}} />
          <div>
            <h1><span style={{ color: "var(--cyan)" }}>My WiFi</span></h1>
            <p>{t.tagline}</p>
          </div>
        </div>
        <div className="top-actions">
          <button className={`pill ${lang === "en" ? "active" : ""}`} onClick={() => setLang("en")}>EN</button>
          <button className={`pill ${lang === "sn" ? "active" : ""}`} onClick={() => setLang("sn")}>SN</button>
          {customer ? <button className="pill" onClick={onLogout}>{t.logout}</button> : <Link className="pill active" to="/login">{t.signIn}</Link>}
        </div>
      </div>
      {customer && (
        <nav className="nav">
          <NavLink to="/" end>{t.dashboard}</NavLink>
          <NavLink to="/vouchers">{t.vouchers}</NavLink>
          <NavLink to="/buy">{t.buy}</NavLink>
          <NavLink to="/settings">{t.settings}</NavLink>
        </nav>
      )}
      {children}
      <Footer />
      <WhatsAppFab />
      <AiWidget />
    </div>
  );
}

function Footer() {
  return (
    <footer className="portal-footer">
      <div className="footer-grid">
        <div className="footer-col brand-col">
          <img src="https://wifi.preyone.com/images/preyonelogomainzw.png" alt="Preyone" className="footer-brand-mark" width={180} />
          <p className="footer-tagline">Fast, reliable internet for homes and businesses across Zimbabwe. Stay connected with Preyone UltraNet.</p>
        </div>
        <div className="footer-col">
          <h3>CONTACT</h3>
          <div className="footer-contact-cards">
            <a href="mailto:support@preyone.com" className="footer-card glass"><span className="footer-card-label">Email</span><span className="footer-card-value">support@preyone.com</span></a>
            <a href="tel:+263771327202" className="footer-card glass"><span className="footer-card-label">Call Us</span><span className="footer-card-value">+263 771 327 202</span></a>
            <div className="footer-card glass"><span className="footer-card-label">Location</span><span className="footer-card-value">Harare, Zimbabwe</span></div>
          </div>
        </div>
        <div className="footer-col">
          <h3>QUICK LINKS</h3>
          <ul className="footer-links">
            <li><a href="https://wifi.preyone.com/data">Check My Data</a></li>
            <li><a href="https://wifi.preyone.com/site/" target="_blank" rel="noreferrer">Main Website</a></li>
            <li><a href="https://wifi.preyone.com/terms.html" target="_blank" rel="noreferrer">Terms of Service</a></li>
            <li><a href="https://wifi.preyone.com/#packages-section">View Packages</a></li>
          </ul>
        </div>
        <div className="footer-col">
          <h3>FOLLOW US</h3>
          <div className="footer-follow-panel glass">
            <div className="footer-follow-links">
              <a href="https://www.facebook.com/preyoneenterprise" className="social-icon" target="_blank" rel="noreferrer" aria-label="Facebook">f</a>
              <a href="https://www.instagram.com/preyoneenterprise" className="social-icon" target="_blank" rel="noreferrer" aria-label="Instagram">ig</a>
              <a href="https://x.com/preyonetech" className="social-icon" target="_blank" rel="noreferrer" aria-label="X">x</a>
              <a href="https://youtube.com/@preyonenterprises" className="social-icon" target="_blank" rel="noreferrer" aria-label="YouTube">yt</a>
            </div>
          </div>
        </div>
      </div>
      <div className="footer-bottom"><span>© {new Date().getFullYear()} Preyone UltraNet WiFi. All rights reserved.</span><span>Built for Zimbabwe</span></div>
    </footer>
  );
}

function WhatsAppFab() {
  return (
    <a className="whatsapp-fab" href="https://wa.me/263771327202" target="_blank" rel="noreferrer" aria-label="Chat on WhatsApp">
      <svg viewBox="0 0 24 24" width="28" height="28" fill="currentColor" aria-hidden="true"><path d="M20.52 3.48A11.94 11.94 0 0012.02 0C5.4 0 .02 5.37.02 12c0 2.12.55 4.19 1.6 6.02L0 24l6.15-1.6A11.95 11.95 0 0012.02 24C18.63 24 24 18.63 24 12c0-3.2-1.25-6.21-3.48-8.52zM12.02 21.8c-1.86 0-3.68-.5-5.27-1.44l-.38-.23-3.65.95.97-3.56-.25-.37A9.75 9.75 0 012.2 12c0-5.4 4.4-9.8 9.82-9.8 2.62 0 5.08 1.02 6.93 2.88A9.73 9.73 0 0121.82 12c0 5.41-4.4 9.8-9.8 9.8zm5.38-7.34c-.3-.15-1.75-.86-2.02-.96-.27-.1-.47-.15-.66.15-.2.3-.77.96-.94 1.16-.17.2-.35.22-.64.07-.3-.15-1.25-.46-2.38-1.47-.88-.78-1.48-1.75-1.65-2.04-.17-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.08-.15-.67-1.6-.91-2.2-.24-.57-.48-.5-.66-.5h-.57c-.2 0-.52.07-.79.37-.27.3-1.04 1.02-1.04 2.48 0 1.47 1.07 2.89 1.22 3.09.15.2 2.1 3.2 5.08 4.49.71.31 1.27.49 1.7.63.72.23 1.37.2 1.88.12.57-.08 1.75-.72 2-1.41.25-.7.25-1.29.17-1.41-.07-.12-.27-.2-.57-.35z"/></svg>
    </a>
  );
}

function AiWidget() {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const [msgs, setMsgs] = useState<{role:"user"|"assistant"; text:string}[]>([{role:"assistant", text:"Hi! I'm the Preyone support assistant. How can I help you today?"}]);
  const [busy, setBusy] = useState(false);
  const send = async () => {
    const text = input.trim(); if(!text || busy) return;
    setInput(""); setMsgs(m=>[...m,{role:"user",text}]); setBusy(true);
    try {
      const r = await fetch("/api/ai-support", { method:"POST", headers:{"Content-Type":"application/json"}, credentials:"include", body: JSON.stringify({ message: text, history: msgs.slice(-6) }) });
      const j = await r.json().catch(()=>({}));
      setMsgs(m=>[...m,{role:"assistant", text: j.reply || j.message || "I couldn't reach support right now. Please try again or WhatsApp us."}]);
    } catch {
      setMsgs(m=>[...m,{role:"assistant", text:"I couldn't reach support right now. Please try again or WhatsApp us."}]);
    } finally { setBusy(false); }
  };
  return (
    <div className={`ai-widget ${open ? "open" : ""}`}>
      {open && (
        <div className="ai-panel">
          <div className="ai-head"><div><strong>Preyone Support</strong><div className="muted" style={{fontSize:11}}>AI assistant</div></div><button className="pill" onClick={()=>setOpen(false)}>×</button></div>
          <div className="ai-msgs">{msgs.map((m,i)=><div key={i} className={`ai-msg ${m.role}`}>{m.text}</div>)}</div>
          <div className="ai-input-row">
            <input className="input" value={input} onChange={e=>setInput(e.target.value)} placeholder="Ask about vouchers, data, payments..." onKeyDown={e=>{ if(e.key==='Enter') send(); }} />
            <button className="btn primary" onClick={send} disabled={busy}>Send</button>
          </div>
        </div>
      )}
      <button className="ai-fab" onClick={()=>setOpen(v=>!v)} aria-label="Open support chat">
        <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
      </button>
    </div>
  );
}

function useMe() {
  const [loading, setLoading] = useState(true);
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [loyalty, setLoyalty] = useState<Loyalty | null>(null);
  const load = async () => {
    setLoading(true);
    try {
      const r = await api<{ ok: boolean; customer: Customer; loyalty: Loyalty }>("/api/customer/v1/me");
      setCustomer(r.customer); setLoyalty(r.loyalty);
    } catch { setCustomer(null); setLoyalty(null); }
    finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);
  return { loading, customer, loyalty, setCustomer, setLoyalty, reload: load };
}

function AuthPage({ onAuthed }: { onAuthed: () => void }) {
  const { t } = useLang();
  const nav = useNavigate();
  const [mode, setMode] = useState<"login"|"register"|"claim1"|"claim2"|"forgot"|"reset">("login");
  const [sp] = useSearchParams();
  const resetToken = sp.get("token") || "";
  useEffect(() => { if (window.location.pathname.startsWith("/reset-password") && resetToken) setMode("reset"); }, [resetToken]);
  const [email, setEmail] = useState(""); const [password, setPassword] = useState(""); const [fullName, setFullName] = useState(""); const [phone, setPhone] = useState("");
  const [voucherCode, setVoucherCode] = useState(""); const [phoneLast4, setPhoneLast4] = useState("");
  const [err, setErr] = useState(""); const [msg, setMsg] = useState(""); const [busy, setBusy] = useState(false);

  const submitLogin = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(""); setBusy(true);
    try { await api("/api/customer/v1/auth/login", { method:"POST", body: JSON.stringify({ email, password }) }); onAuthed(); nav("/"); }
    catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  const submitRegister = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(""); setBusy(true);
    try { await api("/api/customer/v1/auth/register", { method:"POST", body: JSON.stringify({ email, password, fullName, phone }) }); onAuthed(); nav("/"); }
    catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  const claimStart = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(""); setMsg("");
    if (!voucherCode.trim() || phoneLast4.trim().length < 4) { setErr("Enter voucher PIN and last 4 digits of phone."); return; }
    setMode("claim2");
  };
  const claimComplete = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(""); setBusy(true);
    try {
      const r = await api<any>("/api/customer/v1/auth/claim-complete", { method:"POST", body: JSON.stringify({ voucherCode, phoneLast4, fullName, email, password }) });
      if (r.accountReady) { onAuthed(); nav("/"); } else { setMsg("Voucher claimed. Add email + password to finish account setup."); }
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  const forgot = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(""); setBusy(true);
    try { await api("/api/customer/v1/auth/forgot-password", { method:"POST", body: JSON.stringify({ email }) }); setMsg(t.checkEmail); }
    catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  const reset = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(""); setBusy(true);
    try { await api("/api/customer/v1/auth/reset-password", { method:"POST", body: JSON.stringify({ token: resetToken, password }) }); setMsg("Password updated. You can sign in now."); setMode("login"); }
    catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };

  return (
    <div className="grid cards">
      <div className="card hero">
        <div className="eyebrow">Preyone UltraNet</div>
        <h2>One account for all your WiFi vouchers.</h2>
        <p>{t.streakInfo} {t.stampInfo}</p>
        <div className="stat-row">
          <div className="stat"><div className="k">Track 1</div><div className="v cyan">$1–$5 off</div><div className="muted">Monthly loyalty</div></div>
          <div className="stat"><div className="k">Track 2</div><div className="v emerald">15 = 1 FREE</div><div className="muted">PreLite stamps</div></div>
        </div>
      </div>

      <div className="card form-card">
        <div className="eyebrow">{t.appName}</div>
        <h3 style={{marginBottom:14}}>{mode === "register" ? t.register : mode.startsWith("claim") ? t.claimTitle : mode==="forgot" ? t.forgotPassword : mode==="reset" ? t.resetPassword : t.signIn}</h3>
        {err && <div className="error">{err}</div>}
        {msg && <div className="success">{msg}</div>}

        {mode === "login" && (
          <form onSubmit={submitLogin}>
            <div className="field"><label>{t.email}</label><input className="input" value={email} onChange={e=>setEmail(e.target.value)} type="email" required /></div>
            <div className="field"><label>{t.password}</label><input className="input" value={password} onChange={e=>setPassword(e.target.value)} type="password" required /></div>
            <button className="btn primary block" disabled={busy} type="submit">{t.signIn}</button>
            <div style={{display:"flex", justifyContent:"space-between", marginTop:12, gap:10, flexWrap:"wrap"}}>
              <button type="button" className="pill" onClick={()=>setMode("register")}>{t.register}</button>
              <button type="button" className="pill" onClick={()=>setMode("claim1")}>{t.claimTitle}</button>
            </div>
            <div style={{marginTop:10}}><button type="button" className="pill" onClick={()=>setMode("forgot")}>{t.forgotPassword}</button></div>
          </form>
        )}

        {mode === "register" && (
          <form onSubmit={submitRegister}>
            <div className="field"><label>{t.fullName}</label><input className="input" value={fullName} onChange={e=>setFullName(e.target.value)} /></div>
            <div className="field"><label>{t.phone}</label><input className="input" value={phone} onChange={e=>setPhone(e.target.value)} placeholder="+263..." /></div>
            <div className="field"><label>{t.email}</label><input className="input" value={email} onChange={e=>setEmail(e.target.value)} type="email" required /></div>
            <div className="field"><label>{t.password}</label><input className="input" value={password} onChange={e=>setPassword(e.target.value)} type="password" minLength={8} required /></div>
            <button className="btn primary block" disabled={busy} type="submit">{t.register}</button>
            <div style={{marginTop:12}}><button type="button" className="pill" onClick={()=>setMode("login")}>{t.back}</button></div>
          </form>
        )}

        {mode === "claim1" && (
          <form onSubmit={claimStart}>
            <p className="muted" style={{marginTop:0}}>{t.claimSubtitle}</p>
            <div className="field"><label>{t.voucherPin}</label><input className="input" value={voucherCode} onChange={e=>setVoucherCode(e.target.value)} required /></div>
            <div className="field"><label>{t.phoneLast4}</label><input className="input" value={phoneLast4} onChange={e=>setPhoneLast4(e.target.value)} maxLength={4} required /></div>
            <button className="btn primary block" type="submit">{t.continue}</button>
            <div style={{marginTop:12}}><button type="button" className="pill" onClick={()=>setMode("login")}>{t.back}</button></div>
          </form>
        )}

        {mode === "claim2" && (
          <form onSubmit={claimComplete}>
            <p className="muted" style={{marginTop:0}}>Voucher verified. Set your account details to save and track all your vouchers.</p>
            <div className="field"><label>{t.fullName}</label><input className="input" value={fullName} onChange={e=>setFullName(e.target.value)} /></div>
            <div className="field"><label>{t.email}</label><input className="input" value={email} onChange={e=>setEmail(e.target.value)} type="email" required /></div>
            <div className="field"><label>{t.password}</label><input className="input" value={password} onChange={e=>setPassword(e.target.value)} type="password" minLength={8} required /></div>
            <button className="btn primary block" disabled={busy} type="submit">{t.finishSetup}</button>
            <div style={{marginTop:12}}><button type="button" className="pill" onClick={()=>setMode("claim1")}>{t.back}</button></div>
          </form>
        )}

        {mode === "forgot" && (
          <form onSubmit={forgot}>
            <div className="field"><label>{t.email}</label><input className="input" value={email} onChange={e=>setEmail(e.target.value)} type="email" required /></div>
            <button className="btn primary block" disabled={busy} type="submit">{t.sendResetLink}</button>
            <div style={{marginTop:12}}><button type="button" className="pill" onClick={()=>setMode("login")}>{t.back}</button></div>
          </form>
        )}

        {mode === "reset" && (
          <form onSubmit={reset}>
            <div className="field"><label>{t.newPassword}</label><input className="input" value={password} onChange={e=>setPassword(e.target.value)} type="password" minLength={8} required /></div>
            <button className="btn primary block" disabled={busy} type="submit">{t.setPassword}</button>
            <div style={{marginTop:12}}><button type="button" className="pill" onClick={()=>setMode("login")}>{t.back}</button></div>
          </form>
        )}
      </div>
    </div>
  );
}

function Dashboard({ customer, loyalty, onReload }: { customer: Customer; loyalty: Loyalty | null; onReload: () => void }) {
  const { t } = useLang();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const streak = Number(loyalty?.consecutive_months || 0);
  const stamps = Number(loyalty?.prelite_stamps || 0);
  const credits = Number(loyalty?.free_prelite_credits || 0);
  const grace = daysHoursLeft(loyalty?.grace_deadline_at);
  const graceActive = !!loyalty?.grace_deadline_at && new Date(loyalty.grace_deadline_at).getTime() > Date.now() && new Date(loyalty.last_monthly_expires_at || 0).getTime() < Date.now();

  const redeem = async () => {
    setBusy(true); setErr(""); setMsg("");
    try {
      const r = await api<any>("/api/customer/v1/loyalty/redeem-prelite", { method: "POST", body: "{}" });
      setMsg(`Free PreLite voucher issued: ${r?.voucher?.code || "created"}`);
      onReload();
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };

  return (
    <div className="grid" style={{ gap: 16 }}>
      <div className="card hero">
        <div className="eyebrow">{t.dashboard}</div>
        <h2>Welcome{customer.fullName ? `, ${customer.fullName.split(" ")[0]}` : ""}.</h2>
        <p>Track your vouchers, keep your monthly streak alive, and collect PreLite stamps for a free day of WiFi.</p>
      </div>

      <div className="grid cards">
        <div className="card">
          <div className="eyebrow">{t.monthlyLoyalty}</div>
          <h3>Monthly consecutive rewards</h3>
          <p className="muted" style={{marginTop:0}}>{t.streakInfo}</p>
          <div className="stat-row">
            <div className="stat"><div className="k">{t.consecutiveMonths}</div><div className="v cyan">{Math.min(streak,3)}/3</div></div>
            <div className="stat"><div className="k">{t.graceWindow}</div><div className="v" style={{fontSize:20}}>{grace || "—"}</div></div>
          </div>
          <div className="progress" style={{marginTop:16}}><span style={{width:`${Math.min(100,(Math.min(streak,3)/3)*100)}%`}} /></div>
          {graceActive && <div className="badge amber" style={{marginTop:14}}>{t.graceActive}</div>}
          <div className="divider" />
          <div style={{display:"flex", flexWrap:"wrap", gap:8}}>
            {[{p:"PreFlow",d:"$1"},{p:"PreCore",d:"$2"},{p:"PreBizPlus",d:"$3"},{p:"PreFam+",d:"$5"}].map(x => (
              <span key={x.p} className={`badge ${streak>=3 ? "emerald" : "gray"}`}>{x.p} {x.d} {streak>=3 ? t.unlocked : t.locked}</span>
            ))}
          </div>
          <div style={{marginTop:16}}><Link className="btn" to="/buy">{t.buyRenew}</Link></div>
        </div>

        <div className="card">
          <div className="eyebrow">{t.preliteStamps}</div>
          <h3>Buy 15, get 1 free</h3>
          <p className="muted" style={{marginTop:0}}>{t.stampInfo}</p>
          <div className="stat-row">
            <div className="stat"><div className="k">Stamps</div><div className="v emerald">{stamps}/15</div></div>
            <div className="stat"><div className="k">Free credits</div><div className="v cyan">{credits}</div></div>
          </div>
          <div className="stamp-grid">
            {Array.from({length:15}).map((_,i)=> {
              const filled = i < stamps;
              return <div key={i} className={`stamp ${filled ? "filled" : ""}`}>{filled ? "✓" : i+1}</div>;
            })}
          </div>
          {err && <div className="error" style={{marginTop:12}}>{err}</div>}
          {msg && <div className="success" style={{marginTop:12}}>{msg}</div>}
          <div style={{marginTop:16, display:"flex", gap:10, flexWrap:"wrap"}}>
            <button className="btn emerald" disabled={busy || credits < 1} onClick={redeem}>{t.activateFree}</button>
            <Link className="btn" to="/buy?package=PreLite">{t.buy} PreLite</Link>
          </div>
          {credits > 0 && <div className="badge emerald" style={{marginTop:12}}>{t.freeCreditAvailable}</div>}
        </div>
      </div>
    </div>
  );
}

function VouchersPage() {
  const { t } = useLang();
  const [items, setItems] = useState<Voucher[]>([]);
  const [err, setErr] = useState("");
  const [claimOpen, setClaimOpen] = useState(false);
  const [code, setCode] = useState(""); const [last4, setLast4] = useState("");
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState("");

  const load = async () => {
    try { const r = await api<{ok:boolean; vouchers:Voucher[]}>("/api/customer/v1/vouchers"); setItems(r.vouchers || []); }
    catch (e:any) { setErr(e.message); }
  };
  useEffect(()=>{ load(); }, []);

  const now = Date.now();
  const active = items.filter(v => !v.is_disabled && v.expires_at && new Date(v.expires_at).getTime() > now);
  const unused = items.filter(v => !v.is_disabled && !v.activated_at && (!v.expires_at || new Date(v.expires_at).getTime() > now));
  const history = items.filter(v => !active.includes(v) && !unused.includes(v));

  const claim = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(""); setMsg("");
    try { await api("/api/customer/v1/vouchers/claim", { method:"POST", body: JSON.stringify({ voucherCode: code, phoneLast4: last4 }) }); setMsg("Voucher linked."); setCode(""); setLast4(""); setClaimOpen(false); load(); }
    catch (e:any) { setErr(e.message); } finally { setBusy(false); }
  };

  const Group = ({title, list}:{title:string; list:Voucher[]}) => (
    <div className="card">
      <div className="eyebrow">{title}</div>
      {list.length === 0 ? <p className="muted">{t.noVouchers}</p> : (
        <div className="list">
          {list.map(v => (
            <div key={v.id} className="voucher-row">
              <div>
                <div className="voucher-code">{v.code}</div>
                <div className="muted" style={{marginTop:6}}>{v.package_tier || "Voucher"} · {v.is_uncapped ? "Unlimited" : `${v.data_limit_gb ?? "—"} GB`}</div>
                <div className="muted" style={{marginTop:4, fontSize:12}}>Expires: {fmtDate(v.expires_at)}</div>
              </div>
              <div style={{display:"flex", gap:8, flexWrap:"wrap"}}>
                <a className="btn" href={`https://wifi.preyone.com/data?voucher=${encodeURIComponent(v.code)}`} target="_blank" rel="noreferrer">{t.openUsage}</a>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );

  return (
    <div className="grid" style={{gap:16}}>
      <div className="card" style={{display:"flex", justifyContent:"space-between", gap:16, alignItems:"center", flexWrap:"wrap"}}>
        <div><div className="eyebrow">{t.vouchers}</div><h3 style={{margin:0}}>Your linked vouchers</h3></div>
        <button className="btn primary" onClick={()=>setClaimOpen(v=>!v)}>{t.claimAnother}</button>
      </div>
      {err && <div className="error">{err}</div>}
      {msg && <div className="success">{msg}</div>}
      {claimOpen && (
        <form className="card" onSubmit={claim}>
          <h3 style={{marginTop:0}}>{t.claimAnother}</h3>
          <div className="grid cards">
            <div className="field"><label>{t.voucherPin}</label><input className="input" value={code} onChange={e=>setCode(e.target.value)} required /></div>
            <div className="field"><label>{t.phoneLast4}</label><input className="input" value={last4} onChange={e=>setLast4(e.target.value)} maxLength={4} required /></div>
          </div>
          <button className="btn primary" disabled={busy} type="submit">{t.continue}</button>
        </form>
      )}
      <Group title={t.active} list={active} />
      <Group title={t.unused} list={unused} />
      <Group title={t.history} list={history} />
      <div className="card"><p className="muted" style={{margin:0}}>Device lock is managed by Preyone for account safety. If you need help, contact support.</p></div>
    </div>
  );
}

function BuyPage({ loyalty }: { loyalty: Loyalty | null }) {
  const { t } = useLang();
  const streak = Number(loyalty?.consecutive_months || 0);
  const eligible = streak >= 3;
  return (
    <div className="grid" style={{gap:16}}>
      <div className="card hero">
        <div className="eyebrow">{t.buy}</div>
        <h2>Choose your package.</h2>
        <p>Monthly loyalty discounts unlock after 3 consecutive monthly renewals. PreLink (Weekly Standard) and PreLinkPlus (Weekly Unlimited) stay available as weekly options.</p>
      </div>
      <div className="grid cards">
        {TIERS.map(tier => {
          const discount = (eligible && tier.discount > 0) ? tier.discount : 0;
          const final = tier.price - discount;
          const label = tier.code === "PreLink" ? "Weekly Standard" : tier.code === "PreLinkPlus" ? "Weekly Unlimited" : tier.label;
          return (
            <div className="card" key={tier.code}>
              <div style={{display:"flex", justifyContent:"space-between", gap:10, alignItems:"flex-start"}}>
                <div>
                  <div className="eyebrow">{tier.code}</div>
                  <h3 style={{marginBottom:4}}>{label}</h3>
                  <div className="muted">{tier.period} · {tier.data}</div>
                </div>
                {discount > 0 ? <span className="badge emerald">-{fmtMoney(discount)}</span> : tier.monthly && tier.discount>0 ? <span className="badge gray">Unlocks at 3 months</span> : null}
              </div>
              <div className="divider" />
              <div className="price">{discount>0 && <s>{fmtMoney(tier.price)}</s>}{fmtMoney(final)}</div>
              <p className="muted" style={{minHeight:40}}>{tier.prelite ? "Counts toward 15-stamp free day reward." : tier.monthly ? "Eligible for monthly loyalty streak." : "Weekly package (no monthly loyalty discount)."}</p>
              <a className="btn primary block" href={`https://wifi.preyone.com/?package=${encodeURIComponent(tier.code)}`} target="_blank" rel="noreferrer">{t.buyRenew}</a>
            </div>
          );
        })}
      </div>
      <div className="card"><p className="muted" style={{margin:0}}>Checkout is completed securely on Preyone UltraNet (Pesepay: EcoCash, InnBucks, O&apos;mari). Your purchased voucher will appear here once linked.</p></div>
    </div>
  );
}

function SettingsPage() {
  const { t } = useLang();
  const [consents, setConsents] = useState<any[]>([]);
  const [msg, setMsg] = useState(""); const [err, setErr] = useState("");
  const [pushStatus, setPushStatus] = useState<string>("");

  const load = async () => {
    try { const r = await api<{ok:boolean; consents:any[]}>("/api/customer/v1/consents"); setConsents(r.consents || []); } catch {}
  };
  useEffect(()=>{ load(); }, []);

  const latest = (purpose: string) => consents.find(c => c.purpose === purpose);
  const toggle = async (purpose: string) => {
    setErr(""); setMsg("");
    const current = !!latest(purpose)?.granted;
    try {
      await api("/api/customer/v1/consents", { method:"POST", body: JSON.stringify({ purpose, granted: !current, policyVersion: "v1" }) });
      setMsg("Saved."); load();
    } catch (e:any) { setErr(e.message); }
  };

  const enablePush = async () => {
    setErr(""); setMsg("");
    try {
      if (!("serviceWorker" in navigator) || !("PushManager" in window)) throw new Error("Push is not supported on this device/browser.");
      const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      const perm = await Notification.requestPermission();
      if (perm !== "granted") throw new Error("Notification permission was not granted.");

      // Get VAPID public key from existing alerts endpoint if available
      let publicKey: string | null = null;
      try { const r = await fetch("/api/alerts/public-key", { credentials:"include" }); const j = await r.json(); publicKey = j.publicKey || null; } catch {}
      if (!publicKey) { setPushStatus("Push permission granted. VAPID key not available yet."); setMsg("Permission granted."); return; }

      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(publicKey) });
      await api("/api/customer/v1/push/subscribe", { method:"POST", body: JSON.stringify({ subscription: sub.toJSON(), deviceId: navigator.userAgent.slice(0,80) }) });
      setPushStatus(t.pushEnabled);
      setMsg(t.pushEnabled);
    } catch (e:any) { setErr(e.message); }
  };

  const Row = ({purpose, label}:{purpose:string; label:string}) => {
    const on = !!latest(purpose)?.granted;
    return (
      <div className="voucher-row">
        <div><div style={{fontWeight:800}}>{label}</div><div className="muted" style={{fontSize:12, marginTop:4}}>{purpose}</div></div>
        <button className={`pill ${on?"emerald":"active"}`} onClick={()=>toggle(purpose)}>{on ? "On" : "Off"}</button>
      </div>
    );
  };

  return (
    <div className="grid" style={{gap:16}}>
      <div className="card">
        <div className="eyebrow">{t.settings}</div>
        <h3 style={{marginTop:0}}>{t.privacy}</h3>
        <p className="muted">You control what messages you receive. You can change these any time.</p>
        {err && <div className="error">{err}</div>}
        {msg && <div className="success">{msg}</div>}
        <div className="list">
          <Row purpose="loyalty_alerts" label={t.loyaltyAlerts} />
          <Row purpose="promotional_offers" label={t.promoOffers} />
          <Row purpose="usage_notifications" label={t.usageNotifications} />
        </div>
      </div>
      <div className="card">
        <div className="eyebrow">{t.pushAlerts}</div>
        <h3 style={{marginTop:0}}>Browser push alerts</h3>
        <p className="muted">Get streak reminders, free-voucher alerts, and usage notifications on this device.</p>
        <button className="btn emerald" onClick={enablePush}>{t.enablePush}</button>
        {pushStatus && <p className="muted" style={{marginTop:12}}>{pushStatus}</p>}
      </div>
    </div>
  );
}

function urlBase64ToUint8Array(base64String: string) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) outputArray[i] = rawData.charCodeAt(i);
  return outputArray;
}

export default function App() {
  const [lang, setLang] = useState<Lang>(() => (localStorage.getItem("mywifi_lang") as Lang) || "en");
  useEffect(()=>{ localStorage.setItem("mywifi_lang", lang); }, [lang]);
  const t = strings[lang];
  const { loading, customer, loyalty, reload, setCustomer } = useMe();
  const nav = useNavigate();

  const logout = async () => {
    try { await api("/api/customer/v1/auth/logout", { method:"POST", body:"{}" }); } catch {}
    setCustomer(null as any);
    nav("/");
    setTimeout(()=>window.location.reload(), 100);
  };

  return (
    <LangCtx.Provider value={{ lang, setLang, t }}>
      <Shell customer={customer} onLogout={logout}>
        {loading ? <div className="card"><p className="muted">Loading...</p></div> : !customer ? (
          <Routes>
            <Route path="/reset-password" element={<AuthPage onAuthed={reload} />} />
            <Route path="*" element={<AuthPage onAuthed={reload} />} />
          </Routes>
        ) : (
          <Routes>
            <Route path="/" element={<Dashboard customer={customer} loyalty={loyalty} onReload={reload} />} />
            <Route path="/vouchers" element={<VouchersPage />} />
            <Route path="/buy" element={<BuyPage loyalty={loyalty} />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="*" element={<Dashboard customer={customer} loyalty={loyalty} onReload={reload} />} />
          </Routes>
        )}
      </Shell>
    </LangCtx.Provider>
  );
}
