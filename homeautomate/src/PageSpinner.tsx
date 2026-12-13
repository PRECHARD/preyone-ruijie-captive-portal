/**
 * The ONE Preyone Home loading spinner: a full-page conic ring with the
 * boot mark, matching the index.html boot loader exactly. Used for every
 * whole-surface load (initial mount is the boot loader itself; lazy route
 * chunks and marketing fetches use this component) so the site never shows
 * two different loading treatments.
 */
export function PageSpinner({ label = 'Loading Preyone Home…' }: { label?: string }) {
  return (
    <div className="ha-boot" role="status" aria-live="polite" aria-label={label}>
      <div className="ha-boot-ring">
        <div className="ha-boot-ring-inner">
          <img src="/boot-mark.png" alt="Preyone" width="72" height="72" decoding="async" />
        </div>
      </div>
      <div className="ha-boot-text">{label}</div>
    </div>
  );
}
