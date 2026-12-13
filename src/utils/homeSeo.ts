/**
 * Search-engine surface for Preyone Home (homeautomate.preyone.com).
 *
 * The SPA is client-rendered, so the raw HTML used to carry only the landing
 * meta for every route. Google renders JS, but social bots, link previews and
 * conservative crawlers do not. This module injects route-specific title,
 * description, canonical, robots and JSON-LD into the built index.html before
 * it leaves the server, and serves a host-aware sitemap/robots file.
 *
 * Pure string functions: unit-tested in tests/homeSeo.test.ts without a server.
 */

export const HOME_ORIGIN = 'https://homeautomate.preyone.com';

export interface HomeSeoRoute {
  title: string;
  description: string;
  /** Short H1-ish label used in breadcrumbs / WebPage schema. */
  label: string;
  priority: string;
  changefreq: 'daily' | 'weekly' | 'monthly';
  index: boolean;
  /** Optional extra structured data for the route. */
  schema?: Record<string, unknown> | Array<Record<string, unknown>>;
}

const ORGANIZATION = {
  '@type': 'Organization',
  '@id': `${HOME_ORIGIN}/#organization`,
  name: 'Preyone Home',
  legalName: 'Preyone Technologies',
  url: HOME_ORIGIN,
  logo: `${HOME_ORIGIN}/images/preyonenoneglow-logo-800.png`,
  email: 'support@preyone.com',
  telephone: '+263771327202',
  address: {
    '@type': 'PostalAddress',
    addressLocality: 'Harare',
    addressCountry: 'ZW',
  },
  areaServed: [
    { '@type': 'Country', name: 'Zimbabwe' },
    { '@type': 'Place', name: 'Harare' },
    { '@type': 'Place', name: 'Bulawayo' },
    { '@type': 'Place', name: 'Victoria Falls' },
    { '@type': 'Continent', name: 'Africa' },
  ],
  sameAs: ['https://preyone.com', 'https://wa.me/263771327202'],
};

const HOME_SERVICE = {
  '@type': 'Service',
  '@id': `${HOME_ORIGIN}/#service`,
  name: 'Home automation installation and smart home integration',
  serviceType: 'Home automation',
  provider: { '@id': `${HOME_ORIGIN}/#organization` },
  areaServed: ['Zimbabwe', 'Harare', 'Bulawayo', 'Africa'],
  description:
    'Smart home installation in Zimbabwe: lighting and scenes, climate, security and access, energy monitoring, Starlink gateways and whole-home automation.',
};

