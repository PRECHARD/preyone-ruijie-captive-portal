import { randomUUID } from 'crypto';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { pool } from '../db/pool';
import { sendSupportAck } from './supportMail';

/**
 * Support inbox watcher.
 *
 * Reads the support mailbox over IMAP, sends the branded acknowledgement for
 * new client mail, and exposes the latest messages to the admin console
 * composer. Everything is env-gated: without SUPPORT_IMAP_* settings the
 * watcher simply does not start and the composer reports the inbox as
 * unavailable - the portal itself is never affected.
 */

interface SupportImapConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
}

function config(): SupportImapConfig | null {
  const host = process.env.SUPPORT_IMAP_HOST;
  const user = process.env.SUPPORT_IMAP_USER;
  const pass = process.env.SUPPORT_IMAP_PASS;
  if (!host || !user || !pass) return null;
  const port = Number(process.env.SUPPORT_IMAP_PORT ?? 993);
  return {
    host,
    port: Number.isFinite(port) ? port : 993,
    secure: process.env.SUPPORT_IMAP_SECURE !== 'false',
    user,
    pass,
  };
}

export function isSupportInboxConfigured(): boolean {
  return config() !== null;
}

function client(cfg: SupportImapConfig): ImapFlow {
  return new ImapFlow({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: { user: cfg.user, pass: cfg.pass },
    logger: false,
  });
}

export interface SupportMailbox {
  path: string;
  name: string;
  /** IMAP special-use (Inbox, Sent, Drafts, Junk, Trash...) or null. */
  specialUse: string | null;
  exists: number;
}

function specialUseKey(value: unknown): string | null {
  if (!value) return null;
  return String(value).replace(/^\\/, '');
}

function mapMailbox(m: any): SupportMailbox {
  return {
    path: String(m.path),
    name: String(m.name || m.path),
    specialUse: specialUseKey(m.specialUse),
    exists: Number(m.status?.messages ?? m.exists ?? 0) || 0,
  };
}

/** Every mailbox on the account, with its special-use role for the console rail. */
export async function listSupportMailboxes(): Promise<SupportMailbox[]> {
  const cfg = config();
  if (!cfg) throw new Error('Support inbox is not configured (SUPPORT_IMAP_*)');
  const c = client(cfg);
  await c.connect();
  try {
    const list = await c.list();
    const boxes = list.map(mapMailbox);
    // list() does not carry message counts; one STATUS per folder on the same
    // connection fills the rail without opening each mailbox.
    for (const box of boxes) {
      try {
        const st = await c.status(box.path, { messages: true });
        if (st && typeof st.messages === 'number') box.exists = st.messages;
      } catch { /* folder may not allow STATUS - keep 0 */ }
    }
    return boxes;
  } finally {
    await c.logout().catch(() => undefined);
  }
}

/**
 * Resolve a console-supplied mailbox value to a real path on this account.
 * Accepts a path ('INBOX'), a special-use role ('Trash') or a display name.
 * Anything else is rejected, so the console can never address an arbitrary
 * mailbox name.
 */
function resolveMailboxPath(list: any[], wanted: string): string {
  const norm = String(wanted || 'INBOX').trim().toLowerCase();
  const boxes = list.map(mapMailbox);
  const hit =
    boxes.find((m) => m.path.toLowerCase() === norm) ||
    boxes.find((m) => (m.specialUse || '').toLowerCase() === norm) ||
    boxes.find((m) => m.name.toLowerCase() === norm);
  if (!hit) throw new Error(`Mailbox '${wanted}' not found`);
  return hit.path;
}

