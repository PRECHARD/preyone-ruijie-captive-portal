import type { MouseEvent } from 'react';
import { Icon } from './icons';
import { MarketingShell } from './PageShell';
import { GADGETS, PACKAGES, SERVICES } from './catalogue';

/**
 * Products & packages catalogue for Preyone Home.
 * Static catalogue content (packages, gadgets, services) rendered in the
 * carbon control-room genre; CTAs hand off to signup / contact.
 */
export function ProductsPage({
  onNavigate,
  onLogin,
  onSignup,
}: {
  onNavigate: (path: string) => void;
  onLogin: () => void;
  onSignup: () => void;
}) {
  const go = (path: string) => (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault();
    onNavigate(path);
  };

  return (
    <MarketingShell path="/products" onNavigate={onNavigate} onLogin={onLogin}>
      <section className="ha-products-hero">
        <img
        className="ha-house-bg"
        src="/images/houses/luxury-home-night-1400.webp"
        srcSet="/images/houses/luxury-home-night-640.webp 640w, /images/houses/luxury-home-night-960.webp 960w, /images/houses/luxury-home-night-1400.webp 1400w"
        sizes="100vw"
        alt="Luxury smart home glowing at dusk"
        fetchPriority="high"
        decoding="async"
      />
        <div className="ha-products-hero-overlay">
          <span className="ha-eyebrow"><span className="ha-pulse" /> Products &amp; packages</span>
          <h1>A smart home, installed.</h1>
          <p className="ha-page-lede">
            Lighting, curtains, locks, cameras, speakers, energy and Starlink visibility — designed, installed and
            programmed as one system, controlled from one app and your voice. Built for Zimbabwean
            homes, priced upfront, and tailored from apartments to full estates.
          </p>
          <div className="ha-cta-row">
            <button className="ha-btn ha-btn-primary ha-btn-lg" type="button" onClick={onSignup}>
              <Icon name="key" />
              Create your free account
            </button>
            <a className="ha-btn ha-btn-ghost ha-btn-lg" href="#packages" onClick={(e) => { e.preventDefault(); document.getElementById('packages')?.scrollIntoView({ behavior: 'smooth' }); }}>
              See packages &amp; prices
              <Icon name="arrow" />
            </a>
          </div>
          <ul className="ha-proof">
            <li><Icon name="check" /> From $1,500 to $10,000 installed</li>
            <li><Icon name="check" /> Works online and offline</li>
            <li><Icon name="check" /> Local design, install &amp; support</li>
          </ul>
        </div>
      </section>

      <section className="ha-section" id="packages">
        <div className="ha-section-head">
          <span className="ha-eyebrow"><span className="ha-pulse" /> Packages &amp; pricing</span>
          <h2>Four tiers. One intelligent home.</h2>
          <p>Every package is fully installed and programmed — devices, scenes, app and voice setup included, with a clear upgrade path as your home grows.</p>
        </div>

        <div className="ha-tier-grid">
          {PACKAGES.map((tier) => (
            <article className={`ha-tier-card${tier.featured || tier.badge ? ' is-featured' : ''}`} key={tier.id}>
              {tier.badge && <span className="ha-tier-badge">{tier.badge}</span>}
              <span className="ha-eyebrow"><span className="ha-pulse" /> {tier.level}</span>
              <h3>{tier.name}</h3>
              <p className="ha-tier-best">{tier.bestFor}</p>
              <p className="ha-tier-blurb">{tier.blurb}</p>
              <div className="ha-tier-price">
                <span>{tier.price}</span>
                <small>{tier.priceNote}{tier.leadTime ? ` · ${tier.leadTime}` : ''}</small>
              </div>
              <ul className="ha-tier-features">
                {tier.features.map((feature) => (
                  <li key={feature}><Icon name="check" /> {feature}</li>
                ))}
              </ul>
              <div className="ha-cta-row">
                <button className="ha-btn ha-btn-primary" type="button" onClick={onSignup}>
                  <Icon name="key" />
                  {tier.cta}
                </button>
                <a className="ha-btn ha-btn-ghost" href="/contact" onClick={go('/contact')}>
                  Book a consultation
                  <Icon name="arrow" />
                </a>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section className="ha-section ha-page-section">
        <div className="ha-section-head">
          <span className="ha-eyebrow"><span className="ha-pulse" /> Inside the home</span>
          <h2>Every gadget, one control plane.</h2>
          <p>
            The showcase below is the full device set behind every Preyone Home install — each one
            controlled from the same app, scenes and voice assistants.
          </p>
        </div>

        <figure className="ha-house-band">
          <img
        className="ha-house-band-art"
        src="/images/houses/smart-living-evening-1400.webp"
        srcSet="/images/houses/smart-living-evening-640.webp 640w, /images/houses/smart-living-evening-960.webp 960w, /images/houses/smart-living-evening-1400.webp 1400w"
        sizes="(max-width: 900px) 100vw, 50vw"
        alt="Spacious living room with panoramic windows in the evening"
        loading="lazy"
        decoding="async"
      />
          <figcaption>
            <strong>Evenings, automated.</strong>
            <span> Curtains close at sunset, lighting warms to scene level and the gate locks itself — from one tap.</span>
          </figcaption>
        </figure>

        <div className="ha-gadget-grid">
          {GADGETS.map((gadget) => (
            <article className={`ha-gadget tone-${gadget.tone}`} key={gadget.name}>
              <span className="ha-gadget-icon"><Icon name={gadget.icon} /></span>
              <h3>{gadget.name}</h3>
              <p>{gadget.blurb}</p>
              <span className="ha-gadget-includes">{gadget.includes}</span>
            </article>
          ))}
        </div>
      </section>

      <section className="ha-section ha-how ha-page-section">
        <div className="ha-section-head">
          <span className="ha-eyebrow"><span className="ha-pulse" /> Services</span>
          <h2>From first visit to movie night.</h2>
          <p>Installation is the easy part. We design, program and hand over — then stay on call.</p>
        </div>
        <div className="ha-steps">
          {SERVICES.map((service) => (
            <div className="ha-step" key={service.step}>
              <span className="ha-step-num">{service.step}</span>
              <h3>{service.title}</h3>
              <p>{service.body}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="ha-final-cta ha-page-cta">
        <div className="ha-final-glow" aria-hidden />
        <span className="ha-eyebrow"><span className="ha-pulse" /> Ready when you are</span>
        <h2>Your home is already smart.<br />Give it a brain.</h2>
        <p>
          Create your free Preyone Home account, verify your email, and a specialist will map the
          right package to your rooms, wiring and routines.
        </p>
        <div className="ha-cta-row">
          <button className="ha-btn ha-btn-primary ha-btn-lg" type="button" onClick={onSignup}>
            <Icon name="key" />
            Create free account
          </button>
          <a className="ha-btn ha-btn-ghost ha-btn-lg" href="/contact" onClick={go('/contact')}>
            Talk to the team
            <Icon name="arrow" />
          </a>
        </div>
      </section>
    </MarketingShell>
  );
}
