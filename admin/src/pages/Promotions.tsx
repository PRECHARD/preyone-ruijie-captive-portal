import { useState, useEffect } from "react";
import { api } from "../api/client";

export default function Promotions() {
  const [items, setItems] = useState<any[]>([]);
  const [name, setName] = useState("");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [actionUrl, setActionUrl] = useState("https://mywifi.preyone.com");
  const [channel, setChannel] = useState<"email"|"web_push"|"in_app">("email");
  const [filter, setFilter] = useState({ loyaltyStreakMin: "", preliteStampsMin: "", tier: "" });
  const [preview, setPreview] = useState<any>(null);
  const [metrics, setMetrics] = useState<any>(null);
  const [err, setErr] = useState(""); const [msg, setMsg] = useState("");

  const load = async () => { try { const r:any = await api.get('/wifi-promotions'); setItems(r.promotions||[]); } catch(e:any){ setErr(e.message);} };
  useEffect(()=>{ load(); }, []);

  const buildFilter = () => ({
    loyaltyStreakMin: filter.loyaltyStreakMin===""?null:Number(filter.loyaltyStreakMin),
    preliteStampsMin: filter.preliteStampsMin===""?null:Number(filter.preliteStampsMin),
    tier: filter.tier || null,
  });

  const create = async () => {
    setErr(""); setMsg("");
    try {
      await api.post('/wifi-promotions', { name, subject, message, actionUrl, channel, filter: buildFilter() });
      setMsg('Promotion created (draft).'); setName(''); setSubject(''); setMessage(''); load();
    } catch(e:any){ setErr(e.message); }
  };

  const previewAudience = async (id:string) => {
    setErr(""); try { const r:any = await api.post(`/wifi-promotions/${id}/preview`, { channel, filter: buildFilter() }); setPreview({ id, ...r }); } catch(e:any){ setErr(e.message); }
  };

  const dispatch = async (id:string) => {
    if(!confirm('Send this promotion to consented audience now?')) return;
    setErr(""); setMsg("");
    try { const r:any = await api.post(`/wifi-promotions/${id}/dispatch`, { channel, filter: buildFilter(), subject, message, actionUrl }); setMsg(`Sent ${r.sent}, failed ${r.failed}, audience ${r.audience}`); load(); } catch(e:any){ setErr(e.message); }
  };

  const loadMetrics = async (id:string) => {
    try { const r:any = await api.get(`/wifi-promotions/${id}/metrics`); setMetrics(r); } catch(e:any){ setErr(e.message); }
  };

  return <div className="page">
    <div className="page-header"><h1>Promotions</h1><p className="muted">Consent-gated campaigns. Audience is evaluated at send time (no cached PII lists).</p></div>
    {err && <div className="notice error">{err}</div>}{msg && <div className="notice success">{msg}</div>}
    <div className="card" style={{marginBottom:16}}>
      <h3>Create campaign</h3>
      <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(220px,1fr))',gap:8}}>
        <input className="input" placeholder="Campaign name" value={name} onChange={e=>setName(e.target.value)} />
        <input className="input" placeholder="Subject" value={subject} onChange={e=>setSubject(e.target.value)} />
        <select className="input" value={channel} onChange={e=>setChannel(e.target.value as any)}><option value="email">Email (Brevo)</option><option value="web_push">Web Push</option><option value="in_app">In-app record</option></select>
        <input className="input" placeholder="Action URL" value={actionUrl} onChange={e=>setActionUrl(e.target.value)} />
        <input className="input" placeholder="Min loyalty streak" value={filter.loyaltyStreakMin} onChange={e=>setFilter({...filter, loyaltyStreakMin:e.target.value})} />
        <input className="input" placeholder="Min PreLite stamps" value={filter.preliteStampsMin} onChange={e=>setFilter({...filter, preliteStampsMin:e.target.value})} />
        <input className="input" placeholder="Tier (e.g. PreCore)" value={filter.tier} onChange={e=>setFilter({...filter, tier:e.target.value})} />
      </div>
      <div style={{marginTop:8}}><textarea className="input" rows={4} placeholder="Message" value={message} onChange={e=>setMessage(e.target.value)} /></div>
      <div style={{marginTop:8}}><button className="btn" onClick={create}>Create draft</button></div>
    </div>

    {preview && <div className="card" style={{marginBottom:16}}><strong>Audience preview:</strong> {preview.audienceCount} consented customers ({preview.channel})</div>}

    <div className="card">
      <h3>Campaigns</h3>
      <div className="table-wrap"><table className="table"><thead><tr><th>Created</th><th>Name</th><th>Status</th><th>Channel</th><th>Actions</th></tr></thead><tbody>
        {items.map((p:any)=><tr key={p.id}>
          <td>{new Date(p.created_at).toLocaleString()}</td>
          <td>{p.name}</td><td>{p.status}</td><td>{p.payload?.channel || '—'}</td>
          <td style={{display:'flex',gap:6,flexWrap:'wrap'}}>
            <button className="btn btn-sm" onClick={()=>previewAudience(p.id)}>Preview audience</button>
            <button className="btn btn-sm" onClick={()=>dispatch(p.id)}>Send</button>
            <button className="btn btn-sm" onClick={()=>loadMetrics(p.id)}>Metrics</button>
          </td>
        </tr>)}
      </tbody></table></div>
    </div>

    {metrics && <div className="card" style={{marginTop:16}}>
      <h3>Metrics: {metrics.promotion?.name}</h3>
      <p>Redemptions: {metrics.redemptions}</p>
      <div className="table-wrap"><table className="table"><thead><tr><th>Channel</th><th>Status</th><th>Count</th></tr></thead><tbody>
        {metrics.logs?.map((l:any,i:number)=><tr key={i}><td>{l.channel}</td><td>{l.status}</td><td>{l.n}</td></tr>)}
      </tbody></table></div>
    </div>}
  </div>;
}
