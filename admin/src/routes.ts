/**
 * Hash-based deep linking for the Admin Console.
 *
 * The console deliberately mounts no router (react-router-dom is unused): the
 * active page is a single piece of component state. That made every page
 * unreachable by URL, so the Preyone Transit workspace and the tenant-management
 * page could not be bookmarked, shared, or linked from the app.preyone.com
 * gateway -- a broken or missing link just silently re-rendered Overview.
 *
 * A URL fragment fixes that without introducing a router or a history entry per
 * click: `#/<workspace>/<section>`, e.g. `#/transit/tenants`.
 */
import { workspaceForSection, type Workspace } from './workspace';

export type ParsedRoute = {
  workspace: Workspace | null;
  section: string | null;
  /** Optional query parameters carried inside the fragment (e.g. `?voucher=...`). */
  query?: Record<string, string>;
};

export type RouteQuery = Record<string, string | number | null | undefined>;

const WORKSPACES: readonly Workspace[] = ['ultranet', 'transit', 'pos'];

/**
 * Parse `location.hash` into a workspace + section pair plus optional query.
 *
 * Accepts `#/transit/tenants`, `#/transit` (workspace root), a bare
 * `#/tenants` section, and deep links such as
 * `#/ultranet/consumption?voucher=abc123`. Returns nulls for an empty or
 * unrecognised hash so the caller can fall back to persisted workspace state.
 */
export function parseHash(hash: string): ParsedRoute {
  const raw = hash.replace(/^#\/?/, '');
  if (!raw) return { workspace: null, section: null };
  const [pathPart, queryPart = ''] = raw.split('?');
  const parts = pathPart.split('/').filter(Boolean);
  const [first, second] = parts;
  let workspace: Workspace | null = null;
  let section: string | null = null;
  if (WORKSPACES.includes(first as Workspace)) {
    workspace = first as Workspace;
    section = second || 'overview';
  } else {
    // Not a workspace prefix: treat the whole fragment as a section name.
    section = first || null;
  }
  if (!section) return { workspace, section };
  const query: Record<string, string> = {};
  if (queryPart) {
    for (const [key, value] of new URLSearchParams(queryPart)) {
      if (key && value) query[key] = value;
    }
  }
  return Object.keys(query).length > 0 ? { workspace, section, query } : { workspace, section };
}

/** Read the current route out of the browser URL. */
export function currentRoute(): ParsedRoute {
  return typeof window === 'undefined' ? { workspace: null, section: null } : parseHash(window.location.hash);
}

/**
 * Customer-portal paths that must not boot the customer shell on the admin
 * console. `/starlink-privacy.html` is a real file and does not match.
 */
export function isStarlinkCustomerPath(pathname: string): boolean {
  return pathname === '/starlink' || pathname.startsWith('/starlink/');
}

/**
 * Build the fragment for a section, resolving which workspace it belongs to.
 *
 * `workspace` is only a tiebreaker for sections scoped to 'both' (Overview);
 * every other section carries its own workspace so the URL always matches the
 * sidebar the user is looking at.
 */
export function buildHash(workspace: Workspace, section: string, query?: RouteQuery): string {
  const scope = workspaceForSection(section);
  const ws = scope === 'both' ? workspace : scope;
  const params = new URLSearchParams();
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value === null || value === undefined || value === '') continue;
      params.set(key, String(value));
    }
  }
  const qs = params.toString();
  return `#/${ws}/${section}${qs ? `?${qs}` : ''}`;
}

/**
 * Write the fragment, using replaceState for the very first paint so landing
 * directly on a deep link does not add a history entry the back button would
 * have to unwind through an identical URL.
 */
export function writeHash(workspace: Workspace, section: string, replace = false, query?: RouteQuery): void {
  if (typeof window === 'undefined') return;
  const next = buildHash(workspace, section, query);
  if (window.location.hash === next) return;
  if (replace) {
    window.history.replaceState(null, '', next);
    return;
  }
  window.location.hash = next;
}
