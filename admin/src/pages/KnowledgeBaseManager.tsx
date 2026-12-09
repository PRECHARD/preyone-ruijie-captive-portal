import { useCallback, useEffect, useMemo, useState } from 'react';
import { aiSupportApi } from '../api/client';
import './KnowledgeBaseManager.css';

const SITES = ['all', 'preyone', 'wifi', 'starlink', 'pos', 'invoice', 'app', 'transit', 'homeautomate'] as const;
const CHAT_SITES = SITES.filter((site) => site !== 'all');
const CATEGORIES = ['Support', 'WiFi', 'Starlink', 'POS', 'Billing', 'Payments'];

interface KnowledgeRecord {
  id: string;
  title: string;
  category: string;
  target_sites: string[];
  content: string;
  keywords: string[];
  is_active: boolean;
  has_embedding: boolean;
  updated_at: string;
}

interface ChatItem {
  role: 'user' | 'assistant';
  content: string;
  sources?: Array<{ title: string; category: string }>;
}

const emptyDraft = () => ({
  id: '',
  title: '',
  category: 'Support',
  target_sites: ['all'] as string[],
  content: '',
  keywords: '',
  is_active: true,
});

export default function KnowledgeBaseManager() {
  const [records, setRecords] = useState<KnowledgeRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [site, setSite] = useState('all');
  const [query, setQuery] = useState('');
  const [includeInactive, setIncludeInactive] = useState(true);
  const [draft, setDraft] = useState(emptyDraft());
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [importJson, setImportJson] = useState('');
  const [chatSite, setChatSite] = useState('wifi');
  const [chatInput, setChatInput] = useState('');
  const [chat, setChat] = useState<ChatItem[]>([]);
  const [chatBusy, setChatBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (site !== 'all') params.set('site_id', site);
      if (query.trim()) params.set('q', query.trim());
      if (includeInactive) params.set('include_inactive', '1');
      const data = await aiSupportApi.get<{ records: KnowledgeRecord[] }>(`/records?${params.toString()}`);
      setRecords(data.records || []);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [site, query, includeInactive]);

  useEffect(() => { load(); }, [load]);

  const selectedSites = useMemo(() => new Set(draft.target_sites), [draft.target_sites]);

  function toggleSite(value: string) {
    setDraft((current) => {
      const next = new Set(current.target_sites);
      if (next.has(value)) next.delete(value);
      else next.add(value);
      return { ...current, target_sites: next.size ? [...next] : ['all'] };
    });
  }

  function edit(record: KnowledgeRecord) {
    setDraft({
      id: record.id,
      title: record.title,
      category: record.category,
      target_sites: record.target_sites,
      content: record.content,
      keywords: (record.keywords || []).join(', '),
      is_active: record.is_active,
    });
    setStatus('');
    setError('');
  }

  async function save() {
    setError('');
    setStatus('');
    const body = {
      title: draft.title,
      category: draft.category,
      target_sites: draft.target_sites,
      content: draft.content,
      keywords: draft.keywords.split(',').map((item) => item.trim()).filter(Boolean),
      is_active: draft.is_active,
    };
    try {
      if (draft.id) await aiSupportApi.put(`/records/${draft.id}`, body);
      else await aiSupportApi.post('/records', body);
      setStatus(draft.id ? 'Record updated.' : 'Record created.');
      if (!draft.id) setDraft(emptyDraft());
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function deactivate() {
    if (!draft.id) return;
    setError('');
    try {
      await aiSupportApi.del(`/records/${draft.id}`);
      setStatus('Record deactivated. It will no longer be used in answers.');
      setDraft(emptyDraft());
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function bulkImport() {
    setError('');
    setStatus('');
    let parsed: unknown;
    try {
      parsed = JSON.parse(importJson);
    } catch {
      setError('Bulk import must be valid JSON.');
      return;
    }
    try {
      const result = await aiSupportApi.post<{ inserted: number; skipped: number }>('/records/bulk-import', { records: parsed });
      setStatus(`Imported ${result.inserted}. Skipped ${result.skipped}.`);
      setImportJson('');
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function sendTest() {
    const message = chatInput.trim();
    if (!message || chatBusy) return;
    const history = chat.map((item) => ({ role: item.role, content: item.content }));
    setChat((current) => [...current, { role: 'user', content: message }]);
    setChatInput('');
    setChatBusy(true);
    try {
      const data = await aiSupportApi.post<{ reply: string; sources: ChatItem['sources'] }>('/chat', {
        message,
        site_id: chatSite,
        history,
      });
      setChat((current) => [...current, { role: 'assistant', content: data.reply, sources: data.sources }]);
    } catch (err) {
      setChat((current) => [...current, { role: 'assistant', content: (err as Error).message }]);
    } finally {
      setChatBusy(false);
    }
  }

  return (
    <div className="page kb">
      <div className="page-header">
        <div>
          <h2 className="page-title">AI Knowledge Base</h2>
          <p className="page-desc">One set of records for every Preyone site. The assistant can only answer from these records.</p>
        </div>
      </div>

      <p className="kb-note">
        Embed on any portal. The API is the same host the page is already on, so captive-portal CSP stays intact.
        <code>{`<script src="https://app.preyone.com/ai-widget.js" data-site="wifi" async></script>`}</code>
      </p>

      {error && <p className="kb-error">{error}</p>}
      {status && <p className="kb-ok">{status}</p>}

      <div className="kb-grid">
        <section className="kb-panel">
          <div className="kb-toolbar">
            <select value={site} onChange={(event) => setSite(event.target.value)} aria-label="Filter by site">
              {SITES.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
            <input className="kb-search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search title, content, keywords" />
          </div>
          <label className="kb-note">
            <input type="checkbox" checked={includeInactive} onChange={(event) => setIncludeInactive(event.target.checked)} /> Include inactive
          </label>
          <div className="kb-list">
            {loading && <p className="kb-note">Loading records…</p>}
            {!loading && records.length === 0 && <p className="kb-note">No records for this filter.</p>}
            {records.map((record) => (
              <button key={record.id} type="button" className={'kb-item' + (draft.id === record.id ? ' active' : '') + (record.is_active ? '' : ' off')} onClick={() => edit(record)}>
                <strong>{record.title}</strong>
                <small>{record.category} · {record.target_sites.join(', ')} · {record.is_active ? 'active' : 'inactive'}</small>
              </button>
            ))}
          </div>
        </section>

        <section className="kb-panel">
          <div className="kb-actions">
            <button type="button" className="btn-secondary" onClick={() => setDraft(emptyDraft())}>New record</button>
            <button type="button" className="btn-primary" onClick={save}>Save</button>
            {draft.id && <button type="button" className="btn-secondary" onClick={deactivate}>Deactivate</button>}
          </div>
          <label>Title</label>
          <input value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} />
          <label>Category</label>
          <input list="kb-categories" value={draft.category} onChange={(event) => setDraft({ ...draft, category: event.target.value })} />
          <datalist id="kb-categories">{CATEGORIES.map((item) => <option key={item} value={item} />)}</datalist>
          <label>Sites</label>
          <div className="kb-sites">
            {SITES.map((item) => (
              <label key={item}>
                <input type="checkbox" checked={selectedSites.has(item)} onChange={() => toggleSite(item)} /> {item}
              </label>
            ))}
          </div>
          <label>Content</label>
          <textarea value={draft.content} onChange={(event) => setDraft({ ...draft, content: event.target.value })} />
          <label>Keywords, comma separated</label>
          <input value={draft.keywords} onChange={(event) => setDraft({ ...draft, keywords: event.target.value })} />
          <label>
            <input type="checkbox" checked={draft.is_active} onChange={(event) => setDraft({ ...draft, is_active: event.target.checked })} /> Active
          </label>

          <label>Bulk import JSON</label>
          <textarea value={importJson} onChange={(event) => setImportJson(event.target.value)} placeholder='[{"title":"...","content":"...","target_sites":["wifi"]}]' />
          <button type="button" className="btn-secondary" onClick={bulkImport}>Import</button>
        </section>
      </div>

      <section className="kb-panel" style={{ marginTop: 16 }}>
        <h3>Test AI chat</h3>
        <p className="kb-note">Asks the public assistant as the selected site. If the answer is not in the records, it must send the customer to 0771327202.</p>
        <div className="kb-toolbar">
          <select value={chatSite} onChange={(event) => setChatSite(event.target.value)} aria-label="Test site">
            {CHAT_SITES.map((item) => <option key={item} value={item}>{item}</option>)}
          </select>
          <button type="button" className="btn-secondary" onClick={() => setChat([])}>Clear</button>
        </div>
        <div className="kb-chat">
          {chat.map((item, index) => (
            <div key={index} className={'kb-msg ' + item.role}>
              {item.content}
              {item.sources && item.sources.length > 0 && (
                <div className="kb-src">{item.sources.map((source) => source.title).join(' · ')}</div>
              )}
            </div>
          ))}
          {chatBusy && <div className="kb-note">Checking records…</div>}
        </div>
        <div className="kb-toolbar">
          <input value={chatInput} onChange={(event) => setChatInput(event.target.value)} placeholder="Ask a question for this site" onKeyDown={(event) => { if (event.key === 'Enter') sendTest(); }} />
          <button type="button" className="btn-primary" onClick={sendTest} disabled={chatBusy}>Ask</button>
        </div>
      </section>
    </div>
  );
}
