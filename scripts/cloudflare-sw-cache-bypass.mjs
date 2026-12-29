#!/usr/bin/env node
/**
 * Cloudflare Cache Rule: bypass cache for the /data PWA plumbing files.
 *
 * Why: the origin already serves /sw.js and /manifest.json with
 * `Cache-Control: no-cache`, but Cloudflare's edge overrides .js responses
 * to `max-age=14400`, so service-worker updates can trail by hours. This
 * rule makes the edge pass those URLs straight to the origin (and, with
 * --purge, drops any already-cached copy).
 *
 * Usage:
 *   CF_API_TOKEN=... CF_ZONE_ID=<zone id> node scripts/cloudflare-sw-cache-bypass.mjs
 *   CF_API_TOKEN=... node scripts/cloudflare-sw-cache-bypass.mjs --dry-run
 *
 * Token needs: Zone > Cache Rules > Edit (and Zone > Zone > Read when
 * CF_ZONE_ID is not supplied and the zone is resolved by name).
 * Zone for wifi.preyone.com is the preyone.com zone unless told otherwise
 * via CF_ZONE_NAME.
 *
 * Manual equivalent (Cloudflare dashboard, preyone.com zone):
 *   Caching > Cache Rules > Create rule
 *   Name:        Bypass cache for PWA service worker
 *   Expression:  (http.host eq "wifi.preyone.com" and (http.request.uri.path eq "/sw.js" or http.request.uri.path eq "/manifest.json" or http.request.uri.path eq "/data"))
 *   Action:      Bypass cache (Cache eligibility: Bypass cache)
 *   Then: Caching > Configuration > Purge Cache > Custom purge > /sw.js URL.
 */
const API = 'https://api.cloudflare.com/client/v4';
const DRY_RUN = process.argv.includes('--dry-run');
const NO_PURGE = process.argv.includes('--no-purge');
const RULE_DESCRIPTION = 'Bypass cache for Preyone /data PWA (sw.js, manifest, /data)';
const EXPRESSION =
  '(http.host eq "wifi.preyone.com" and (http.request.uri.path eq "/sw.js" or http.request.uri.path eq "/manifest.json" or http.request.uri.path eq "/data"))';

const rule = {
  description: RULE_DESCRIPTION,
  expression: EXPRESSION,
  action: 'set_cache_settings',
  action_parameters: { cache: false },
  enabled: true,
};

async function cf(token, method, path, body) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.success === false) {
    const msg = (json.errors || []).map((e) => `${e.code}: ${e.message}`).join('; ') || `HTTP ${res.status}`;
    throw new Error(`${method} ${path} failed — ${msg}`);
  }
  return json.result;
}

async function main() {
  const token = process.env.CF_API_TOKEN || process.env.CLOUDFLARE_API_TOKEN || '';
  let zoneId = process.env.CF_ZONE_ID || process.env.CLOUDFLARE_ZONE_ID || '';
  const zoneName = process.env.CF_ZONE_NAME || 'preyone.com';

  if (!token && !DRY_RUN) {
    console.error('Missing CF_API_TOKEN. Create a token with Zone.Cache Rules:Edit (+ Zone.Zone:Read) and re-run.');
    process.exit(1);
  }

  const plan = {
    zoneId: zoneId || `(resolve name=${zoneName})`,
    phase: 'http_request_cache_settings',
    rule,
    purgeAfter: !DRY_RUN && !NO_PURGE,
  };
  console.log(JSON.stringify(plan, null, 2));
  if (DRY_RUN) {
    console.log('\nDry run only — no changes made.');
    return;
  }

  if (!zoneId) {
    const zones = await cf(token, 'GET', `/zones?name=${encodeURIComponent(zoneName)}`);
    if (!zones?.length) throw new Error(`Zone ${zoneName} not found for this token`);
    zoneId = zones[0].id;
    console.log(`Resolved zone ${zoneName} -> ${zoneId}`);
  }

  const entry = `/zones/${zoneId}/rulesets/phases/http_request_cache_settings/entrypoint`;
  let existing = [];
  try {
    const current = await cf(token, 'GET', entry);
    existing = Array.isArray(current?.rules) ? current.rules : [];
  } catch (err) {
    // 404 = no cache ruleset yet; the POST below creates it.
    if (!/404/.test(String(err.message))) throw err;
  }

  const kept = existing.filter((r) => r.description !== RULE_DESCRIPTION);
  const rules = [rule, ...kept];
  if (existing.length === 0) {
    await cf(token, 'POST', `/zones/${zoneId}/rulesets`, {
      name: 'Cache rules',
      description: 'Zone cache rules (managed partly by scripts/cloudflare-sw-cache-bypass.mjs)',
      kind: 'zone',
      phase: 'http_request_cache_settings',
      rules,
    });
    console.log('Created cache ruleset with the PWA bypass rule at the top.');
  } else {
    await cf(token, 'PUT', entry, { rules });
    console.log(`Updated cache ruleset (${rules.length} rule(s)); PWA bypass is first.`);
  }

  if (!NO_PURGE) {
    await cf(token, 'POST', `/zones/${zoneId}/purge_cache`, {
      files: [
        'https://wifi.preyone.com/sw.js',
        'https://wifi.preyone.com/manifest.json',
      ],
    });
    console.log('Purged cached /sw.js and /manifest.json from the edge.');
  }
  console.log('Done. Verify: curl -sI https://wifi.preyone.com/sw.js | grep -i cache-control');
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
