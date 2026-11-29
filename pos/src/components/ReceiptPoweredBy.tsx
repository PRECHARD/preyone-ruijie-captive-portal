import type { CSSProperties } from 'react';
import { RECEIPT_POWERED_BY, receiptFooterWebsite } from '../utils/receiptPoweredBy';

/*
 * Exact POS rendering of the Preyone transit ticket footer. Inline styles keep
 * modal preview, browser print and the html-to-image PDF capture identical --
 * no separate print-only stylesheet can restyle or hide this block.
 */
const wrap: CSSProperties = {
  textAlign: 'center',
  margin: '4px 0 3px',
  lineHeight: 1.2,
  fontFamily: 'inherit',
};

// Thermal paper turns thin grey type into broken dots, so the label and
// website print bold and near-black while the locked wording stays identical.
const label: CSSProperties = {
  color: RECEIPT_POWERED_BY.navy,
  fontSize: '9px',
  fontWeight: 700,
  letterSpacing: RECEIPT_POWERED_BY.labelTracking,
};

const brand: CSSProperties = {
  color: RECEIPT_POWERED_BY.navy,
  fontSize: '12.5px',
  fontWeight: 800,
  letterSpacing: RECEIPT_POWERED_BY.brandTracking,
};

const websiteStyle: CSSProperties = {
  color: RECEIPT_POWERED_BY.navy,
  fontSize: '10px',
  fontWeight: 700,
};

export default function ReceiptPoweredBy({ website }: { website?: string }) {
  return (
    <div className="r-powered-by" data-receipt-footer="preyone" style={wrap}>
      <div style={label}>{RECEIPT_POWERED_BY.label}</div>
      <div style={brand}>{RECEIPT_POWERED_BY.brand}</div>
      <div style={websiteStyle}>{receiptFooterWebsite(website)}</div>
    </div>
  );
}
