import { Icon, type IconName } from './icons';
import './landing.css';
import { MarketingNav } from './MarketingNav';
import { SiteFooter } from './SiteFooter';
import { GADGETS, PACKAGES } from './catalogue';

/**
 * Public landing page for homeautomate.preyone.com.
 *
 * The marketing surface is deliberately self-contained: no authenticated API
 * calls run here, so the page renders for logged-out visitors and search
 * crawlers. "Log in" hands off to the SPA's /login route.
 */

const FEATURES: Array<{ icon: IconName; title: string; body: string; tag: string }> = [
  {
    icon: 'bolt',
    title: 'Lighting & scenes',
    body: 'Dim, schedule and group every circuit. One tap for Dinner, Movie or Away — across the whole house.',
    tag: 'Instant',
  },
  {
    icon: 'climate',
    title: 'Climate control',
    body: 'Room-by-room temperature, geyser scheduling and humidity rules that keep the house comfortable and the bill low.',
    tag: 'Adaptive',
  },
  {
    icon: 'shield',
    title: 'Security & access',
    body: 'Smart locks, gates and cameras with armed/disarmed scenes and a tamper-proof activity trail.',
    tag: 'Guarded',
  },
  {
    icon: 'energy',
    title: 'Energy intelligence',
    body: 'Live kWh, cost per room and load-shedding patterns. Know what is drawing power before the meter does.',
    tag: 'Metered',
  },
  {
    icon: 'satellite',
    title: 'Starlink gateway',
    body: 'Uptime, latency and throughput are sampled continuously, with automatic failover alerts when the link drops.',
    tag: 'Connected',
  },
  {
    icon: 'spark',
    title: 'Automation rules',
    body: 'If this, then that. Threshold rules run on every telemetry sample — no cloud round-trip, no code.',
    tag: 'Autonomous',
  },
];

const SCENES = [
  { name: 'Good morning', detail: 'Blinds open · Geyser on · Gate unlocked', tone: 'amber' },
  { name: 'Away', detail: 'All lights off · Cameras armed · Locks secured', tone: 'violet' },
  { name: 'Movie night', detail: 'Lounge dimmed 20% · AC 22°C · Notifications muted', tone: 'teal' },
  { name: 'Load-shedding', detail: 'Essentials only · Inverter alert · Starlink backup', tone: 'rose' },
];

const SERVICE_AREAS = [
  { city: 'Harare', detail: 'Site visits, installation and aftercare across the capital.' },
  { city: 'Bulawayo', detail: 'Whole-home projects and security upgrades in Matabeleland.' },
  { city: 'Victoria Falls', detail: 'Hospitality and residential automation for the resort town.' },
  { city: 'Zimbabwe-wide', detail: 'Remote design and commissioning for projects outside the main cities.' },
  { city: 'Across Africa', detail: 'Design, hardware specification and remote support for African projects.' },
];

const FAQS = [
  {
    q: 'How much does home automation cost in Zimbabwe?',
    a: 'Preyone Home packages start at $1,500 installed for a Smart Starter home, $3,000 for a Premium Smart Home, $5,000 for an Executive Smart Home, and $10,000 for a Diamond Smart Estate. The final price depends on the number of rooms, circuits, curtains, cameras and access points, and we confirm it after a site survey.',
  },
  {
    q: 'Do you install in Harare, Bulawayo and across Zimbabwe?',
    a: 'Yes. We run site visits and installations in Harare, Bulawayo, Victoria Falls and surrounding areas, and design projects for clients elsewhere in Zimbabwe and across Africa with remote commissioning and local installer support.',
  },
  {
    q: 'Does the smart home still work during load-shedding?',
    a: 'The Premium package uses a local hub, so lighting, scenes, locks and security keep working on your inverter or battery backup without an internet connection. Starlink failover keeps remote control and alerts online when the fixed line drops.',
  },
  {
    q: 'Can I control my home from my phone when I am away?',
    a: 'Yes. The Preyone Home dashboard runs in any browser and on your phone, with 2FA-protected sign-in. You can switch lights, open the gate, check cameras, run scenes and see live energy and Starlink telemetry from anywhere.',
  },
  {
    q: 'Do you integrate Starlink and solar?',
    a: 'We monitor Starlink uptime, latency and throughput alongside your devices, and we integrate energy meters and inverter data so you can see what the house is drawing and what the solar is producing.',
  },
  {
    q: 'How long does a smart home installation take?',
    a: 'After the site survey, most systems are sourced in one to two weeks and installed in one to three days. Larger whole-home projects are scheduled in phases so the house stays live while we work.',
  },
];

