import { Router, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import { pool } from '../db/pool';
import { sendHomeLeadEmail } from '../services/homeEmail';

/**
 * Public lead capture for homeautomate.preyone.com.
 *
 * The contact page used to be a pair of mailto/WhatsApp links, so an enquiry
 * that did not open a mail client was lost. This endpoint stores the enquiry
 * and emails the team. It is deliberately unauthenticated (the visitor has no
 * account yet) and rate-limited; it only inserts into `home_leads`.
 *
 * Mounted BEFORE the protected homeAutomateRouter on the same prefix. Express
 * falls through for every path this router does not define.
 */
export const homeLeadsRouter = Router();

const leadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 8,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many enquiries from this connection. Try again in 15 minutes.' },
});

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const str = (v: unknown, max = 2000): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');

homeLeadsRouter.post('/leads', leadLimiter, async (req: Request, res: Response) => {
  // Honeypot: a real visitor never fills this hidden field. Answer success so
  // bots do not retry, but store nothing.
  if (str(req.body?.website)) {
    res.status(201).json({ received: true });
    return;
  }

  const name = str(req.body?.name, 120);
  const email = str(req.body?.email, 200).toLowerCase();
  const phone = str(req.body?.phone, 40);
  const location = str(req.body?.location, 120);
  const homeType = str(req.body?.homeType, 80);
  const budget = str(req.body?.budget, 80);
  const message = str(req.body?.message, 2000);

  if (name.length < 2) {
    res.status(422).json({ error: 'Please tell us your name.' });
    return;
  }
  if (!EMAIL_RE.test(email)) {
    res.status(422).json({ error: 'Please enter a valid email address.' });
    return;
  }
  if (message.length < 10) {
    res.status(422).json({ error: 'Please add a short description of your home or project (at least 10 characters).' });
    return;
  }

  const source = str(req.body?.source, 160) || 'homeautomate.preyone.com/contact';
  const { rows } = await pool.query<{ id: string; created_at: Date }>(
    `INSERT INTO home_leads (name, email, phone, location, home_type, budget, message, source)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     RETURNING id, created_at`,
    [name, email, phone || null, location || null, homeType || null, budget || null, message, source]
  );

  // The lead is already safe in the database; a mail failure must not lose it
  // or scare the visitor away from submitting.
  void sendHomeLeadEmail({
    id: rows[0].id,
    name,
    email,
    phone,
    location,
    homeType,
    budget,
    message,
    createdAt: rows[0].created_at,
  })
    .then((sent) => {
      if (sent) console.log(`[home-leads] notification sent for ${rows[0].id}`);
      else console.error(`[home-leads] notification not sent for ${rows[0].id}`);
    })
    .catch((err) => {
      console.error('[home-leads] notification email failed:', err instanceof Error ? err.message : err);
    });

  res.status(201).json({ received: true, id: rows[0].id });
});
