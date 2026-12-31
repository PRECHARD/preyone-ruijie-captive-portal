import { Router, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { requireAdminAuth, requireRole } from '../middleware/adminAuth';
import {
  deactivateKnowledge,
  deleteKnowledge,
  getKnowledge,
  insertKnowledge,
  knowledgeReady,
  listKnowledge,
  liveCatalogRecords,
  loadRecordsForSite,
  updateKnowledge,
} from '../db/knowledge';
import {
  composeAnswer,
  normalizeSite,
  rankRecords,
  sanitizeHistory,
  SUPPORT_PHONE,
  type SiteId,
} from '../services/aiRetrieval';
import { buildSiteSystemPrompt, profileForSite } from '../services/aiProfiles';
import { detectInvoiceAction, summarizeDraft } from '../services/aiActions';
import { embedText, generateGrounded, llmConfigured } from '../services/aiLlm';

export const aiSupportRouter = Router();

const chatLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: `Too many questions. Please wait a few minutes, or contact support on WhatsApp or phone ${SUPPORT_PHONE}.`,
  },
});

const editors = requireRole('CEO', 'Manager');

function asStringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === 'string');
  if (typeof value === 'string') return value.split(',').map((item) => item.trim()).filter(Boolean);
  return [];
}

function parseSites(value: unknown): SiteId[] | null {
  const raw = asStringArray(value);
  if (!raw.length) return ['all'];
  const sites: SiteId[] = [];
  for (const item of raw) {
    const site = normalizeSite(item);
    if (!site) return null;
    if (!sites.includes(site)) sites.push(site);
  }
  return sites;
}

function parseKeywords(value: unknown): string[] {
  return asStringArray(value)
    .map((keyword) => keyword.trim().toLowerCase().slice(0, 40))
    .filter(Boolean)
    .slice(0, 40);
}

function parseEmbedding(value: unknown): number[] | null {
  if (!Array.isArray(value) || value.length < 8 || value.length > 4096) return null;
  if (!value.every((item) => typeof item === 'number' && Number.isFinite(item))) return null;
  return value;
}

interface RecordInput {
  title: string;
  category: string;
  targetSites: SiteId[];
  content: string;
  keywords: string[];
  embedding: number[] | null;
  isActive: boolean;
}

function parseRecord(body: unknown, partial = false): { value?: RecordInput; error?: string } {
  const source = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const title = typeof source.title === 'string'
    ? source.title.trim()
    : (typeof source.question === 'string' ? source.question.trim() : '');
  const content = typeof source.content === 'string'
    ? source.content.trim()
    : (typeof source.answer === 'string' ? source.answer.trim() : '');
  if (!partial || title) {
    if (title.length < 3 || title.length > 180) return { error: 'Title must be 3–180 characters.' };
  }
  if (!partial || content) {
    if (!content || content.length > 20_000) return { error: 'Content is required and must be under 20,000 characters.' };
  }
  const sites = parseSites(source.target_sites ?? source.sites ?? source.site);
  if (!sites) return { error: 'target_sites contains an unknown site.' };
  const category = typeof source.category === 'string' && source.category.trim()
    ? source.category.trim().slice(0, 60)
    : 'Support';
  return {
    value: {
      title,
      category,
      targetSites: sites,
      content,
      keywords: parseKeywords(source.keywords ?? source.tags),
      embedding: parseEmbedding(source.embedding),
      isActive: source.is_active === undefined ? true : Boolean(source.is_active),
    },
  };
}

aiSupportRouter.get('/profile', (req: Request, res: Response) => {
  const siteId = normalizeSite(req.query.site_id);
  if (!siteId) { res.status(400).json({ error: 'Unknown site_id.' }); return; }
  const p = profileForSite(siteId);
  res.json({ site: siteId, name: p.name, role: p.role, greeting: p.greeting, starters: p.starters, capabilities: p.capabilities, canCreateInvoice: p.canCreateInvoice });
});

aiSupportRouter.post('/chat', chatLimiter, async (req: Request, res: Response) => {
  const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
  if (message.length < 2 || message.length > 1000) {
    res.status(400).json({ error: 'Message must be 2-1000 characters.' });
    return;
  }
  const siteId = normalizeSite(req.body?.site_id);
  if (!siteId || siteId === 'all') {
    res.status(400).json({ error: 'site_id must be a Preyone site such as wifi, starlink, pos, invoice, app, transit, homeautomate, or preyone.' });
    return;
  }

  const profile = profileForSite(siteId);

  const smallTalk = message.trim().toLowerCase();
  if (/^(hi|hello|hey|good (morning|afternoon|evening)|how are you|yo|hie)[!. ]*$/i.test(smallTalk)) {
    res.json({
      reply: profile.greeting + " What can I help you with?",
      sources: [],
      profile: { name: profile.name, role: profile.role },
    });
    return;
  }
  if (/^(thanks|thank you|ok thanks|okay thanks|great thanks|cool thanks|cheers)[!. ]*$/i.test(smallTalk)) {
    res.json({
      reply: "You're welcome. If you need anything else, I'm here to help.",
      sources: [],
      profile: { name: profile.name, role: profile.role },
    });
    return;
  }

  const action = detectInvoiceAction(siteId, message);
  if (action) {
    const hasMissing = action.missing.length > 0;
    const reply = hasMissing
      ? `I can draft that ${action.draft.docType} for you. I still need: ${action.missing.join(', ')}.

Please reply in this format:
Create ${action.draft.docType} for <customer name>
- <item> - <price> x <qty>
- <item> - <price> x <qty>
Currency: USD
Due: YYYY-MM-DD (optional)

Draft so far:
${summarizeDraft(action.draft)}`
      : `I've prepared a ${action.draft.docType} draft. Review it below - if it looks right, press **Create ${action.draft.docType}** to create it in your workspace.

${summarizeDraft(action.draft)}`;
    res.json({ reply, sources: [], action, profile: { name: profile.name, role: profile.role } });
    return;
  }

  await knowledgeReady();
  const [stored, catalog] = await Promise.all([
    loadRecordsForSite(siteId),
    liveCatalogRecords(siteId),
  ]);
  const pool = [...stored, ...catalog];
  const needsEmbedding = pool.some((record) => record.embedding && record.embedding.length > 8);
  const queryEmbedding = needsEmbedding ? await embedText(message) : null;
  const ranked = rankRecords(message, pool, queryEmbedding, 5);
  const answer = await composeAnswer({
    message,
    records: ranked,
    history: sanitizeHistory(req.body?.history),
    generate: llmConfigured() ? generateGrounded : undefined,
    siteId,
    systemPrompt: buildSiteSystemPrompt(siteId),
  });
  res.json({ ...answer, profile: { name: profile.name, role: profile.role } });
});