export interface SupportMessageSummary {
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

/**
 * Latest messages in the support inbox, newest first. Envelope only: the
 * console needs who wrote, when and about what to reply, not the full body.
 */
export async function listSupportMessages(limit = 25, mailbox = 'INBOX'): Promise<SupportMessageSummary[]> {
  const cfg = config();
  if (!cfg) throw new Error('Support inbox is not configured (SUPPORT_IMAP_*)');
  const max = Math.min(Math.max(Math.floor(limit) || 25, 1), 100);
  const c = client(cfg);
  await c.connect();
  try {
    const mailboxPath = resolveMailboxPath(await c.list(), mailbox);
    const lock = await c.getMailboxLock(mailboxPath);
    try {
      const total = Number(c.mailbox && typeof c.mailbox === 'object' ? c.mailbox.exists : 0) || 0;
      if (total === 0) return [];
      const from = Math.max(1, total - max + 1);
      const out: SupportMessageSummary[] = [];
      for await (const msg of c.fetch(`${from}:*`, { envelope: true, flags: true, uid: true })) {
        const env = msg.envelope;
        const fromAddr = env?.from?.[0];
        const toAddr = env?.to?.[0];
        const flags = msg.flags instanceof Set ? msg.flags : new Set<string>();
        out.push({
          uid: Number(msg.uid),
          subject: String(env?.subject || '(no subject)'),
          fromName: fromAddr?.name ? String(fromAddr.name) : null,
          fromAddress: fromAddr?.address ? String(fromAddr.address) : null,
          toName: toAddr?.name ? String(toAddr.name) : null,
          toAddress: toAddr?.address ? String(toAddr.address) : null,
          date: env?.date ? new Date(env.date).toISOString() : null,
          seen: flags.has('\\Seen'),
          messageId: env?.messageId ? String(env.messageId) : null,
        });
      }
      return out.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    } finally {
      lock.release();
    }
  } finally {
    await c.logout().catch(() => undefined);
  }
}

export interface SupportMessageDetail extends SupportMessageSummary {
  /** Plain-text body (quoted history included), capped for the console. */
  text: string;
}

/**
 * One full message for the console reader. Only the plain-text body is
 * returned: the console renders it as text, so a client's HTML can never be
 * injected into the admin page.
 */
export async function getSupportMessage(uid: number, mailbox = 'INBOX'): Promise<SupportMessageDetail | null> {
  const cfg = config();
  if (!cfg) throw new Error('Support inbox is not configured (SUPPORT_IMAP_*)');
  const wanted = Math.floor(Number(uid));
  if (!Number.isFinite(wanted) || wanted <= 0) return null;
  const c = client(cfg);
  await c.connect();
  try {
    const mailboxPath = resolveMailboxPath(await c.list(), mailbox);
    const lock = await c.getMailboxLock(mailboxPath);
    try {
      // With uid:true the range is read as a UID, so this fetches exactly one message.
      for await (const msg of c.fetch(String(wanted), { envelope: true, flags: true, uid: true, source: true }, { uid: true })) {
        const parsed = msg.source ? await simpleParser(msg.source) : null;
        const env = msg.envelope;
        const fromAddr = env?.from?.[0];
        const text = String(parsed?.text || '').trim();
        return {
          uid: Number(msg.uid),
          subject: String(env?.subject || parsed?.subject || '(no subject)'),
          fromName: fromAddr?.name ? String(fromAddr.name) : null,
          fromAddress: fromAddr?.address ? String(fromAddr.address) : null,
          toName: env?.to?.[0]?.name ? String(env.to[0].name) : null,
          toAddress: env?.to?.[0]?.address ? String(env.to[0].address) : null,
          date: env?.date ? new Date(env.date).toISOString() : null,
          seen: msg.flags instanceof Set ? msg.flags.has('\\Seen') : false,
          messageId: env?.messageId ? String(env.messageId) : null,
          text: text.slice(0, 20000) || '(This message has no plain-text body.)',
        };
      }
      return null;
    } finally {
      lock.release();
    }
  } finally {
    await c.logout().catch(() => undefined);
  }
}

/** Move a message between mailboxes (archive to Trash, restore to INBOX...). */
export async function moveSupportMessage(uid: number, from: string, to: string): Promise<boolean> {
  const cfg = config();
  if (!cfg) throw new Error('Support inbox is not configured (SUPPORT_IMAP_*)');
  const wanted = Math.floor(Number(uid));
  if (!Number.isFinite(wanted) || wanted <= 0) return false;
  const c = client(cfg);
  await c.connect();
  try {
    const list = await c.list();
    const fromPath = resolveMailboxPath(list, from);
    const toPath = resolveMailboxPath(list, to);
    const lock = await c.getMailboxLock(fromPath);
    try {
      const moved = await c.messageMove(String(wanted), toPath, { uid: true });
      return moved !== false;
    } finally {
      lock.release();
    }
  } finally {
    await c.logout().catch(() => undefined);
  }
}

function buildRawMessage(opts: {
  to: string;
  subject: string;
  body: string;
  inReplyTo?: string | null;
}): Buffer {
  const lines = [
    'From: Preyone Support <support@preyone.com>',
    `To: ${opts.to}`,
    `Subject: ${opts.subject.replace(/[\r\n]+/g, ' ')}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${randomUUID()}@preyone.com>`,
    ...(opts.inReplyTo ? [`In-Reply-To: ${opts.inReplyTo}`, `References: ${opts.inReplyTo}`] : []),
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: 8bit',
    '',
    opts.body.replace(/\r?\n/g, '\r\n'),
  ];
  return Buffer.from(lines.join('\r\n'), 'utf8');
}

/** Save the console composer as a real draft in the mailbox's Drafts folder. */
export async function saveSupportDraft(opts: {
  to: string;
  subject: string;
  body: string;
  inReplyTo?: string | null;
}): Promise<boolean> {
  const cfg = config();
  if (!cfg) throw new Error('Support inbox is not configured (SUPPORT_IMAP_*)');
  const c = client(cfg);
  await c.connect();
  try {
    const list = await c.list();
    const drafts = list.find((m: any) => specialUseKey(m.specialUse)?.toLowerCase() === 'drafts');
    if (!drafts) throw new Error('The mailbox has no Drafts folder');
    await c.append(drafts.path, buildRawMessage(opts), ['\\Draft']);
    return true;
  } finally {
    await c.logout().catch(() => undefined);
  }
}

/**
 * File a copy of a reply sent through the SMTP relay into the mailbox's Sent
 * folder. SMTP sends never appear there by themselves, so without this the
 * console would look like it lost the message the client received.
 */
export async function appendSupportSent(opts: {
  to: string;
  subject: string;
  body: string;
  inReplyTo?: string | null;
}): Promise<boolean> {
  const cfg = config();
  if (!cfg) return false;
  const c = client(cfg);
  await c.connect();
  try {
    const list = await c.list();
    const sent = list.find((m: any) => specialUseKey(m.specialUse)?.toLowerCase() === 'sent');
    if (!sent) return false;
    await c.append(sent.path, buildRawMessage(opts), ['\\Seen']);
    return true;
  } finally {
    await c.logout().catch(() => undefined);
  }
}

export interface SupportContact {
  name: string | null;
  address: string;
  messages: number;
  lastAt: string | null;
}

/**
 * Address book derived from the inbox itself: every distinct sender, how often
 * they wrote and when last - no extra storage to fall out of sync.
 */
export async function listSupportContacts(limit = 200): Promise<SupportContact[]> {
  const cfg = config();
  if (!cfg) throw new Error('Support inbox is not configured (SUPPORT_IMAP_*)');
  const max = Math.min(Math.max(Math.floor(limit) || 200, 1), 500);
  const c = client(cfg);
  await c.connect();
  try {
    const lock = await c.getMailboxLock('INBOX');
    try {
      const total = Number(c.mailbox && typeof c.mailbox === 'object' ? c.mailbox.exists : 0) || 0;
      if (total === 0) return [];
      const from = Math.max(1, total - max + 1);
      const byAddress = new Map<string, SupportContact>();
      for await (const msg of c.fetch(`${from}:*`, { envelope: true })) {
        const env = msg.envelope;
        const addr = env?.from?.[0]?.address;
        if (!addr) continue;
        const key = String(addr).toLowerCase();
        const at = env?.date ? new Date(env.date).toISOString() : null;
        const prev = byAddress.get(key);
        if (!prev) {
          byAddress.set(key, { name: env?.from?.[0]?.name ? String(env.from[0].name) : null, address: String(addr), messages: 1, lastAt: at });
        } else {
          prev.messages += 1;
          if (!prev.name && env?.from?.[0]?.name) prev.name = String(env.from[0].name);
          if (at && (!prev.lastAt || at > prev.lastAt)) prev.lastAt = at;
        }
      }
      return [...byAddress.values()].sort((a, b) => (b.lastAt || '').localeCompare(a.lastAt || ''));
    } finally {
      lock.release();
    }
  } finally {
    await c.logout().catch(() => undefined);
  }
}

const ACK_WINDOW_MS = 72 * 60 * 60 * 1000;
const SENDER_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const MAX_ACKS_PER_RUN = 5;
const POLL_MS = 2 * 60 * 1000;

const ackedMessageIds = new Set<string>();
const lastAckBySender = new Map<string, number>();

const SELF_DOMAIN = 'preyone.com';
const NON_HUMAN_LOCAL = /^(no-?reply|do-?not-?reply|mailer-daemon|postmaster|bounce[s]?|notifications?|alerts?)($|[.+-])/i;

function headerValue(raw: Buffer | undefined, name: string): string {
  if (!raw) return '';
  const text = raw.toString('utf8');
  const match = new RegExp(`^${name}:\\s*(.+)$`, 'im').exec(text);
  return match ? match[1].trim() : '';
}

function isAutomated(headers: Buffer | undefined): boolean {
  const auto = headerValue(headers, 'Auto-Submitted');
  if (auto && !/^no$/i.test(auto)) return true;
  const precedence = headerValue(headers, 'Precedence');
  if (/^(bulk|list|junk)$/i.test(precedence)) return true;
  if (headerValue(headers, 'List-Unsubscribe')) return true;
  return false;
}

/**
 * Durable per-message marker: a custom IMAP keyword, so an acknowledged mail
 * stays UNREAD in the mailbox while no worker can acknowledge it twice - across
 * cluster instances and restarts, unlike an in-memory set.
 */
const ACK_KEYWORD = 'PreyoneAcked';
const SUPPORT_INBOX_LOCK = 'preyone:support-inbox';

function hasAckKeyword(flags: Set<string>): boolean {
  for (const flag of flags) {
    if (String(flag).toLowerCase() === ACK_KEYWORD.toLowerCase()) return true;
  }
  return false;
}

/** One inbox pass: acknowledge fresh client mail, never old or machine mail. */
export async function processSupportInboxOnce(now = Date.now()): Promise<number> {
  const cfg = config();
  if (!cfg) return 0;

  // Cluster-wide single pass: four PM2 workers poll the same mailbox, and only
  // one may decide who gets acknowledged.
  const lockClient = await pool.connect();
  let locked = false;
  try {
    const lock = await lockClient.query(
      `SELECT pg_try_advisory_lock(hashtext($1)::bigint) AS locked`,
      [SUPPORT_INBOX_LOCK]
    );
    locked = Boolean(lock.rows[0]?.locked);
    if (!locked) return 0;

    const c = client(cfg);
    await c.connect();
    let acked = 0;
    try {
      const mailboxLock = await c.getMailboxLock('INBOX');
      try {
        for await (const msg of c.fetch(
          { seen: false },
          { envelope: true, flags: true, headers: ['Auto-Submitted', 'Precedence', 'List-Unsubscribe'], uid: true }
        )) {
          if (acked >= MAX_ACKS_PER_RUN) break;
          const env = msg.envelope;
          const flags = msg.flags instanceof Set ? msg.flags : new Set<string>();
          if (hasAckKeyword(flags)) continue;
          const fromAddr = env?.from?.[0]?.address;
          if (!fromAddr) continue;
          const local = fromAddr.split('@')[0] || '';
          const domain = (fromAddr.split('@')[1] || '').toLowerCase();
          if (domain === SELF_DOMAIN || NON_HUMAN_LOCAL.test(local)) continue;
          if (isAutomated(msg.headers)) continue;
          const sentAt = env?.date ? new Date(env.date).getTime() : now;
          if (!Number.isFinite(sentAt) || now - sentAt > ACK_WINDOW_MS) continue;
          const key = env?.messageId ? String(env.messageId) : `${fromAddr}:${sentAt}:${env?.subject || ''}`;
          if (ackedMessageIds.has(key)) continue;
          const last = lastAckBySender.get(fromAddr) || 0;
          if (now - last < SENDER_COOLDOWN_MS) continue;

          const ok = await sendSupportAck({
            to: fromAddr,
            originalSubject: env?.subject ? String(env.subject) : null,
            clientName: env?.from?.[0]?.name ? String(env.from[0].name) : null,
          });
          ackedMessageIds.add(key);
          if (ok) {
            lastAckBySender.set(fromAddr, now);
            acked += 1;
            await c.messageFlagsAdd(msg.uid, [ACK_KEYWORD], { uid: true }).catch((err) => {
              console.warn(`[support-inbox] acked but could not mark message: ${err instanceof Error ? err.message : err}`);
            });
            console.log(`[support-inbox] acknowledged ${fromAddr} for "${env?.subject || '(no subject)'}"`);
          }
        }
      } finally {
        mailboxLock.release();
      }
    } finally {
      await c.logout().catch(() => undefined);
    }
    // The dedupe set only needs to outlive the acknowledgement window.
    if (ackedMessageIds.size > 5000) ackedMessageIds.clear();
    return acked;
  } finally {
    if (locked) {
      await lockClient
        .query(`SELECT pg_advisory_unlock(hashtext($1)::bigint)`, [SUPPORT_INBOX_LOCK])
        .catch(() => undefined);
    }
    lockClient.release();
  }
}

let timer: ReturnType<typeof setInterval> | null = null;
let running = false;

export function startSupportInboxWorker(): void {
  if (timer || !isSupportInboxConfigured()) return;
  const tick = () => {
    if (running) return;
    running = true;
    processSupportInboxOnce()
      .catch((err) => console.error('[support-inbox] pass failed', err instanceof Error ? err.message : err))
      .finally(() => {
        running = false;
      });
  };
  setTimeout(tick, 20_000)?.unref?.();
  timer = setInterval(tick, POLL_MS);
  timer.unref?.();
  console.log('Support inbox watcher scheduled every 2 minute(s).');
}
