import { Router, Request, Response } from 'express';
import express from 'express';
import { timingSafeEqual } from 'crypto';
import { pool } from '../db/pool';

/**
 * Brevo transactional-event webhook.
 *
 * The relay reports the real lifecycle of a message here (sent, delivered,
 * bounced, opened...), which SMTP itself cannot tell us: a 250 only means the
 * relay accepted it. Events are stored in `support_mail_events`; the admin
 * console polls them for desktop notifications.
 *
 * Protect the URL with a token: configure it in Brevo as
 *   https://<host>/api/webhooks/brevo?token=<BREVO_WEBHOOK_TOKEN>
 */
export const brevoWebhookRouter = Router();

function tokenMatches(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

brevoWebhookRouter.post('/', express.urlencoded({ extended: false }), async (req: Request, res: Response) => {
  const expected = process.env.BREVO_WEBHOOK_TOKEN || '';
  if (!expected) {
    res.status(503).json({ error: 'BREVO_WEBHOOK_TOKEN is not configured' });
    return;
  }
  const provided = String(req.query.token || req.headers['x-brevo-token'] || '');
  if (!tokenMatches(provided, expected)) {
    res.status(401).json({ error: 'unauthorized' });
    return;
  }

  const body = (req.body ?? {}) as Record<string, any> | Array<Record<string, any>>;
  const events = Array.isArray(body) ? body : [body];
  let saved = 0;
  for (const ev of events.slice(0, 50)) {
    if (!ev || typeof ev !== 'object') continue;
    const event = String(ev.event || ev.type || '').trim().slice(0, 40);
    if (!event) continue;
    const rawId = ev['message-id'] ?? ev.messageId ?? ev.message_id ?? null;
    const messageId = rawId == null ? null : String(Array.isArray(rawId) ? rawId[0] : rawId).slice(0, 998);
    await pool.query(
      `INSERT INTO support_mail_events (event, email, message_id, subject, reason, payload)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
      [
        event,
        ev.email ? String(ev.email).trim().slice(0, 254) : null,
        messageId,
        ev.subject ? String(ev.subject).slice(0, 300) : null,
        ev.reason ? String(ev.reason).slice(0, 500) : null,
        JSON.stringify(ev).slice(0, 20000),
      ]
    );
    saved += 1;
  }
  res.json({ ok: true, saved });
});
