import { useEffect, useState } from "react";
import { api } from "../api/client";

export default function DiscountCommissions() {
  const [rows, setRows] = useState<any[]>([]);
  const [totals, setTotals] = useState<any>(null);
  const [err, setErr] = useState("");

  useEffect(() => { (async()=>{
    try { const r:any = await api.get('/wifi-discount-commission-summary'); setRows(r.rows||[]); setTotals(r.totals||null); }
    catch(e:any){ setErr(e.message); }
  })(); }, []);

  const money = (v:any) => `$${Number(v||0).toFixed(2)}`;

  return <div className="page">
    <div className="page-header"><h1>Discounts & Commissions</h1><p className="muted">Staff commission is calculated on Final Price / Commission Base (after loyalty discounts), never on inflated list price.</p></div>
    {err && <div className="notice error">{err}</div>}
    {totals && <div className="stats-grid" style={{marginBottom:16}}>
      <div className="stat-card"><div className="stat-label">List price total</div><div className="stat-value">{money(totals.list_price)}</div></div>
      <div className="stat-card"><div className="stat-label">Discount total</div><div className="stat-value">{money(totals.discount_amount)}</div></div>
      <div className="stat-card"><div className="stat-label">Final price total</div><div className="stat-value">{money(totals.final_price)}</div></div>
      <div className="stat-card"><div className="stat-label">Commission base total</div><div className="stat-value">{money(totals.commission_base_amount)}</div></div>
    </div>}
    <div className="card">
      <div className="table-wrap"><table className="table"><thead><tr><th>Date</th><th>Staff</th><th>Voucher</th><th>Package</th><th>List</th><th>Discount</th><th>Final</th><th>Commission Base</th><th>Pct</th><th>Commission Due</th></tr></thead><tbody>
        {rows.map((r:any)=><tr key={r.id}>
          <td>{r.sold_at ? new Date(r.sold_at).toLocaleString() : '—'}</td>
          <td>{r.sold_by_name || '—'}</td>
          <td>{r.voucher_code || '—'}</td>
          <td>{r.package_tier || '—'}</td>
          <td>{money(r.list_price ?? r.amount)}</td>
          <td>{r.discount_type ? `${money(r.discount_amount)} (${r.discount_type})` : money(r.discount_amount)}</td>
          <td>{money(r.final_price ?? r.amount)}</td>
          <td>{money(r.commission_base_amount ?? r.final_price ?? r.amount)}</td>
          <td>{Number(r.commission_pct||0).toFixed(2)}%</td>
          <td>{money(r.commission_due)}</td>
        </tr>)}
      </tbody></table></div>
    </div>
  </div>;
}