export const HOME_SEO_ROUTES: Record<string, HomeSeoRoute> = {
  '/': {
    title: 'Home Automation Zimbabwe | Smart Home Installation | Preyone Home',
    description:
      'Preyone Home designs, installs and supports smart home automation in Zimbabwe and across Africa: lighting scenes, climate, security, energy monitoring and Starlink, controlled from one live dashboard.',
    label: 'Home automation in Zimbabwe',
    priority: '1.0',
    changefreq: 'weekly',
    index: true,
    schema: [ORGANIZATION, HOME_SERVICE],
  },
  '/products': {
    title: 'Smart Home Products & Packages in Zimbabwe | Preyone Home',
    description:
      'Smart home packages from $1,500 installed: smart switches, automated curtains, keyless locks, video intercom, CCTV, energy meters and Starlink integration. See what is included and request a quote.',
    label: 'Products and packages',
    priority: '0.9',
    changefreq: 'weekly',
    index: true,
  },
  '/platform': {
    title: 'Smart Home Platform & Dashboard | Preyone Home Zimbabwe',
    description:
      'One command centre for lighting, climate, security, energy and Starlink. Live telemetry every five seconds, tenant-isolated data and 2FA-protected access for Zimbabwean homes.',
    label: 'Platform',
    priority: '0.8',
    changefreq: 'monthly',
    index: true,
  },
  '/scenes': {
    title: 'Smart Home Scenes & Automation | Preyone Home',
    description:
      'One-tap scenes and telemetry-driven rules for lighting, climate, access and energy. Movie night, Away, Good morning and load-shedding routines for Zimbabwean homes.',
    label: 'Scenes and automation',
    priority: '0.8',
    changefreq: 'monthly',
    index: true,
  },
  '/security': {
    title: 'Smart Home Security, Locks & CCTV in Zimbabwe | Preyone Home',
    description:
      'Keyless smart locks, automated gates, video intercom and CCTV with a complete access audit trail, armed and disarmed from one Preyone Home dashboard.',
    label: 'Security and access',
    priority: '0.8',
    changefreq: 'monthly',
    index: true,
  },
  '/solutions/lighting': {
    title: 'Smart Lighting & Automated Curtains in Zimbabwe | Preyone Home',
    description:
      'Smart switches, dimmers, zones, automated curtains and daylight scenes installed and programmed for homes in Harare, Bulawayo and across Zimbabwe.',
    label: 'Smart lighting',
    priority: '0.7',
    changefreq: 'monthly',
    index: true,
  },
  '/solutions/climate': {
    title: 'Smart Climate & Energy Monitoring in Zimbabwe | Preyone Home',
    description:
      'Room-by-room climate control, geyser scheduling, humidity rules and live kWh monitoring that lowers the bill and keeps the house comfortable.',
    label: 'Climate and energy',
    priority: '0.7',
    changefreq: 'monthly',
    index: true,
  },
  '/solutions/audio': {
    title: 'Multi-Room Audio & Home Entertainment | Preyone Home',
    description:
      'Zoned ceiling speakers, media-wall control and one-tap entertainment scenes integrated with lighting and climate in a single Preyone Home dashboard.',
    label: 'Audio and entertainment',
    priority: '0.7',
    changefreq: 'monthly',
    index: true,
  },
  '/how-it-works': {
    title: 'How Smart Home Installation Works in Zimbabwe | Preyone Home',
    description:
      'From site visit to connected home: survey, design, installation, programming and aftercare. See the Preyone Home process and what to expect.',
    label: 'How it works',
    priority: '0.7',
    changefreq: 'monthly',
    index: true,
  },
  '/contact': {
    title: 'Contact Preyone Home | Smart Home Installers in Harare, Zimbabwe',
    description:
      'Request a home automation quote in Zimbabwe. Talk to the Preyone Home team in Harare by phone, WhatsApp or the enquiry form and get a site assessment.',
    label: 'Contact',
    priority: '0.9',
    changefreq: 'monthly',
    index: true,
  },
  '/signup': {
    title: 'Create your Preyone Home account',
    description: 'Create a Preyone Home account to manage lighting, climate, security, energy and Starlink from one dashboard.',
    label: 'Sign up',
    priority: '0.4',
    changefreq: 'monthly',
    index: false,
  },
  '/login': {
    title: 'Log in to Preyone Home',
    description: 'Sign in to your Preyone Home command centre.',
    label: 'Log in',
    priority: '0.3',
    changefreq: 'monthly',
    index: false,
  },
  '/app': {
    title: 'Preyone Home dashboard',
    description: 'Live device, energy and Starlink telemetry for your home.',
    label: 'Dashboard',
    priority: '0.2',
    changefreq: 'monthly',
    index: false,
  },
  '/verify-email': {
    title: 'Verify your Preyone Home email',
    description: 'Confirm your email address to activate your Preyone Home account.',
    label: 'Verify email',
    priority: '0.1',
    changefreq: 'monthly',
    index: false,
  },
  '/reset-password': {
    title: 'Reset your Preyone Home password',
    description: 'Choose a new password for your Preyone Home account.',
    label: 'Reset password',
    priority: '0.1',
    changefreq: 'monthly',
    index: false,
  },
};

const INDEXABLE_ROUTES = Object.entries(HOME_SEO_ROUTES)
  .filter(([, route]) => route.index)
  .map(([path, route]) => ({ path, ...route }));

export function normalizeHomePath(pathname: string): string {
  const path = (pathname || '/').split('?')[0].split('#')[0].replace(/\/+$/, '');
  return path === '' ? '/' : path;
}

