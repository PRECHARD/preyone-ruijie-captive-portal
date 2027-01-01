import { useState } from "react";
import { api } from "../api/client";

export default function CustomersLoyalty() {
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<any[]>([]);
  const [selected, setSelected] = useState<any>(null);
  const [ambiguous, setAmbiguous] = useState<any[]>([]);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [reason, setReason] = useState("");
  const [adj, setAdj] = useState({ consecutive_months: "", prelite_stamps: "", free_prelite_credits: "", current_tier_streak: "" });

  const search = async () => { setErr(""); try { const r:any = await api.get(`/wifi-customers/search?q=${encodeURIComponent(q)}`); setRows(r.customers||[]); } catch(e:any){ setErr(e.message);} };
  const open = async (id:string) => { setErr(""); try { const r:any = await api.get(`/wifi-customers/${id}`); setSelected(r); } catch(e:any){ setErr(e.message);} };
  const loadAmbiguous = async () => { try { const r:any = await api.get('/wifi-ambiguous-identities'); setAmbiguous(r.items||[]); } catch(e:any){ setErr(e.message);} };
  const saveAdjustment = async () => {
    if(!selected?.customer?.id) return; setErr(""); setMsg("");
    try {
      const body:any = { reason };
      for (const k of Object.keys(adj) as any[]) { const v = (adj as any)[k]; if(v !== "") body[k]=Number(v); }
      const r:any = await api.post(`/wifi-customers/${selected.customer.id}/adjust-loyalty`, body);
      setMsg("Loyalty updated."); setSelected({ ...selected, loyalty: r.loyalty });
    } catch(e:any){ setErr(e.message); }
  };
  const resolveAmbiguous = async (id:string, action:'dismiss'|'link') => {
    const note = prompt("Note (optional)") || "";
    let customerId; if(action==='link') { customerId = prompt("Customer ID to link to") || ""; if(!customerId) return; }
    try { await api.post(`/wifi-ambiguous-identities/${id}/resolve`, { action, customerId, note }); loadAmbiguous(); } catch(e:any){ setErr(e.message); }
  };

  return <div className="page">
    <div className="page-header"><h1>Customers & Loyalty</h1><p className="muted">Customer 360, manual loyalty adjustments, and ambiguous identity review.</p></div>
    {err && <div className="notice error">{err}</div>}{msg && <div className="notice success">{msg}</div>}
    <div className="card" style={{marginBottom:16}}>
      <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
        <input className="input" placeholder="Search email, phone, voucher code/serial" value={q} onChange={e=>setQ(e.target.value)} />
        <button className="btn" onClick={search}>Search</button>
        <button className="btn" onClick={loadAmbiguous}>Load Ambiguous Queue</button>
      </div>
    </div>
    <div style={{display:'grid',gridTemplateColumns:'minmax(280px, 420px) 1fr',gap:16}}>
      <div className="card">
        <h3>Results</h3>
        {rows.length===0 ? <p className="muted">No results.</p> : rows.map(r => <div key={r.id} style={{padding:'10px 0',borderBottom:'1px solid rgba(255,255,255,.08)',cursor:'pointer'}} onClick={()=>open(r.id)}>
          <div style={{fontWeight:700}}>{r.full_name || 'Unnamed customer'}</div>
          <div className="muted" style={{fontSize:12}}>{r.id}</div>
        </div>)}
      </div>
      <div className="card">
        <h3>Customer 360</h3>
        {!selected ? <p className="muted">Select a customer.</p> : <>
          <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(180px,1fr))',gap:12}}>
            <div><div className="muted">Name</div><div>{selected.customer.full_name || '—'}</div></div>
            <div><div className="muted">Status</div><div>{selected.customer.status}</div></div>
            <div><div className="muted">Customer ID</div><div style={{fontSize:12}}>{selected.customer.id}</div></div>
            <div><div className="muted">Streak</div><div>{selected.loyalty?.consecutive_months ?? 0}</div></div>
            <div><div className="muted">PreLite stamps</div><div>{selected.loyalty?.prelite_stamps ?? 0}</div></div>
            <div><div className="muted">Free credits</div><div>{selected.loyalty?.free_prelite_credits ?? 0}</div></div>
          </div>
          <h4 style={{marginTop:16}}>Identities</h4>
          <ul>{selected.identities?.map((i:any)=><li key={i.id}>{i.type}: {i.value} {i.is_primary?'(primary)':''} {i.verified_at?'✓':''}</li>)}</ul>
          <h4>Linked vouchers</h4>
          <ul>{selected.vouchers?.map((v:any)=><li key={v.id}>{v.code} — {v.package_tier || '—'} — {v.is_disabled?'disabled':(v.expires_at?new Date(v.expires_at).toLocaleDateString():'')}</li>)}</ul>
          <h4>Manual adjustment</h4>
          <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(160px,1fr))',gap:8}}>
            <input className="input" placeholder="Consecutive months" value={adj.consecutive_months} onChange={e=>setAdj({...adj,consecutive_months:e.target.value})} />
            <input className="input" placeholder="PreLite stamps" value={adj.prelite_stamps} onChange={e=>setAdj({...adj,prelite_stamps:e.target.value})} />
            <input className="input" placeholder="Free credits" value={adj.free_prelite_credits} onChange={e=>setAdj({...adj,free_prelite_credits:e.target.value})} />
            <input className="input" placeholder="Tier streak" value={adj.current_tier_streak} onChange={e=>setAdj({...adj,current_tier_streak:e.target.value})} />
          </div>
          <div style={{marginTop:8}}><input className="input" placeholder="Reason (required, audited)" value={reason} onChange={e=>setReason(e.target.value)} /></div>
          <div style={{marginTop:8}}><button className="btn" onClick={saveAdjustment}>Save adjustment</button></div>
          <h4 style={{marginTop:16}}>Recent events</h4>
          <ul>{selected.events?.slice(0,20).map((e:any)=><li key={e.id}><span className="muted">{new Date(e.created_at).toLocaleString()}</span> — {e.event_type}</li>)}</ul>
        </>}
      </div>
    </div>

    <div className="card" style={{marginTop:16}}>
      <h3>Ambiguous Identity Review</h3>
      {ambiguous.length===0 ? <p className="muted">No items loaded.</p> : <div className="table-wrap"><table className="table"><thead><tr><th>When</th><th>Type</th><th>Value</th><th>Reason</th><th>Status</th><th>Action</th></tr></thead><tbody>
        {ambiguous.map((a:any)=><tr key={a.id}><td>{new Date(a.created_at).toLocaleString()}</td><td>{a.identity_type}</td><td>{a.identity_value}</td><td>{a.reason}</td><td>{a.status}</td><td>{a.status==='pending' && <><button className="btn btn-sm" onClick={()=>resolveAmbiguous(a.id,'link')}>Link</button> <button className="btn btn-sm" onClick={()=>resolveAmbiguous(a.id,'dismiss')}>Dismiss</button></>}</td></tr>)}
      </tbody></table></div>}
    </div>
  </div>;
}
