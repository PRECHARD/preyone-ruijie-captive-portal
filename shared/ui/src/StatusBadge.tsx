/**
 * Document/payment status pill, shared across workspaces.
 * `invoice` renders the workspace `.badge` dialect (validated key, raw text);
 * `pos` renders the till history `.hr-status` dialect.
 */
export default function StatusBadge({
  status,
  variant = 'invoice',
}: {
  status: string;
  variant?: 'pos' | 'invoice';
}) {
  if (variant === 'pos') {
    return <span className={`hr-status ${status}`}>{status}</span>;
  }
  const key = ['paid', 'unpaid', 'partial', 'draft', 'sent', 'void'].includes(status)
    ? status
    : 'sent';
  return <span className={`badge ${key}`}>{status}</span>;
}