aiSupportRouter.get('/records', requireAdminAuth, async (req: Request, res: Response) => {
  await knowledgeReady();
  const site = typeof req.query.site_id === 'string' ? req.query.site_id : null;
  if (site && !normalizeSite(site)) {
    res.status(400).json({ error: 'Unknown site_id.' });
    return;
  }
  const records = await listKnowledge({
    siteId: site,
    search: typeof req.query.q === 'string' ? req.query.q : null,
    includeInactive: req.query.include_inactive === '1' || req.query.include_inactive === 'true',
  });
  res.json({ records });
});

aiSupportRouter.get('/records/:id', requireAdminAuth, async (req: Request, res: Response) => {
  await knowledgeReady();
  const record = await getKnowledge(req.params.id);
  if (!record) {
    res.status(404).json({ error: 'Record not found.' });
    return;
  }
  res.json({ record });
});

aiSupportRouter.post('/records', requireAdminAuth, editors, async (req: Request, res: Response) => {
  const parsed = parseRecord(req.body);
  if (!parsed.value) {
    res.status(400).json({ error: parsed.error });
    return;
  }
  await knowledgeReady();
  const embedding = parsed.value.embedding || await embedText(`${parsed.value.title}\n${parsed.value.content}`);
  const record = await insertKnowledge({ ...parsed.value, embedding });
  res.status(201).json({ record });
});

aiSupportRouter.put('/records/:id', requireAdminAuth, editors, async (req: Request, res: Response) => {
  await knowledgeReady();
  const existing = await getKnowledge(req.params.id);
  if (!existing) {
    res.status(404).json({ error: 'Record not found.' });
    return;
  }
  const parsed = parseRecord({
    title: req.body?.title ?? existing.title,
    category: req.body?.category ?? existing.category,
    target_sites: req.body?.target_sites ?? existing.target_sites,
    content: req.body?.content ?? existing.content,
    keywords: req.body?.keywords ?? existing.keywords,
    embedding: req.body?.embedding,
    is_active: req.body?.is_active ?? existing.is_active,
  });
  if (!parsed.value) {
    res.status(400).json({ error: parsed.error });
    return;
  }
  const textChanged = parsed.value.title !== existing.title || parsed.value.content !== existing.content;
  const embedding = parsed.value.embedding
    || (textChanged ? await embedText(`${parsed.value.title}\n${parsed.value.content}`) : null);
  const record = await updateKnowledge(req.params.id, {
    ...parsed.value,
    embedding,
    keepEmbedding: !parsed.value.embedding && !textChanged,
  });
  res.json({ record });
});

aiSupportRouter.delete('/records/:id', requireAdminAuth, editors, async (req: Request, res: Response) => {
  await knowledgeReady();
  const permanent = req.query.permanent === '1' || req.query.permanent === 'true';
  if (permanent) {
    if (req.adminUser?.role !== 'CEO') {
      res.status(403).json({ error: 'Only a CEO can permanently delete a record. Deactivate it instead.' });
      return;
    }
    const deleted = await deleteKnowledge(req.params.id);
    if (!deleted) {
      res.status(404).json({ error: 'Record not found.' });
      return;
    }
    res.json({ deleted: true, id: req.params.id });
    return;
  }
  const deactivated = await deactivateKnowledge(req.params.id);
  if (!deactivated) {
    res.status(404).json({ error: 'Record not found.' });
    return;
  }
  res.json({ deactivated: true, id: req.params.id });
});

aiSupportRouter.post('/records/bulk-import', requireAdminAuth, editors, async (req: Request, res: Response) => {
  const incoming = Array.isArray(req.body) ? req.body : req.body?.records;
  if (!Array.isArray(incoming) || !incoming.length) {
    res.status(400).json({ error: 'Send a JSON array of records, or { records: [...] }.' });
    return;
  }
  if (incoming.length > 200) {
    res.status(400).json({ error: 'Import at most 200 records at a time.' });
    return;
  }
  await knowledgeReady();
  let inserted = 0;
  const errors: Array<{ index: number; error: string }> = [];
  for (let index = 0; index < incoming.length; index++) {
    const parsed = parseRecord(incoming[index]);
    if (!parsed.value) {
      errors.push({ index, error: parsed.error || 'Invalid record.' });
      continue;
    }
    try {
      const embedding = parsed.value.embedding || await embedText(`${parsed.value.title}\n${parsed.value.content}`);
      await insertKnowledge({ ...parsed.value, embedding });
      inserted += 1;
    } catch (err) {
      errors.push({ index, error: (err as Error).message });
    }
  }
  res.json({ inserted, skipped: errors.length, errors });
});
