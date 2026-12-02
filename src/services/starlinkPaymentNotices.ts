/**
 * Starlink payment receipt dispatch.
 *
 * The notification row is inserted inside the same transaction that settles
 * the invoice. This module only runs AFTER that transaction commits, and it
 * claims the PENDING email with an atomic UPDATE before sending. A webhook, a
 * reconciliation sweep and a manual verify can therefore race freely without
 * ever sending the same receipt twice.
 */
import {
  claimStarlinkNotificationEmail,
  getStarlinkReceiptNotification,
  markStarlinkNotificationEmailFailed,
  markStarlinkNotificationEmailSent,
} from '../db/starlink';
import { buildPaymentReceiptEmail } from './starlinkEmailTemplates';
import { buildStarlinkInvoicePdf } from './starlinkInvoicePdf';
import { sendStarlinkEmail } from './notificationService';

const ACTION_LABELS: Record<string, string> = {
  wallet_topup: 'Wallet top-up',
  data_topup: 'Data top-up',
  kit_purchase: 'Starlink kit purchase',
  plan_change: 'Plan change',
  plan_renewal: 'Plan renewal',
  auto_topup: 'Automatic data top-up',
  service: 'Service payment',
};

function numberOrNull(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** Never throws; callers fire this with `void` so the request never blocks on SMTP. */
export async function dispatchStarlinkPaymentReceipt(eventKey: string): Promise<void> {
  try {
    const queued = await getStarlinkReceiptNotification(eventKey);
    if (!queued || queued.category !== 'PAYMENT') return;

    const claimed = await claimStarlinkNotificationEmail(eventKey);
    if (!claimed) return; // another worker already owns this receipt

    const meta = (claimed.meta ?? {}) as Record<string, unknown>;
    const kind = String(meta.kind ?? '');
    const kitSerial = meta.kitSerial ? String(meta.kitSerial) : null;
    const kitNickname = meta.kitNickname ? String(meta.kitNickname) : null;
    const invoiceNumber = String(meta.invoiceNumber ?? '');
    const amount = Number(meta.amount ?? 0);
    const currency = String(meta.currency ?? 'USD');
    const providerReference = String(meta.providerReference ?? '');
    const issuedAt = meta.issuedAt ? String(meta.issuedAt) : claimed.created_at;
    const paidAt = meta.paidAt ? String(meta.paidAt) : claimed.created_at;
    const kitLabel = [kitNickname, kitSerial].map((v) => String(v || '').trim()).filter(Boolean).join(' - ') || null;

    const template = buildPaymentReceiptEmail({
      fullName: claimed.customer_full_name,
      email: claimed.customer_email,
      invoiceNumber,
      providerReference,
      action: ACTION_LABELS[kind] ?? 'Starlink payment',
      amount,
      currency,
      kitSerial,
      kitNickname,
      walletBalance: numberOrNull(meta.walletBalance),
      dataBalance: numberOrNull(meta.dataBalance),
      invoiceUrl: claimed.link_url ?? undefined,
    });

    const pdf = buildStarlinkInvoicePdf({
      invoiceNumber,
      issuedAt,
      paidAt,
      status: 'PAID',
      customerName: claimed.customer_full_name,
      customerEmail: claimed.customer_email,
      customerPhone: claimed.customer_phone,
      description: String(meta.description ?? ACTION_LABELS[kind] ?? 'Starlink payment'),
      kind,
      amount,
      currency,
      paymentMethod: String(meta.paymentMethod ?? 'Preyone Payment'),
      reference: providerReference,
      kitLabel,
    });

    const sent = await sendStarlinkEmail(claimed.customer_email, template, [
      { filename: `${invoiceNumber || 'starlink-invoice'}.pdf`, content: pdf },
    ]);
    if (sent) {
      await markStarlinkNotificationEmailSent(eventKey);
    } else {
      await markStarlinkNotificationEmailFailed(eventKey, 'SMTP relay did not accept the receipt');
    }
  } catch (err) {
    try {
      await markStarlinkNotificationEmailFailed(eventKey, err instanceof Error ? err.message : 'Unknown dispatch error');
    } catch {
      /* audit helper must never mask the original error */
    }
    console.error('[starlink] payment receipt dispatch failed:', err);
  }
}