export function homeSitemapXml(lastmod = new Date().toISOString().slice(0, 10)): string {
  const urls = INDEXABLE_ROUTES.map((route) => {
    const loc = route.path === '/' ? `${HOME_ORIGIN}/` : `${HOME_ORIGIN}${route.path}`;
    return `  <url>\n    <loc>${loc}</loc>\n    <lastmod>${lastmod}</lastmod>\n    <changefreq>${route.changefreq}</changefreq>\n    <priority>${route.priority}</priority>\n  </url>`;
  }).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

export function homeRobotsTxt(): string {
  return [
    'User-agent: *',
    'Allow: /',
    'Disallow: /app',
    'Disallow: /login',
    'Disallow: /signup',
    'Disallow: /verify-email',
    'Disallow: /reset-password',
    'Disallow: /api/',
    '',
    `Sitemap: ${HOME_ORIGIN}/sitemap.xml`,
    '',
  ].join('\n');
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function replaceMeta(html: string, attr: 'name' | 'property', key: string, content: string): string {
  const escaped = escapeHtml(content);
  const pattern = new RegExp(`<meta\\s+${attr}="${escapeRegExp(key)}"\\s+content="[^"]*"\\s*/?>`, 'i');
  if (pattern.test(html)) return html.replace(pattern, `<meta ${attr}="${key}" content="${escaped}" />`);
  return html.replace('</head>', `    <meta ${attr}="${key}" content="${escaped}" />\n  </head>`);
}

function replaceCanonical(html: string, url: string): string {
  const pattern = /<link\s+rel="canonical"\s+href="[^"]*"\s*\/?>/i;
  if (pattern.test(html)) return html.replace(pattern, `<link rel="canonical" href="${escapeHtml(url)}" />`);
  return html.replace('</head>', `    <link rel="canonical" href="${escapeHtml(url)}" />\n  </head>`);
}

/**
 * Inject the route's search/social metadata into the built shell. Unknown
 * routes keep the landing tags and are marked noindex (the SPA renders a
 * not-found surface, which should never be indexed).
 */
export function injectHomeSeo(
  html: string,
  pathname: string,
  options: { verification?: string; lastmod?: string } = {}
): string {
  const path = normalizeHomePath(pathname);
  const route = HOME_SEO_ROUTES[path];
  const canonical = path === '/' ? `${HOME_ORIGIN}/` : `${HOME_ORIGIN}${path}`;
  let output = html;

  output = output.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtml(route?.title ?? 'Preyone Home')}</title>`);
  if (route) {
    output = replaceMeta(output, 'name', 'description', route.description);
    output = replaceMeta(output, 'property', 'og:title', route.title);
    output = replaceMeta(output, 'property', 'og:description', route.description);
    output = replaceMeta(output, 'property', 'og:url', canonical);
    output = replaceMeta(output, 'name', 'twitter:title', route.title);
    output = replaceMeta(output, 'name', 'twitter:description', route.description);
  }
  output = replaceMeta(output, 'name', 'robots', route?.index ? 'index,follow,max-image-preview:large' : 'noindex,follow');
  output = replaceCanonical(output, canonical);

  if (!/hreflang="en-ZW"/i.test(output)) {
    output = output.replace(
      '</head>',
      `    <link rel="alternate" hreflang="en-ZW" href="${HOME_ORIGIN}/" />\n    <link rel="alternate" hreflang="x-default" href="${HOME_ORIGIN}/" />\n  </head>`
    );
  }

  if (options.verification && !/google-site-verification/i.test(output)) {
    output = output.replace(
      '</head>',
      `    <meta name="google-site-verification" content="${escapeHtml(options.verification)}" />\n  </head>`
    );
  }

  if (route) {
    const schema: Array<Record<string, unknown>> = [
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: `${HOME_ORIGIN}/` },
          ...(path === '/' ? [] : [{ '@type': 'ListItem', position: 2, name: route.label, item: canonical }]),
        ],
      },
    ];
    if (route.schema) schema.push(...(Array.isArray(route.schema) ? route.schema : [route.schema]));
    const json = JSON.stringify({ '@context': 'https://schema.org', '@graph': schema }).replace(/</g, '\\u003c');
    output = output.replace('</head>', `    <script type="application/ld+json" data-home-seo>${json}</script>\n  </head>`);
  }

  return output;
}
