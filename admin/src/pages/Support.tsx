import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client';
import Spinner from '../components/Spinner';
import EmptyState from '../components/EmptyState';
import { showToast } from '../utils/toast';
import './Support.css';

interface SupportMessage {
  uid: number;
  subject: string;
  fromName: string | null;
  fromAddress: string | null;
  date: string | null;
  seen: boolean;
  messageId: string | null;
}

interface SupportMessageDetail extends SupportMessage {
  text: string;
}

interface SupportInboxResponse {
  configured: boolean;
  messages: SupportMessage[];
}

const fmtWhen = (iso: string | null) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const now = Date.now();
  const age = now - d.getTime();
  if (age < 24 * 60 * 60 * 1000) {
    return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  }
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
};

const initials = (name: string | null, address: string | null) => {
  const source = (name || address || '?').trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return source.slice(0, 2).toUpperCase();
};

export default function Support() {
  const [data, setData] = useState<SupportInboxResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [selected, setSelected] = useState<SupportMessage | null>(null);
  const [detail, setDetail] = useState<SupportMessageDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [to, setTo] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [inReplyTo, setInReplyTo] = useState('');
  const [clientName, setClientName] = useState('');
  const [sending, setSending] = useState(false);
  const [status, setStatus] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await api.get<SupportInboxResponse>('/support/messages');
      setData(res);
      setError('');
    } catch (e: any) {
      setError(e?.message || 'Could not load the support inbox.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const open = async (m: SupportMessage) => {
    setSelected(m);
    setDetail(null);
    setDetailLoading(true);
    setStatus(null);
    setTo(m.fromAddress || '');
    setSubject(m.subject.toLowerCase().startsWith('re:') ? m.subject : `Re: ${m.subject}`);
    setInReplyTo(m.messageId || '');
    setClientName(m.fromName || '');
    setBody('');
    try {
      const d = await api.get<SupportMessageDetail>(`/support/messages/${m.uid}`);
      setDetail(d);
    } catch (e: any) {
      setStatus({ type: 'err', msg: e?.message || 'Could not open this message.' });
    } finally {
      setDetailLoading(false);
    }
  };

  const send = async () => {
    if (!to.trim() || !body.trim()) {
      setStatus({ type: 'err', msg: 'Recipient and message are required.' });
      return;
    }
    setSending(true);
    setStatus(null);
    try {
      const res = await api.post<{ message: string }>('/support/send', {
        to: to.trim(),
        subject: subject.trim() || undefined,
        body,
        inReplyTo: inReplyTo || undefined,
        clientName: clientName || undefined,
      });
      setStatus({ type: 'ok', msg: res?.message || 'Reply sent.' });
      setBody('');
      showToast({ title: 'Support reply sent', message: res?.message || `Reply sent to ${to}`, type: 'success' });
    } catch (e: any) {
      setStatus({ type: 'err', msg: e?.message || 'Could not send the reply.' });
    } finally {
      setSending(false);
    }
  };

  if (loading) return <Spinner />;

  const messages = data?.messages ?? [];
  const configured = data?.configured !== false;

  return (
    <div className="support">
      <div className="support__head">
        <h2 className="section-head-title" style={{ margin: 0 }}>SUPPORT INBOX</h2>
        <div className="support__headactions">
          <span className={`support__pill${configured ? '' : ' support__pill--off'}`}>
            <span className="support__dot" />
            {configured ? 'Mailbox connected' : 'Mailbox offline'}
          </span>
          <button className="support__refresh" onClick={() => { setLoading(true); void load(); }}>
            Refresh
          </button>
        </div>
      </div>
      <p className="support__sub">
        Client mail from support@preyone.com · replies leave with the Preyone template.
      </p>

      {error && <div className="support__banner">{error}</div>}
      {!configured && (
        <div className="support__banner">
          The mailbox is not connected on this server yet (SUPPORT_IMAP_*). You can still send a
          branded reply below.
        </div>
      )}

      <div className="support__grid">
        <section className="support__pane" aria-label="Support messages">
          <div className="support__pane-head">
            <h3 className="support__pane-title">INBOX</h3>
            <span className="support__pane-count">{messages.length} message{messages.length === 1 ? '' : 's'}</span>
          </div>
          <div className="support__list">
            {messages.length === 0 ? (
              <div className="support__list-empty">
                {configured ? 'The inbox is empty.' : 'Connect the mailbox to read messages here.'}
              </div>
            ) : (
              messages.map((m) => (
                <button
                  key={m.uid}
                  type="button"
                  className={
                    'support__item' +
                    (selected?.uid === m.uid ? ' is-active' : '') +
                    (m.seen ? '' : ' is-unread')
                  }
                  onClick={() => { void open(m); }}
                  aria-pressed={selected?.uid === m.uid}
                >
                  <span className="support__item-top">
                    <span className="support__avatar" aria-hidden="true">{initials(m.fromName, m.fromAddress)}</span>
                    <span className="support__item-from">{m.fromName || m.fromAddress || 'Unknown sender'}</span>
                    {!m.seen && <span className="support__unread-dot" aria-label="Unread" />}
                    <span className="support__item-time">{fmtWhen(m.date)}</span>
                  </span>
                  <span className="support__item-subject">{m.subject}</span>
                </button>
              ))
            )}
          </div>
        </section>

        <section className="support__pane support__reader" aria-label="Message and reply">
          <div className="support__pane-head">
            <h3 className="support__pane-title">READ &amp; REPLY</h3>
            {selected && <span className="support__pane-count">PIN of the thread #{selected.uid}</span>}
          </div>

          {!selected ? (
            <div className="support__reader-empty">
              <span className="support__reader-empty-glyph" aria-hidden="true">✉</span>
              <strong>SELECT A MESSAGE</strong>
              <span>Read the client message and reply with the branded template from here.</span>
            </div>
          ) : (
            <>
              {detailLoading && !detail ? (
                <div className="support__reader-empty"><Spinner /></div>
              ) : (
                <>
                  <div className="support__msg-head">
                    <h4 className="support__msg-subject">{detail?.subject || selected.subject}</h4>
                    <div className="support__msg-meta">
                      <span>From <b>{detail?.fromAddress || selected.fromAddress || 'unknown'}</b></span>
                      {detail?.date && <span>{new Date(detail.date).toLocaleString()}</span>}
                    </div>
                  </div>
                  {detail?.text && <pre className="support__msg-body">{detail.text}</pre>}
                  {detail === null && !detailLoading && (
                    <pre className="support__msg-body">(Message body unavailable - reply below still works.)</pre>
                  )}
                </>
              )}

              <div className="support__composer">
                <div className="support__composer-grid">
                  <div className="support__field">
                    <label htmlFor="support-to">To</label>
                    <input id="support-to" value={to} onChange={e => setTo(e.target.value)} placeholder="client@example.com" inputMode="email" />
                  </div>
                  <div className="support__field">
                    <label htmlFor="support-subject">Subject</label>
                    <input id="support-subject" value={subject} onChange={e => setSubject(e.target.value)} placeholder="Reply from Preyone Support" />
                  </div>
                </div>
                <label className="support__field" htmlFor="support-body" style={{ marginBottom: 4 }}>
                  <span style={{ fontSize: '9.5px', fontWeight: 700, letterSpacing: '0.14em', textTransform: 'uppercase', color: 'var(--text-dim)' }}>Message</span>
                </label>
                <textarea
                  id="support-body"
                  className="support__textarea"
                  value={body}
                  onChange={e => setBody(e.target.value)}
                  placeholder="Write your reply…"
                />
                <div className="support__composer-foot">
                  <span className="support__hint">Sent from support@preyone.com with the Preyone template.</span>
                  <button className="support__send" onClick={() => { void send(); }} disabled={sending}>
                    {sending ? 'Sending…' : 'Send Reply'}
                  </button>
                </div>
                {status && (
                  <p className={`support__status support__status--${status.type === 'ok' ? 'ok' : 'err'}`} role="status">
                    {status.msg}
                  </p>
                )}
              </div>
            </>
          )}
        </section>
      </div>

      {!configured && messages.length === 0 && (
        <div style={{ marginTop: 16 }}>
          <EmptyState
            title="Inbox not connected"
            message="Add SUPPORT_IMAP_HOST, SUPPORT_IMAP_USER and SUPPORT_IMAP_PASS to the server environment to read support@preyone.com here."
          />
        </div>
      )}
    </div>
  );
}