export function LandingPage({
  onLogin,
  onSubscribe,
  onNavigate,
  onSignup,
}: {
  onLogin: () => void;
  onSubscribe: () => void;
  onNavigate: (path: string) => void;
  onSignup: () => void;
}) {
  return (
    <div className="ha-landing ha-landing--nav">
      <div className="ha-aurora" aria-hidden>
        <span className="ha-grid" />
        <span className="ha-orb ha-orb-a" />
        <span className="ha-orb ha-orb-b" />
        <span className="ha-orb ha-orb-c" />
        <span className="ha-scan" />
      </div>

      <MarketingNav currentPath="/" onNavigate={onNavigate} onLogin={onLogin} />

      <main>
        <section className="ha-hero">
          <div className="ha-hero-copy">
            <span className="ha-eyebrow">
              <span className="ha-pulse" /> Preyone 360 · Home automation in Zimbabwe
            </span>
            <h1>
              Your home,
              <br />
              <span className="ha-gradient-text">thinking ahead.</span>
            </h1>
            <p className="ha-lede">
              Lighting, climate, security, energy and Starlink — orchestrated from one
              intelligent control plane. Built for Zimbabwean homes, engineered for the
              way you actually live.
            </p>
            <div className="ha-cta-row">
              <button className="ha-btn ha-btn-primary ha-btn-lg" type="button" onClick={onLogin}>
                <Icon name="key" />
                Log in to your home
              </button>
              <a className="ha-btn ha-btn-ghost ha-btn-lg" href="#platform">
                Explore the platform
                <Icon name="arrow" />
              </a>
            </div>
            <ul className="ha-proof">
              <li><Icon name="check" /> 99.98% gateway uptime</li>
              <li><Icon name="check" /> Live telemetry every 5s</li>
              <li><Icon name="check" /> 2FA-protected access</li>
            </ul>
          </div>

          <div className="ha-hero-visual" aria-label="Live home control preview">
            <div className="ha-panel">
              <div className="ha-panel-top">
                <div>
                  <span className="ha-panel-kicker">Command centre</span>
                  <div className="ha-panel-title">Riverside Residence</div>
                </div>
                <span className="ha-live"><span /> Live</span>
              </div>

              <div className="ha-tiles">
                <div className="ha-tile">
                  <span className="ha-tile-icon"><Icon name="climate" /></span>
                  <span className="ha-tile-label">Climate</span>
                  <strong>22.5°<small>C</small></strong>
                  <span className="ha-tile-foot">Lounge · cooling</span>
                </div>
                <div className="ha-tile">
                  <span className="ha-tile-icon"><Icon name="shield" /></span>
                  <span className="ha-tile-label">Security</span>
                  <strong>Armed</strong>
                  <span className="ha-tile-foot">8 sensors · all clear</span>
                </div>
                <div className="ha-tile">
                  <span className="ha-tile-icon"><Icon name="energy" /></span>
                  <span className="ha-tile-label">Energy today</span>
                  <strong>4.2<small>kWh</small></strong>
                  <span className="ha-tile-foot">31% solar offset</span>
                </div>
                <div className="ha-tile">
                  <span className="ha-tile-icon"><Icon name="satellite" /></span>
                  <span className="ha-tile-label">Starlink</span>
                  <strong>99.98<small>%</small></strong>
                  <span className="ha-tile-foot">42 ms · 186 Mbps</span>
                </div>
              </div>

              <div className="ha-chart">
                <div className="ha-chart-head">
                  <span>Energy · last 24 hours</span>
                  <span className="ha-chart-tag">−18% vs yesterday</span>
                </div>
                <div className="ha-bars" aria-hidden>
                  {[28, 42, 35, 58, 46, 66, 52, 74, 61, 80, 57, 71, 48, 63, 40, 55, 33, 47, 29, 38, 24, 31, 20, 27].map(
                    (h, i) => (
                      <span key={i} style={{ height: `${h}%`, animationDelay: `${i * 40}ms` }} />
                    )
                  )}
                </div>
              </div>

              <div className="ha-device-row">
                {['Lights', 'Geyser', 'Gate', 'Cameras'].map((device, i) => (
                  <span className={`ha-chip ${i === 0 || i === 2 ? 'on' : ''}`} key={device}>
                    <span className="ha-chip-dot" /> {device}
                  </span>
                ))}
              </div>
            </div>

            <div className="ha-float-card ha-float-a">
              <span className="ha-float-icon"><Icon name="lock" /></span>
              <div>
                <strong>Front gate locked</strong>
                <small>2 seconds ago</small>
              </div>
            </div>
            <div className="ha-float-card ha-float-b">
              <span className="ha-float-icon"><Icon name="wifi" /></span>
              <div>
                <strong>Starlink failover ready</strong>
                <small>Backup link healthy</small>
              </div>
            </div>
          </div>
        </section>

        <section className="ha-stats" aria-label="Platform metrics">
          {[
            ['99.98%', 'Gateway uptime', 'measured across the fleet'],
            ['< 120ms', 'Command latency', 'dashboard to device'],
            ['50+', 'Device profiles', 'switches to satellites'],
            ['24/7', 'Telemetry', 'every five seconds'],
          ].map(([value, label, foot]) => (
            <div className="ha-stat" key={label}>
              <strong>{value}</strong>
              <span>{label}</span>
              <small>{foot}</small>
            </div>
          ))}
        </section>

        <section className="ha-section" id="platform">
          <div className="ha-section-head">
            <span className="ha-eyebrow"><span className="ha-pulse" /> The platform</span>
            <h2>The whole home, one command centre.</h2>
            <p>
              Every device, room and rule in a single live view. No hubs to babysit, no
              vendor silos — just a calm, fast interface that works on the wall tablet,
              the phone in your pocket and the browser at the office.
            </p>
          </div>
          <div className="ha-features">
            {FEATURES.map((feature) => (
              <article className="ha-feature" key={feature.title}>
                <span className="ha-feature-icon"><Icon name={feature.icon} /></span>
                <span className="ha-feature-tag">{feature.tag}</span>
                <h3>{feature.title}</h3>
                <p>{feature.body}</p>
              </article>
            ))}
          </div>
        </section>

        <section className="ha-showcase" id="scenes">
          <div className="ha-showcase-copy">
            <span className="ha-eyebrow"><span className="ha-pulse" /> Scenes</span>
            <h2>One tap. The whole house responds.</h2>
            <p>
              Compose lighting, climate, access and energy into scenes that run exactly
              the way your household does. Triggers evaluate on-device telemetry, so the
              house keeps working when the internet does not.
            </p>
            <ul className="ha-scene-list">
              {SCENES.map((scene) => (
                <li key={scene.name}>
                  <span className={`ha-scene-dot ${scene.tone}`} />
                  <div>
                    <strong>{scene.name}</strong>
                    <small>{scene.detail}</small>
                  </div>
                  <Icon name="arrow" />
                </li>
              ))}
            </ul>
          </div>
          <div className="ha-showcase-visual">
            <div className="ha-room-card">
              <div className="ha-room-head">
                <span className="ha-room-icon"><Icon name="home" /></span>
                <div>
                  <strong>Lounge</strong>
                  <small>4 devices · scene active</small>
                </div>
                <span className="ha-live"><span /> On</span>
              </div>
              <div className="ha-room-grid">
                <div className="ha-room-tile"><Icon name="bolt" /><strong>32%</strong><small>Dimmed</small></div>
                <div className="ha-room-tile"><Icon name="climate" /><strong>22°</strong><small>Cooling</small></div>
                <div className="ha-room-tile"><Icon name="camera" /><strong>HD</strong><small>Streaming</small></div>
                <div className="ha-room-tile"><Icon name="energy" /><strong>0.8</strong><small>kWh</small></div>
              </div>
              <div className="ha-room-foot">
                <span className="ha-chip on"><span className="ha-chip-dot" /> Movie night</span>
                <span className="ha-room-time">Runs until 23:30</span>
              </div>
            </div>
            <div className="ha-ring" aria-hidden>
              <span /><span /><span />
            </div>
          </div>
        </section>

        <section className="ha-security" id="security">
          <div className="ha-security-card">
            <span className="ha-security-icon"><Icon name="shield" /></span>
            <div>
              <h2>Secure by default, private by design.</h2>
              <p>
                Tenant-isolated data, 2FA-ready sign-in and a complete command audit trail.
                Your home telemetry is never pooled with another household — every query is
                scoped to your company and your devices.
              </p>
            </div>
            <ul>
              <li><Icon name="check" /> Tenant-scoped device access</li>
              <li><Icon name="check" /> Two-factor authentication</li>
              <li><Icon name="check" /> Full command &amp; trigger history</li>
              <li><Icon name="check" /> Wildcard SSO across Preyone apps</li>
            </ul>
          </div>
        </section>

        <section className="ha-section ha-how" id="how">
          <div className="ha-section-head">
            <span className="ha-eyebrow"><span className="ha-pulse" /> How it works</span>
            <h2>From box to intelligent home.</h2>
          </div>
          <div className="ha-steps">
            <div className="ha-step">
              <span className="ha-step-num">01</span>
              <h3>Connect</h3>
              <p>Pair switches, sensors, locks, meters and your Starlink gateway over MQTT, HTTP or manual bridges.</p>
            </div>
            <div className="ha-step">
              <span className="ha-step-num">02</span>
              <h3>Automate</h3>
              <p>Build threshold rules and scenes that react to temperature, energy, presence and gateway health.</p>
            </div>
            <div className="ha-step">
              <span className="ha-step-num">03</span>
              <h3>Control</h3>
              <p>Sign in from any browser. Commands land on the device in under 120 ms and stream back instantly.</p>
            </div>
          </div>
        </section>

        <section className="ha-section" id="pricing">
          <div className="ha-section-head">
            <span className="ha-eyebrow"><span className="ha-pulse" /> Packages &amp; pricing</span>
            <h2>Smart from $1,500. Estate-grade to $10,000.</h2>
            <p>Both packages are designed, installed and programmed for you — devices, scenes, app and voice control included.</p>
          </div>
          <div className="ha-tier-grid">
            {PACKAGES.map((tier) => (
              <article className={`ha-tier-card${tier.featured ? ' is-featured' : ''}`} key={tier.id}>
                {tier.featured && <span className="ha-tier-badge">Most complete</span>}
                <span className="ha-eyebrow"><span className="ha-pulse" /> {tier.level}</span>
                <h3>{tier.name}</h3>
                <p className="ha-tier-best">{tier.bestFor}</p>
                <p className="ha-tier-blurb">{tier.blurb}</p>
                <div className="ha-tier-price">
                  <span>{tier.price}</span>
                  <small>{tier.priceNote}{tier.leadTime ? ` · ${tier.leadTime}` : ''}</small>
                </div>
                <ul className="ha-tier-features">
                  {tier.features.slice(0, 6).map((feature) => (
                    <li key={feature}><Icon name="check" /> {feature}</li>
                  ))}
                </ul>
                <div className="ha-cta-row">
                  <button className="ha-btn ha-btn-primary" type="button" onClick={onSignup}>
                    <Icon name="key" />
                    {tier.cta}
                  </button>
                  <button className="ha-btn ha-btn-ghost" type="button" onClick={() => onNavigate('/products')}>
                    Full catalogue
                    <Icon name="arrow" />
                  </button>
                </div>
              </article>
            ))}
          </div>
        </section>

        <section className="ha-section ha-page-section" id="showcase">
          <div className="ha-section-head">
            <span className="ha-eyebrow"><span className="ha-pulse" /> Inside real homes</span>
            <h2>High-class homes, quietly intelligent.</h2>
            <p>Every switch, curtain, lock and camera in the showcase below is part of one Preyone Home system.</p>
          </div>
          <div className="ha-house-duo">
            <figure className="ha-house-card">
              <img
                className="ha-house-card-art"
                src="/images/houses/luxury-home-night-1400.webp"
                srcSet="/images/houses/luxury-home-night-640.webp 640w, /images/houses/luxury-home-night-960.webp 960w, /images/houses/luxury-home-night-1400.webp 1400w"
                sizes="(max-width: 700px) 100vw, 33vw"
                alt="Luxury smart home glowing at dusk"
                loading="lazy"
                decoding="async"
              />
              <figcaption>
                <strong>Arrive home to lights, gate and climate already right.</strong>
                <span> Geofence scenes run your arrival routine before you reach the door.</span>
              </figcaption>
            </figure>
            <figure className="ha-house-card">
              <img
                className="ha-house-card-art"
                src="/images/houses/dark-living-room-1400.webp"
                srcSet="/images/houses/dark-living-room-640.webp 640w, /images/houses/dark-living-room-960.webp 960w, /images/houses/dark-living-room-1400.webp 1400w"
                sizes="(max-width: 700px) 100vw, 33vw"
                alt="Dark modern living room with media wall, ambient shelf lighting and automated curtains"
                loading="lazy"
                decoding="async"
              />
              <figcaption>
                <strong>Evenings on one tap.</strong>
                <span> Curtains, lighting, audio and security respond as one scene.</span>
              </figcaption>
            </figure>
          </div>
          <div className="ha-gadget-strip" aria-label="Home automation devices">
            {GADGETS.map((gadget) => (
              <span className={`ha-gadget-chip tone-${gadget.tone}`} key={gadget.name}>
                <Icon name={gadget.icon} /> {gadget.name}
              </span>
            ))}
          </div>
          <div className="ha-cta-row ha-showcase-cta">
            <button className="ha-btn ha-btn-ghost" type="button" onClick={() => onNavigate('/products')}>
              Explore every product
              <Icon name="arrow" />
            </button>
          </div>
        </section>

        <section className="ha-section ha-local" id="locations">
          <div className="ha-section-head">
            <span className="ha-eyebrow"><span className="ha-pulse" /> Zimbabwe &amp; Africa</span>
            <h2>Smart home automation in Zimbabwe, built for Africa.</h2>
            <p>
              Preyone Home is a Zimbabwean home automation company. We survey, design,
              install and support smart homes in Harare, Bulawayo and Victoria Falls, and
              work with clients across Africa on larger residential and hospitality
              projects. Every system is engineered for local power, connectivity and
              security realities — not a showroom in another country.
            </p>
          </div>
          <div className="ha-local-grid">
            {SERVICE_AREAS.map((area) => (
              <article className="ha-local-card" key={area.city}>
                <span className="ha-feature-icon"><Icon name="home" /></span>
                <h3>{area.city}</h3>
                <p>{area.detail}</p>
              </article>
            ))}
          </div>
          <div className="ha-local-proof">
            <span><Icon name="check" /> Site survey and system design</span>
            <span><Icon name="check" /> Installation and programming</span>
            <span><Icon name="check" /> Load-shedding-ready local control</span>
            <span><Icon name="check" /> Starlink and energy integration</span>
            <span><Icon name="check" /> Aftercare and remote support</span>
          </div>
        </section>

        <section className="ha-section ha-faq" id="faq">
          <div className="ha-section-head">
            <span className="ha-eyebrow"><span className="ha-pulse" /> Questions, answered</span>
            <h2>Home automation in Zimbabwe: what homeowners ask.</h2>
            <p>Straight answers on cost, coverage, load-shedding, Starlink and installation time.</p>
          </div>
          <div className="ha-faq-list">
            {FAQS.map((item) => (
              <details className="ha-faq-item" key={item.q}>
                <summary>{item.q}</summary>
                <p>{item.a}</p>
              </details>
            ))}
          </div>
        </section>

        <section className="ha-final-cta">
          <div className="ha-final-glow" aria-hidden />
          <span className="ha-eyebrow"><span className="ha-pulse" /> Ready when you are</span>
          <h2>Your home is already smart.<br />Give it a brain.</h2>
          <p>
            Home automation is part of the Preyone 360 suite. Subscribers sign in once and
            manage every device, scene and gateway from one place.
          </p>
          <div className="ha-cta-row">
            <button className="ha-btn ha-btn-primary ha-btn-lg" type="button" onClick={onLogin}>
              <Icon name="key" />
              Log in to manage your home
            </button>
            <button className="ha-btn ha-btn-ghost ha-btn-lg" type="button" onClick={onSubscribe}>
              Subscribe to Preyone 360
              <Icon name="arrow" />
            </button>
          </div>
        </section>
      </main>

      <SiteFooter onNavigate={onNavigate} />
    </div>
  );
}
