import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FiAlertOctagon, FiCornerUpLeft, FiFileText, FiFolder, FiInbox, FiMail,
  FiRefreshCw, FiSave, FiSend, FiSettings, FiTrash2, FiUsers,
} from 'react-icons/fi';
import { api } from '../api/client';
import Spinner from '../components/Spinner';
import { showToast } from '../utils/toast';
import './Support.css';

interface SupportMailbox {
  path: string;
  name: string;
  specialUse: string | null;
  exists: number;
}

interface SupportMessage {
  uid: number;
  subject: string;
  fromName: string | null;
  fromAddress: string | null;
  toName: string | null;
  toAddress: string | null;
  date: string | null;
  seen: boolean;
  messageId: string | null;
}

interface SupportMessageDetail extends SupportMessage {
  text: string;
}

interface SupportContact {
  name: string | null;
  address: string;
  messages: number;
  lastAt: string | null;
}

interface MailboxResponse { configured: boolean; mailboxes: SupportMailbox[] }
interface MessagesResponse { configured: boolean; mailbox?: string; messages: SupportMessage[] }
interface ContactsResponse { configured: boolean; contacts: SupportContact[] }

type Panel = 'mail' | 'contacts' | 'settings';

const SIG_KEY = 'support_signature';
const SIG_ON_KEY = 'support_signature_enabled';

