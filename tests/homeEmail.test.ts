import { describe, expect, it } from 'vitest';
import {
  buildHomeLeadEmailHtml,
  buildHomePasswordChangedHtml,
  buildHomePasswordResetHtml,
  buildHomeVerificationHtml,
  buildHomeWelcomeHtml,
  HOME_BASE_URL,
} from '../src/services/homeEmail';

describe('Preyone Home email templates', () => {
  it('verification links to the home verify page with the token', () => {
    const html = buildHomeVerificationHtml('Tendai M', 'tok123');
    expect(html).toContain(`${HOME_BASE_URL}/verify-email?token=tok123`);
    expect(html).toContain('Verify email address');
    // Carbon control-room genre: carbon panel + electric cyan action.
    expect(html).toContain('#060a10');
    expect(html).toContain('#0891b2');
    // Cyan Preyone logo lockup (genre-matched, trimmed mark), hosted on the
    // homeautomate domain, with a text wordmark that survives image blocking.
    expect(html).toContain(`${HOME_BASE_URL}/images/preyone-logo-cyan.png`);
    expect(html).toContain('alt="Preyone"');
    expect(html).toContain('>PREYONE<');
  });

  it('welcome names the home and links to home sign-in', () => {
    const html = buildHomeWelcomeHtml('Tendai M', 'The Mbare Home');
    expect(html).toContain('The Mbare Home');
    expect(html).toContain(`${HOME_BASE_URL}/login`);
  });

  it('password reset links to the home reset page, valid 1 hour', () => {
    const html = buildHomePasswordResetHtml('Tendai M', 'tok456');
    expect(html).toContain(`${HOME_BASE_URL}/reset-password?token=tok456`);
    expect(html).toContain('1 hour');
  });

  it('password-changed notice points back to sign-in', () => {
    const html = buildHomePasswordChangedHtml('Tendai M');
    expect(html).toContain('Password changed');
    expect(html).toContain(`${HOME_BASE_URL}/login`);
  });

  it('escapes HTML in user-supplied names', () => {
    const html = buildHomeVerificationHtml('<script>alert(1)</script>', 'tok');
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;');
  });

  it('lead notification carries the enquiry and escapes it', () => {
    const html = buildHomeLeadEmailHtml({
      id: 'lead-1',
      name: '<b>Tendai</b>',
      email: 'tendai@example.com',
      phone: '+263771327202',
      location: 'Harare',
      homeType: 'Family home',
      budget: '$3,000 - $6,000',
      message: 'Four bedrooms, gate and cameras.<script>x</script>',
      createdAt: '2026-12-13T08:00:00.000Z',
    });
    expect(html).toContain('&lt;b&gt;Tendai&lt;/b&gt;');
    expect(html).not.toContain('<script>x</script>');
    expect(html).toContain('Harare');
    expect(html).toContain('Family home');
    expect(html).toContain('lead-1');
    expect(html).toContain('mailto:tendai%40example.com');
  });

  it('lead notification renders a Postgres Date without crashing', () => {
    const html = buildHomeLeadEmailHtml({
      id: 'lead-2',
      name: 'Rudo',
      email: 'rudo@example.com',
      phone: '',
      location: 'Bulawayo',
      homeType: '',
      budget: '',
      message: 'Please quote for garden lights and a gate motor.',
      createdAt: new Date('2026-12-13T08:00:00.000Z'),
    });
    expect(html).toContain('2026-12-13T08:00:00.000Z');
    expect(html).toContain('not provided');
  });
});
