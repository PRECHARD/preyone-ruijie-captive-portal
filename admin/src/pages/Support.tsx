import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client';
import Spinner from '../components/Spinner';
import EmptyState from '../components/EmptyState';
import { showToast } from '../utils/toast';

interface SupportMessage {
  uid: number;
  subject: string;
  fromName: string | null;
  fromAddress: string | null;
  date: string | null;
  seen: boolean;
  messageId: string | null;
}

interface SupportInboxResponse {
  configured: boolean;
  messages: SupportMessage[];
}

const fmtWhen = (iso: string | null) => {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString();
};

export default function Support() {
  const [data, setData] = useState<SupportInboxResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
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

  const replyTo = (m: SupportMessage) => {
    setTo(m.fromAddress || '');
    setSubject(m.subject.toLowerCase().startsWith('re:') ? m.subject : `Re: ${m.subject}`);
    setInReplyTo(m.messageId || '');
    setClientName(m.fromName || '');
    setBody('');
    setStatus(null);
    document.getElementById('support-body')?.focus();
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

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h2 className="page-title">Support Inbox</h2>
          <p className="page-desc">
            Client mail from the support mailbox, answered with the Preyone template.
          </p>
        </div>
        <button className="btn-secondary" onClick={() => { setLoading(true); void load(); }}>Refresh</button>
      </div>

      {error && <div className="form-status form-status--error" style={{ marginBottom: 16 }}>{error}</div>}
      {status && (
        <div className={`form-status form-status--${status.type === 'ok' ? 'success' : 'error'}`} style={{ marginBottom: 16 }}>
          {status.msg}
        </div>
      )}

      {data && !data.configured ? (
        <EmptyState
          title="Inbox not connected"
          message="Add SUPPORT_IMAP_HOST, SUPPORT_IMAP_USER and SUPPORT_IMAP_PASS to the server environment to read support@preyone.com here. Replies below still send through the branded template."
        />
      ) : (
        <div className="card">
          {!data || data.messages.length === 0 ? (
            <EmptyState title="Inbox is empty" message="No messages in the support mailbox yet." />
          ) : (
            <table className="data-table">
              <thead>
                <tr><th>From</th><th>Subject</th><th>Received</th><th>Actions</th></tr>
              </thead>
              <tbody>
                {data.messages.map((m) => (
                  <tr key={m.uid} style={{ opacity: m.seen ? 0.6 : 1 }}>
                    <td>
                      <div>{m.fromName || m.fromAddress || 'Unknown'}</div>
                      {m.fromName && m.fromAddress && (
                        <div className="muted" style={{ fontSize: 11 }}>{m.fromAddress}</div>
                      )}
                    </td>
                    <td>{m.subject}</td>
                    <td>{fmtWhen(m.date)}</td>
                    <td>
                      <button className="btn-sm" onClick={() => replyTo(m)} disabled={!m.fromAddress}>
                        Reply
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      <div className="card" style={{ marginTop: 16 }}>
        <div className="page-header" style={{ marginBottom: 8 }}>
          <h3 className="page-title" style={{ fontSize: 16 }}>Compose Reply</h3>
        </div>
        <div className="auth-form">
          <div className="auth-field">
            <label htmlFor="support-to">To</label>
            <input id="support-to" value={to} onChange={e => setTo(e.target.value)} placeholder="client@example.com" inputMode="email" />
          </div>
          <div className="auth-field">
            <label htmlFor="support-subject">Subject</label>
            <input id="support-subject" value={subject} onChange={e => setSubject(e.target.value)} placeholder="Reply from Preyone Support" />
          </div>
          <div className="auth-field">
            <label htmlFor="support-body">Message</label>
            <textarea
              id="support-body"
              value={body}
              onChange={e => setBody(e.target.value)}
              placeholder="Write your reply…"
              style={{ minHeight: 140, resize: 'vertical', background: 'var(--surface2)', border: '1px solid var(--border)', color: 'var(--text)', borderRadius: 6, padding: 10, fontFamily: 'var(--font-body)', fontSize: 13 }}
            />
          </div>
          <button className="auth-btn" onClick={send} disabled={sending}>
            {sending ? 'Sending…' : 'Send Branded Reply'}
          </button>
        </div>
      </div>
    </div>
  );
}