const fmtWhen = (iso: string | null) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  if (Date.now() - d.getTime() < 24 * 60 * 60 * 1000) {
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

const roleKey = (m: SupportMailbox) => (m.specialUse || m.name || '').toLowerCase();

const folderIcon = (m: SupportMailbox) => {
  const key = roleKey(m);
  if (key.includes('inbox')) return <FiInbox />;
  if (key.includes('draft')) return <FiFileText />;
  if (key.includes('sent')) return <FiSend />;
  if (key.includes('junk') || key.includes('spam')) return <FiAlertOctagon />;
  if (key.includes('trash') || key.includes('deleted')) return <FiTrash2 />;
  return <FiFolder />;
};

const folderLabel = (m: SupportMailbox) => {
  const key = roleKey(m);
  if (key.includes('inbox')) return 'Inbox';
  if (key.includes('draft')) return 'Drafts';
  if (key.includes('sent')) return 'Sent';
  if (key.includes('junk') || key.includes('spam')) return 'Junk';
  if (key.includes('trash') || key.includes('deleted')) return 'Trash';
  return m.name;
};

const FOLDER_ORDER = ['inbox', 'draft', 'sent', 'junk', 'trash'];

export default function Support() {
  const [panel, setPanel] = useState<Panel>('mail');
  const [mailboxes, setMailboxes] = useState<SupportMailbox[]>([]);
  const [configured, setConfigured] = useState(true);
  const [activeMailbox, setActiveMailbox] = useState('INBOX');
  const [messages, setMessages] = useState<SupportMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [listLoading, setListLoading] = useState(false);
  const [error, setError] = useState('');

  const [selected, setSelected] = useState<SupportMessage | null>(null);
  const [detail, setDetail] = useState<SupportMessageDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [composing, setComposing] = useState(false);

  const [contacts, setContacts] = useState<SupportContact[]>([]);
  const [contactsLoading, setContactsLoading] = useState(false);

  const [to, setTo] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [inReplyTo, setInReplyTo] = useState('');
  const [clientName, setClientName] = useState('');
  const [sending, setSending] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [status, setStatus] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  const [signature, setSignature] = useState(() => {
    try { return localStorage.getItem(SIG_KEY) || ''; } catch { return ''; }
  });
  const [signatureOn, setSignatureOn] = useState(() => {
    try { return localStorage.getItem(SIG_ON_KEY) !== 'false'; } catch { return true; }
  });

  const activeMailboxObj = useMemo(
    () => mailboxes.find((m) => m.path === activeMailbox) ?? null,
    [mailboxes, activeMailbox]
  );
  const isDrafts = roleKey(activeMailboxObj ?? { specialUse: null, name: '' } as SupportMailbox).includes('draft');
  const isTrash = roleKey(activeMailboxObj ?? { specialUse: null, name: '' } as SupportMailbox).match(/trash|deleted|junk|spam/) !== null;

  const loadMailboxes = useCallback(async () => {
    try {
      const res = await api.get<MailboxResponse>('/support/mailboxes');
      setConfigured(res.configured !== false);
      const ordered = [...(res.mailboxes || [])].sort((a, b) => {
        const ai = FOLDER_ORDER.findIndex((k) => roleKey(a).includes(k));
        const bi = FOLDER_ORDER.findIndex((k) => roleKey(b).includes(k));
        return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi);
      });
      setMailboxes(ordered);
      const inbox = ordered.find((m) => roleKey(m).includes('inbox'));
      if (inbox) setActiveMailbox((prev) => (prev === 'INBOX' ? inbox.path : prev));
    } catch (e: any) {
      setConfigured(false);
      setError(e?.message || 'Could not reach the support mailbox.');
    }
  }, []);

  const loadMessages = useCallback(async (mailbox: string) => {
    setListLoading(true);
    try {
      const res = await api.get<MessagesResponse>(`/support/messages?mailbox=${encodeURIComponent(mailbox)}`);
      setConfigured(res.configured !== false);
      setMessages(res.messages || []);
      setError('');
    } catch (e: any) {
      setError(e?.message || 'Could not load messages.');
    } finally {
      setListLoading(false);
      setLoading(false);
    }
  }, []);

  const loadContacts = useCallback(async () => {
    setContactsLoading(true);
    try {
      const res = await api.get<ContactsResponse>('/support/contacts');
      setContacts(res.contacts || []);
    } catch (e: any) {
      setError(e?.message || 'Could not load contacts.');
    } finally {
      setContactsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMailboxes();
    void loadMessages('INBOX');
    void loadContacts();
  }, [loadMailboxes, loadMessages, loadContacts]);

  const pickMailbox = (m: SupportMailbox) => {
    setActiveMailbox(m.path);
    setSelected(null);
    setDetail(null);
    setComposing(false);
    void loadMessages(m.path);
  };

  const open = async (m: SupportMessage) => {
    setSelected(m);
    setComposing(false);
    setDetail(null);
    setDetailLoading(true);
    setStatus(null);
    if (isDrafts) {
      // A draft has no useful "from" - it is our own unsent mail.
      setTo(m.toAddress || '');
      setSubject(m.subject);
      setInReplyTo('');
      setClientName(m.toName || '');
    } else {
      setTo(m.fromAddress || '');
      setSubject(m.subject.toLowerCase().startsWith('re:') ? m.subject : `Re: ${m.subject}`);
      setInReplyTo(m.messageId || '');
      setClientName(m.fromName || '');
    }
    setBody('');
    try {
      const d = await api.get<SupportMessageDetail>(
        `/support/messages/${m.uid}?mailbox=${encodeURIComponent(activeMailbox)}`
      );
      setDetail(d);
      if (isDrafts) {
        setTo(d.toAddress || '');
        setSubject(d.subject);
        setBody(d.text || '');
      }
    } catch (e: any) {
      setStatus({ type: 'err', msg: e?.message || 'Could not open this message.' });
    } finally {
      setDetailLoading(false);
    }
  };

  const startNew = (contact?: SupportContact) => {
    setSelected(null);
    setDetail(null);
    setComposing(true);
    setStatus(null);
    setTo(contact?.address || '');
    setClientName(contact?.name || '');
    setSubject('');
    setInReplyTo('');
    setBody('');
    setPanel('mail');
    document.getElementById('support-body')?.focus();
  };

  const move = async (toMailbox: string) => {
    if (!selected) return;
    try {
      await api.post(`/support/messages/${selected.uid}/move`, { from: activeMailbox, to: toMailbox });
      showToast({ title: 'Message moved', message: `Moved to ${toMailbox}`, type: 'success' });
      setSelected(null);
      setDetail(null);
      void loadMessages(activeMailbox);
      void loadMailboxes();
    } catch (e: any) {
      setStatus({ type: 'err', msg: e?.message || 'Could not move the message.' });
    }
  };

  const trashMailbox = mailboxes.find((m) => roleKey(m).match(/trash|deleted/))?.path || 'Trash';
  const junkMailbox = mailboxes.find((m) => roleKey(m).match(/junk|spam/))?.path || 'Junk';
  const inboxMailbox = mailboxes.find((m) => roleKey(m).includes('inbox'))?.path || 'INBOX';

  const finalBody = () => {
    const sig = signature.trim();
    return signatureOn && sig ? `${body.trim()}\n\n--\n${sig}` : body;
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
        body: finalBody(),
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

  const saveDraft = async () => {
    if (!to.trim() || !body.trim()) {
      setStatus({ type: 'err', msg: 'Recipient and message are required to save a draft.' });
      return;
    }
    setSavingDraft(true);
    setStatus(null);
    try {
      const res = await api.post<{ message: string }>('/support/drafts', {
        to: to.trim(),
        subject: subject.trim() || undefined,
        body: finalBody(),
        inReplyTo: inReplyTo || undefined,
      });
      setStatus({ type: 'ok', msg: res?.message || 'Draft saved.' });
      showToast({ title: 'Draft saved', message: res?.message || 'Draft saved to the mailbox', type: 'success' });
      void loadMailboxes();
    } catch (e: any) {
      setStatus({ type: 'err', msg: e?.message || 'Could not save the draft.' });
    } finally {
      setSavingDraft(false);
    }
  };

  const persistSignature = (value: string, enabled: boolean) => {
    setSignature(value);
    setSignatureOn(enabled);
    try {
      localStorage.setItem(SIG_KEY, value);
      localStorage.setItem(SIG_ON_KEY, String(enabled));
    } catch { /* storage unavailable */ }
  };

  if (loading) return <Spinner />;

  const readerOpen = !!selected || composing || isDrafts;

  return (
    <div className="support">
      <div className="support__head">
        <h2 className="section-head-title" style={{ margin: 0 }}>SUPPORT INBOX</h2>
        <div className="support__headactions">
          <span className={`support__pill${configured ? '' : ' support__pill--off'}`}>
            <span className="support__dot" />
            {configured ? 'Mailbox connected' : 'Mailbox offline'}
          </span>
          <button className="support__refresh" onClick={() => { void loadMailboxes(); void loadMessages(activeMailbox); void loadContacts(); }}>
            <FiRefreshCw /> Refresh
          </button>
          <button className="support__refresh" onClick={() => startNew()}>
            <FiMail /> Compose
          </button>
        </div>
      </div>
      <p className="support__sub">
        Client mail from support@preyone.com · replies leave with the Preyone template.
      </p>

      <div className="support__tabs" role="tablist" aria-label="Support sections">
        <button role="tab" aria-selected={panel === 'mail'} className={panel === 'mail' ? 'is-active' : ''} onClick={() => setPanel('mail')}>
          <FiInbox /> Mail
        </button>
        <button role="tab" aria-selected={panel === 'contacts'} className={panel === 'contacts' ? 'is-active' : ''} onClick={() => { setPanel('contacts'); void loadContacts(); }}>
          <FiUsers /> Contacts
        </button>
        <button role="tab" aria-selected={panel === 'settings'} className={panel === 'settings' ? 'is-active' : ''} onClick={() => setPanel('settings')}>
          <FiSettings /> Settings
        </button>
      </div>

      {error && <div className="support__banner">{error}</div>}
      {!configured && (
        <div className="support__banner">
          The mailbox is not connected on this server yet (SUPPORT_IMAP_*). You can still send a
          branded reply from Compose.
        </div>
      )}

      {panel === 'mail' && (
        <div className="support__app">
          <nav className="support__folders" aria-label="Mail folders">
            {mailboxes.length === 0 && <span className="support__folder-empty">No folders</span>}
            {mailboxes.map((m) => (
              <button
                key={m.path}
                type="button"
                className={'support__folder' + (m.path === activeMailbox ? ' is-active' : '')}
                onClick={() => pickMailbox(m)}
              >
                {folderIcon(m)}
                <span className="support__folder-label">{folderLabel(m)}</span>
                <span className="support__folder-count">{m.exists}</span>
              </button>
            ))}
          </nav>

          <section className="support__pane" aria-label="Support messages">
            <div className="support__pane-head">
              <h3 className="support__pane-title">{(activeMailboxObj && folderLabel(activeMailboxObj).toUpperCase()) || 'INBOX'}</h3>
              <span className="support__pane-count">
                {listLoading ? 'loading…' : `${messages.length} message${messages.length === 1 ? '' : 's'}`}
              </span>
            </div>
            <div className="support__list">
              {messages.length === 0 ? (
                <div className="support__list-empty">
                  {configured ? 'Nothing in this folder.' : 'Connect the mailbox to read messages here.'}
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
                      <span className="support__item-from">
                        {isDrafts ? (m.toAddress || 'Draft') : (m.fromName || m.fromAddress || 'Unknown sender')}
                      </span>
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
              {selected && <span className="support__pane-count">#{selected.uid}</span>}
            </div>

            {!readerOpen ? (
              <div className="support__reader-empty">
                <span className="support__reader-empty-glyph" aria-hidden="true">✉</span>
                <strong>SELECT A MESSAGE</strong>
                <span>Read the client message and reply with the branded template from here.</span>
              </div>
            ) : (
              <>
                {selected && (
                  <div className="support__msg-head">
                    <h4 className="support__msg-subject">{detail?.subject || selected.subject}</h4>
                    <div className="support__msg-meta">
                      <span>From <b>{detail?.fromAddress || selected.fromAddress || 'unknown'}</b></span>
                      {detail?.date && <span>{new Date(detail.date).toLocaleString()}</span>}
                    </div>
                    <div className="support__msg-actions">
                      {isTrash ? (
                        <button className="support__mini" onClick={() => { void move(inboxMailbox); }}>
                          <FiCornerUpLeft /> Restore
                        </button>
                      ) : (
                        <>
                          <button className="support__mini" onClick={() => { void move(junkMailbox); }}>
                            <FiAlertOctagon /> Junk
                          </button>
                          <button className="support__mini support__mini--danger" onClick={() => { void move(trashMailbox); }}>
                            <FiTrash2 /> Trash
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                )}

                {selected && (detailLoading && !detail ? (
                  <div className="support__reader-empty"><Spinner /></div>
                ) : detail?.text ? (
                  <pre className="support__msg-body">{detail.text}</pre>
                ) : (
                  <pre className="support__msg-body">(Message body unavailable - you can still reply below.)</pre>
                ))}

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
                    <div className="support__composer-buttons">
                      <button className="support__ghost" onClick={() => { void saveDraft(); }} disabled={savingDraft}>
                        <FiSave /> {savingDraft ? 'Saving…' : 'Save Draft'}
                      </button>
                      <button className="support__send" onClick={() => { void send(); }} disabled={sending}>
                        {sending ? 'Sending…' : 'Send Reply'}
                      </button>
                    </div>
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
      )}

      {panel === 'contacts' && (
        <section className="support__pane">
          <div className="support__pane-head">
            <h3 className="support__pane-title">CONTACTS</h3>
            <span className="support__pane-count">{contacts.length} sender{contacts.length === 1 ? '' : 's'}</span>
          </div>
          {contactsLoading ? (
            <div className="support__reader-empty"><Spinner /></div>
          ) : contacts.length === 0 ? (
            <div className="support__list-empty">No contacts yet - they appear from the senders in your inbox.</div>
          ) : (
            <ul className="support__contacts">
              {contacts.map((c) => (
                <li key={c.address} className="support__contact">
                  <span className="support__avatar" aria-hidden="true">{initials(c.name, c.address)}</span>
                  <span className="support__contact-id">
                    <strong>{c.name || c.address}</strong>
                    {c.name && <em>{c.address}</em>}
                  </span>
                  <span className="support__contact-meta">{c.messages} msg · {fmtWhen(c.lastAt)}</span>
                  <button className="support__mini" onClick={() => startNew(c)}>
                    <FiMail /> Write
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {panel === 'settings' && (
        <section className="support__pane support__settings">
          <div className="support__pane-head">
            <h3 className="support__pane-title">SETTINGS</h3>
          </div>
          <div className="support__settings-body">
            <div className="support__setting">
              <div className="support__setting-copy">
                <strong>Signature</strong>
                <span>Appended to replies sent from this console (kept in this browser).</span>
              </div>
              <label className="support__switch">
                <input
                  type="checkbox"
                  checked={signatureOn}
                  onChange={(e) => persistSignature(signature, e.target.checked)}
                />
                <span>Include signature</span>
              </label>
            </div>
            <textarea
              className="support__textarea"
              value={signature}
              onChange={(e) => persistSignature(e.target.value, signatureOn)}
              placeholder={'Preyone Support\n+263 771 327 202'}
              aria-label="Signature"
            />
            <div className="support__setting support__setting--info">
              <div className="support__setting-copy">
                <strong>Mailbox</strong>
                <span>{configured ? 'Connected over IMAP · support@preyone.com' : 'Not connected on this server (SUPPORT_IMAP_*).'}</span>
              </div>
              <span className={`support__pill${configured ? '' : ' support__pill--off'}`}>
                <span className="support__dot" />{configured ? 'Online' : 'Offline'}
              </span>
            </div>
            <div className="support__setting support__setting--info">
              <div className="support__setting-copy">
                <strong>Automatic acknowledgement</strong>
                <span>New client mail is acknowledged once with the branded template (server-side, no duplicates).</span>
              </div>
            </div>
            <div className="support__setting support__setting--info">
              <div className="support__setting-copy">
                <strong>Template</strong>
                <span>Preyone dark-glass shell · logo header and footer · replyable, no repeated contact block.</span>
              </div>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
