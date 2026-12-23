import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FiAlertOctagon, FiCornerUpLeft, FiFileText, FiFolder, FiInbox, FiMail,
  FiRefreshCw, FiSave, FiSend, FiSettings, FiTrash2, FiUsers,
} from 'react-icons/fi';
import { api } from '../api/client';
import Spinner from '../components/Spinner';
import { showToast } from '../utils/toast';
import {
  notificationPermission,
  notificationsSupported,
  notifyDesktop,
  requestNotificationPermission,
} from '../utils/desktopNotify';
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

interface SupportSettings {
  signature: string;
  signature_enabled: boolean;
  notify_enabled: boolean;
  updated_at: string | null;
}

interface SupportEvent {
  id: string;
  event: string;
  email: string | null;
  subject: string | null;
  reason: string | null;
  created_at: string;
}

const EVENT_LABEL: Record<string, string> = {
  sent: 'Email sent',
  delivered: 'Email delivered',
  opened: 'Email opened',
  click: 'Email link clicked',
  hard_bounce: 'Email bounced',
  soft_bounce: 'Email delayed',
  blocked: 'Email blocked',
  spam: 'Email marked as spam',
};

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
  const [events, setEvents] = useState<SupportEvent[]>([]);

  const [to, setTo] = useState('');
  const [subject, setSubject] = useState('');
  const [bodyText, setBodyText] = useState('');
  const editorRef = useRef<HTMLDivElement | null>(null);
  const savedRangeRef = useRef<Range | null>(null);
  const [inReplyTo, setInReplyTo] = useState('');
  const [clientName, setClientName] = useState('');
  const [sending, setSending] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [status, setStatus] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  const [signature, setSignature] = useState('');
  const [signatureOn, setSignatureOn] = useState(true);
  const [notifyEnabled, setNotifyEnabled] = useState(false);
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [permission, setPermission] = useState(notificationPermission());
  const inboxCountRef = useRef<number | null>(null);
  const lastEventRef = useRef<string>(new Date().toISOString());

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

  useEffect(() => {
    if (panel !== 'settings') return;
    api.get<SupportEvent[]>('/support/events')
      .then((list) => setEvents(Array.isArray(list) ? list : []))
      .catch(() => undefined);
  }, [panel]);

  useEffect(() => {
    api.get<SupportSettings>('/support/settings')
      .then((s) => {
        setSignature(s.signature || '');
        setSignatureOn(s.signature_enabled !== false);
        setNotifyEnabled(!!s.notify_enabled);
      })
      .catch(() => undefined);
  }, []);

  // Desktop notifications while the console is open: new mail (inbox count
  // rises) and relay lifecycle events (sent / delivered / bounced).
  useEffect(() => {
    if (!notifyEnabled) return;
    let stopped = false;
    const tick = async () => {
      if (document.hidden) return;
      try {
        const boxes = await api.get<MailboxResponse>('/support/mailboxes');
        if (stopped) return;
        const inbox = (boxes.mailboxes || []).find((m) => roleKey(m).includes('inbox'));
        const count = inbox?.exists ?? null;
        if (count != null) {
          if (inboxCountRef.current != null && count > inboxCountRef.current) {
            notifyDesktop('New support email', `${count - inboxCountRef.current} new message(s) in support@preyone.com`);
          }
          inboxCountRef.current = count;
        }
        const events = await api.get<SupportEvent[]>(`/support/events?since=${encodeURIComponent(lastEventRef.current)}`);
        if (stopped || !Array.isArray(events) || !events.length) return;
        lastEventRef.current = events[0].created_at;
        for (const ev of events.slice(0, 5)) {
          notifyDesktop(EVENT_LABEL[ev.event] || `Email ${ev.event}`, ev.subject || ev.email || ev.reason || undefined);
        }
      } catch {
        /* transient mailbox or relay error - retried on the next tick */
      }
    };
    void tick();
    const timer = window.setInterval(() => { void tick(); }, 60_000);
    return () => { stopped = true; window.clearInterval(timer); };
  }, [notifyEnabled]);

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
    setEditorHtml('');
    try {
      const d = await api.get<SupportMessageDetail>(
        `/support/messages/${m.uid}?mailbox=${encodeURIComponent(activeMailbox)}`
      );
      setDetail(d);
      if (isDrafts) {
        setTo(d.toAddress || '');
        setSubject(d.subject);
        setEditorHtml(textToHtml(d.text || ''));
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
    setEditorHtml('');
    setPanel('mail');
    editorRef.current?.focus();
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

  // ── Rich composer (a small document editor, no external editor library) ──
  const escapeText = (value: string) => value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

  const textToHtml = (text: string) => text
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((para) => `<p>${para.split('\n').map(escapeText).join('<br>')}</p>`)
    .join('');

  const editorText = () => editorRef.current?.innerText || editorRef.current?.textContent || '';

  const setEditorHtml = (html: string) => {
    if (editorRef.current) editorRef.current.innerHTML = html;
    setBodyText(editorText());
  };

  const signatureHtml = () => {
    const sig = signature.trim();
    if (!signatureOn || !sig) return '';
    return `<p><br></p><p>--</p><p>${escapeText(sig).replace(/\n/g, '<br>')}</p>`;
  };

  const rememberSelection = () => {
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && editorRef.current?.contains(sel.anchorNode)) {
      savedRangeRef.current = sel.getRangeAt(0).cloneRange();
    }
  };

  const exec = (command: string, value?: string) => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.focus();
    const sel = window.getSelection();
    if (sel && savedRangeRef.current) {
      sel.removeAllRanges();
      sel.addRange(savedRangeRef.current);
    }
    try {
      document.execCommand(command, false, value);
    } catch {
      /* command unsupported in this browser */
    }
    rememberSelection();
    setBodyText(editorText());
  };

  const finalBodyText = () => {
    const sig = signature.trim();
    return signatureOn && sig ? `${bodyText.trim()}\n\n--\n${sig}` : bodyText;
  };

  const send = async () => {
    if (!to.trim() || !bodyText.trim()) {
      setStatus({ type: 'err', msg: 'Recipient and message are required.' });
      return;
    }
    setSending(true);
    setStatus(null);
    try {
      const res = await api.post<{ message: string }>('/support/send', {
        to: to.trim(),
        subject: subject.trim() || undefined,
        body: finalBodyText(),
        bodyHtml: (editorRef.current?.innerHTML || '') + signatureHtml(),
        inReplyTo: inReplyTo || undefined,
        clientName: clientName || undefined,
      });
      setStatus({ type: 'ok', msg: res?.message || 'Reply sent.' });
      setEditorHtml('');
      showToast({ title: 'Support reply sent', message: res?.message || `Reply sent to ${to}`, type: 'success' });
      notifyDesktop('Support reply sent', `To ${to.trim()}`);
    } catch (e: any) {
      setStatus({ type: 'err', msg: e?.message || 'Could not send the reply.' });
    } finally {
      setSending(false);
    }
  };

  const saveDraft = async () => {
    if (!to.trim() || !bodyText.trim()) {
      setStatus({ type: 'err', msg: 'Recipient and message are required to save a draft.' });
      return;
    }
    setSavingDraft(true);
    setStatus(null);
    try {
      const res = await api.post<{ message: string }>('/support/drafts', {
        to: to.trim(),
        subject: subject.trim() || undefined,
        body: finalBodyText(),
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

  const saveSettings = async (patch: Partial<{ signature: string; signatureEnabled: boolean; notifyEnabled: boolean }>) => {
    setSettingsSaving(true);
    try {
      await api.put('/support/settings', patch);
      setStatus({ type: 'ok', msg: 'Settings saved.' });
    } catch (e: any) {
      setStatus({ type: 'err', msg: e?.message || 'Could not save settings.' });
    } finally {
      setSettingsSaving(false);
    }
  };

  const toggleNotify = async (next: boolean) => {
    if (next) {
      const granted = await requestNotificationPermission();
      setPermission(notificationPermission());
      if (!granted) {
        setStatus({ type: 'err', msg: 'Windows notifications are blocked for this site. Allow them in the browser first.' });
        return;
      }
    }
    setNotifyEnabled(next);
    await saveSettings({ notifyEnabled: next });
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
                      <span>To <b>{detail?.toAddress || selected.toAddress || 'support@preyone.com'}</b></span>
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
                  <span
                    id="support-body-label"
                    style={{ fontSize: '9.5px', fontWeight: 700, letterSpacing: '0.14em', textTransform: 'uppercase', color: 'var(--text-dim)', marginBottom: 4 }}
                  >
                    Message
                  </span>
                  <div className="support__editor">
                    <div className="support__toolbar" role="toolbar" aria-label="Formatting">
                      <button type="button" className="support__tool" title="Bold" aria-label="Bold" onMouseDown={e => e.preventDefault()} onClick={() => exec('bold')}><b>B</b></button>
                      <button type="button" className="support__tool" title="Italic" aria-label="Italic" onMouseDown={e => e.preventDefault()} onClick={() => exec('italic')}><i>I</i></button>
                      <button type="button" className="support__tool" title="Underline" aria-label="Underline" onMouseDown={e => e.preventDefault()} onClick={() => exec('underline')}><u>U</u></button>
                      <button type="button" className="support__tool" title="Strikethrough" aria-label="Strikethrough" onMouseDown={e => e.preventDefault()} onClick={() => exec('strikeThrough')}><s>S</s></button>
                      <span className="support__tool-sep" />
                      <select className="support__tool-select" aria-label="Font" defaultValue="" onChange={e => exec('fontName', e.target.value)}>
                        <option value="" disabled>Font</option>
                        <option value="Montserrat, sans-serif">Montserrat</option>
                        <option value="'Segoe UI', sans-serif">Segoe UI</option>
                        <option value="Georgia, serif">Georgia</option>
                        <option value="'Courier New', monospace">Courier</option>
                      </select>
                      <select className="support__tool-select" aria-label="Text size" defaultValue="" onChange={e => exec('fontSize', e.target.value)}>
                        <option value="" disabled>Size</option>
                        <option value="2">Small</option>
                        <option value="3">Normal</option>
                        <option value="4">Large</option>
                        <option value="5">X-Large</option>
                        <option value="6">Huge</option>
                      </select>
                      <input
                        type="color"
                        className="support__tool-color"
                        aria-label="Text color"
                        title="Text color"
                        defaultValue="#e879f9"
                        onChange={e => exec('foreColor', e.target.value)}
                      />
                      <span className="support__tool-sep" />
                      <select className="support__tool-select" aria-label="Block style" defaultValue="" onChange={e => exec('formatBlock', e.target.value)}>
                        <option value="" disabled>Style</option>
                        <option value="p">Paragraph</option>
                        <option value="h2">Heading</option>
                        <option value="h3">Subheading</option>
                        <option value="blockquote">Quote</option>
                      </select>
                      <button type="button" className="support__tool" title="Bulleted list" aria-label="Bulleted list" onMouseDown={e => e.preventDefault()} onClick={() => exec('insertUnorderedList')}>•≡</button>
                      <button type="button" className="support__tool" title="Numbered list" aria-label="Numbered list" onMouseDown={e => e.preventDefault()} onClick={() => exec('insertOrderedList')}>1≡</button>
                      <button type="button" className="support__tool" title="Align left" aria-label="Align left" onMouseDown={e => e.preventDefault()} onClick={() => exec('justifyLeft')}>⇤</button>
                      <button type="button" className="support__tool" title="Align center" aria-label="Align center" onMouseDown={e => e.preventDefault()} onClick={() => exec('justifyCenter')}>↔</button>
                      <span className="support__tool-sep" />
                      <button type="button" className="support__tool" title="Clear formatting" aria-label="Clear formatting" onMouseDown={e => e.preventDefault()} onClick={() => exec('removeFormat')}>⌫</button>
                    </div>
                    <div
                      id="support-body"
                      ref={editorRef}
                      className="support__paper"
                      contentEditable
                      suppressContentEditableWarning
                      role="textbox"
                      aria-multiline="true"
                      aria-labelledby="support-body-label"
                      data-placeholder="Write your reply…"
                      onInput={() => setBodyText(editorText())}
                      onBlur={rememberSelection}
                      onKeyUp={rememberSelection}
                      onMouseUp={rememberSelection}
                    />
                  </div>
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
                <span>Appended to replies sent from this console (saved in the database).</span>
              </div>
              <label className="support__switch">
                <input
                  type="checkbox"
                  checked={signatureOn}
                  onChange={(e) => setSignatureOn(e.target.checked)}
                />
                <span>Include signature</span>
              </label>
            </div>
            <textarea
              className="support__textarea"
              value={signature}
              onChange={(e) => setSignature(e.target.value)}
              placeholder={'Preyone Support\n+263 771 327 202'}
              aria-label="Signature"
            />
            <div className="support__setting">
              <div className="support__setting-copy">
                <strong>Windows notifications</strong>
                <span>
                  Toast alerts for new mail, sent, delivered and bounced messages while this
                  console is open. Permission: {permission}.
                </span>
              </div>
              <label className="support__switch">
                <input
                  type="checkbox"
                  checked={notifyEnabled}
                  disabled={!notificationsSupported()}
                  onChange={(e) => { void toggleNotify(e.target.checked); }}
                />
                <span>{notificationsSupported() ? 'Enable notifications' : 'Not supported in this browser'}</span>
              </label>
            </div>
            <div>
              <button className="support__send" onClick={() => { void saveSettings({ signature, signatureEnabled: signatureOn }); }} disabled={settingsSaving}>
                {settingsSaving ? 'Saving…' : 'Save Settings'}
              </button>
            </div>
            {status && (
              <p className={`support__status support__status--${status.type === 'ok' ? 'ok' : 'err'}`} role="status">
                {status.msg}
              </p>
            )}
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
            <div className="support__setting support__setting--info">
              <div className="support__setting-copy">
                <strong>Mail activity</strong>
                <span>Lifecycle events reported by the relay (sent, delivered, bounced).</span>
              </div>
            </div>
            {events.length === 0 ? (
              <p className="support__hint">No relay events recorded yet.</p>
            ) : (
              <ul className="support__events">
                {events.slice(0, 10).map((ev) => (
                  <li key={ev.id}>
                    <span className="support__event-name">{EVENT_LABEL[ev.event] || ev.event}</span>
                    <span className="support__event-subject">{ev.subject || ev.email || ev.reason || ''}</span>
                    <em>{new Date(ev.created_at).toLocaleString()}</em>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
