import { useEffect, useState } from 'react';
import { Icon } from './icons';
import { MarketingShell } from './PageShell';
import { PageSpinner } from './PageSpinner';
import { applyPageMeta, fetchMarketingPage, type ContactPageData } from './marketing';

type LoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; data: ContactPageData };

const HOME_TYPES = [
  'Apartment',
  'Townhouse',
  'Family home',
  'Luxury villa',
  'Hospitality / lodge',
  'Other',
];

const BUDGETS = [
  'Under $1,500',
  '$1,500 - $3,000',
  '$3,000 - $6,000',
  '$6,000+',
  'Not sure yet',
];

type LeadState =
  | { status: 'idle' }
  | { status: 'sending' }
  | { status: 'sent' }
  | { status: 'error'; message: string };

/** Enquiry form: stores the lead before emailing the team, so nothing is lost. */
function LeadForm() {
  const [form, setForm] = useState({
    name: '',
    email: '',
    phone: '',
    location: '',
    homeType: '',
    budget: '',
    message: '',
    website: '',
  });
  const [state, setState] = useState<LeadState>({ status: 'idle' });

  const set = (key: keyof typeof form) => (
    event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>
  ) => setForm((prev) => ({ ...prev, [key]: event.target.value }));

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setState({ status: 'sending' });
    try {
      const res = await fetch('/api/homeautomate/leads', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setState({ status: 'error', message: data.error || 'The enquiry could not be sent.' });
        return;
      }
      setState({ status: 'sent' });
    } catch {
      setState({
        status: 'error',
        message: 'No connection. Check your network, or WhatsApp us on +263 771 327 202.',
      });
    }
  };

  if (state.status === 'sent') {
    return (
      <section className="ha-section ha-lead-section" id="enquiry">
        <div className="ha-lead-card ha-lead-success">
          <span className="ha-feature-icon"><Icon name="check" /></span>
          <h2>Enquiry received.</h2>
          <p>
            Thank you. The Preyone Home team will reply within one business day. For
            anything urgent, call or WhatsApp +263 771 327 202.
          </p>
          <a className="ha-btn ha-btn-ghost" href="https://wa.me/263771327202" target="_blank" rel="noopener noreferrer">
            <Icon name="chat" /> Open WhatsApp
          </a>
        </div>
      </section>
    );
  }

  return (
    <section className="ha-section ha-lead-section" id="enquiry">
      <div className="ha-lead-card">
        <div className="ha-lead-copy">
          <span className="ha-eyebrow"><span className="ha-pulse" /> Request a quote</span>
          <h2>Tell us about the home.</h2>
          <p>
            Share the location, size and what you want automated. We reply within one
            business day with next steps and a site-visit slot. No obligation, no call centre.
          </p>
          <ul className="ha-lead-points">
            <li><Icon name="check" /> Site survey and fixed quote</li>
            <li><Icon name="check" /> Harare, Bulawayo, Victoria Falls and beyond</li>
            <li><Icon name="check" /> Load-shedding-ready design</li>
          </ul>
        </div>

        <form className="ha-lead-form" onSubmit={submit}>
          <input
            className="ha-lead-honeypot"
            type="text"
            name="website"
            tabIndex={-1}
            autoComplete="off"
            aria-hidden="true"
            value={form.website}
            onChange={set('website')}
          />
          <div className="ha-lead-grid">
            <label>
              <span>Name</span>
              <input
                className="ha-lead-input"
                value={form.name}
                onChange={set('name')}
                autoComplete="name"
                required
              />
            </label>
            <label>
              <span>Email</span>
              <input
                className="ha-lead-input"
                type="email"
                value={form.email}
                onChange={set('email')}
                autoComplete="email"
                required
              />
            </label>
            <label>
              <span>Phone (optional)</span>
              <input
                className="ha-lead-input"
                value={form.phone}
                onChange={set('phone')}
                autoComplete="tel"
              />
            </label>
            <label>
              <span>Location</span>
              <input
                className="ha-lead-input"
                value={form.location}
                onChange={set('location')}
                placeholder="Harare, Borrowdale"
                required
              />
            </label>
            <label>
              <span>Home type</span>
              <select className="ha-lead-input" value={form.homeType} onChange={set('homeType')}>
                <option value="">Select</option>
                {HOME_TYPES.map((type) => (
                  <option key={type} value={type}>{type}</option>
                ))}
              </select>
            </label>
            <label>
              <span>Budget</span>
              <select className="ha-lead-input" value={form.budget} onChange={set('budget')}>
                <option value="">Select</option>
                {BUDGETS.map((budget) => (
                  <option key={budget} value={budget}>{budget}</option>
                ))}
              </select>
            </label>
          </div>
          <label className="ha-lead-message">
            <span>What would you like automated?</span>
            <textarea
              className="ha-lead-input"
              rows={4}
              value={form.message}
              onChange={set('message')}
              placeholder="e.g. 4-bed house in Borrowdale: lights, geyser, gate, cameras and Starlink backup."
              required
            />
          </label>
          {state.status === 'error' && (
            <div className="ha-lead-error" role="alert">{state.message}</div>
          )}
          <div className="ha-lead-actions">
            <button className="ha-btn ha-btn-primary ha-btn-lg" type="submit" disabled={state.status === 'sending'}>
              {state.status === 'sending' ? 'Sending...' : 'Send enquiry'}
              <Icon name="arrow" />
            </button>
            <small>We reply within one business day.</small>
          </div>
        </form>
      </div>
    </section>
  );
}

export function ContactPage({
  onNavigate,
  onLogin,
}: {
  onNavigate: (path: string) => void;
  onLogin: () => void;
}) {
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setState({ status: 'loading' });
    fetchMarketingPage<ContactPageData>('/api/contact', controller.signal)
      .then((data) => {
        setState({ status: 'ready', data });
        applyPageMeta(`${data.title} · Preyone Home`, data.lede, '/contact');
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        setState({
          status: 'error',
          message: error instanceof Error ? error.message : 'Could not load this page',
        });
      });
    return () => controller.abort();
  }, [attempt]);

  return (
    <MarketingShell path="/contact" onNavigate={onNavigate} onLogin={onLogin}>
      {state.status === 'loading' ? (
        <PageSpinner label="Connecting you to the team…" />
      ) : state.status === 'error' ? (
        <div className="ha-page-error" role="alert">
          <span className="ha-page-error-icon"><Icon name="satellite" /></span>
          <h1>Signal lost.</h1>
          <p>{state.message}. Check the connection and try again.</p>
          <button className="ha-btn ha-btn-primary" type="button" onClick={() => setAttempt((value) => value + 1)}>
            Retry
            <Icon name="arrow" />
          </button>
        </div>
      ) : (
        <ContactContent data={state.data} />
      )}
    </MarketingShell>
  );
}

function ContactContent({ data }: { data: ContactPageData }) {
  return (
    <>
      <section className="ha-page-hero ha-contact-hero">
        <div className="ha-page-hero-copy">
          <span className="ha-eyebrow"><span className="ha-pulse" /> {data.eyebrow}</span>
          <h1>{data.title}</h1>
          <p className="ha-page-lede">{data.lede}</p>
          <div className="ha-cta-row">
            <a className="ha-btn ha-btn-primary ha-btn-lg" href="mailto:support@preyone.com?subject=Preyone%20Home%20automation%20enquiry">
              Start an enquiry
              <Icon name="arrow" />
            </a>
            <a className="ha-btn ha-btn-ghost ha-btn-lg" href="https://wa.me/263771327202" target="_blank" rel="noopener noreferrer">
              <Icon name="chat" />
              WhatsApp us
            </a>
          </div>
        </div>

        <div className="ha-contact-panel">
          <div className="ha-contact-panel-head">
            <span className="ha-contact-panel-icon"><Icon name="key" /></span>
            <div>
              <strong>Direct channels</strong>
              <small>No ticket queues, no phone trees.</small>
            </div>
            <span className="ha-live"><span /> Online</span>
          </div>
          <div className="ha-contact-channels">
            {data.channels.map((channel) => {
              const content = (
                <>
                  <span className="ha-contact-channel-icon"><Icon name={channel.icon} /></span>
                  <span className="ha-contact-channel-copy">
                    <small>{channel.label}</small>
                    <strong>{channel.value}</strong>
                  </span>
                  {channel.href ? <Icon name="arrow" /> : null}
                </>
              );
              return channel.href ? (
                <a
                  key={channel.label}
                  className="ha-contact-channel"
                  href={channel.href}
                  target={channel.href.startsWith('http') ? '_blank' : undefined}
                  rel={channel.href.startsWith('http') ? 'noopener noreferrer' : undefined}
                >
                  {content}
                </a>
              ) : (
                <div className="ha-contact-channel" key={channel.label}>{content}</div>
              );
            })}
          </div>
        </div>
      </section>

      <LeadForm />

      <section className="ha-section ha-page-section ha-contact-details">
        <div className="ha-contact-detail-card">
          <span className="ha-eyebrow"><span className="ha-pulse" /> The details</span>
          <h2>What to expect.</h2>
          <dl>
            {data.details.map((detail) => (
              <div key={detail.label}>
                <dt>{detail.label}</dt>
                <dd>{detail.value}</dd>
              </div>
            ))}
          </dl>
        </div>
        <div className="ha-contact-steps">
          {data.steps.map((step) => (
            <div className="ha-step" key={step.number}>
              <span className="ha-step-num">{step.number}</span>
              <h3>{step.title}</h3>
              <p>{step.body}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="ha-final-cta ha-page-cta">
        <div className="ha-final-glow" aria-hidden />
        <span className="ha-eyebrow"><span className="ha-pulse" /> {data.cta.eyebrow ?? 'Prefer to talk?'}</span>
        <h2>{data.cta.title}</h2>
        <p>{data.cta.body}</p>
        <div className="ha-cta-row">
          <a className="ha-btn ha-btn-primary ha-btn-lg" href={data.cta.href}>
            {data.cta.label}
            <Icon name="phone" />
          </a>
          {data.cta.secondaryHref && data.cta.secondaryLabel ? (
            <a className="ha-btn ha-btn-ghost ha-btn-lg" href={data.cta.secondaryHref}>
              {data.cta.secondaryLabel}
            </a>
          ) : null}
        </div>
      </section>
    </>
  );
}
