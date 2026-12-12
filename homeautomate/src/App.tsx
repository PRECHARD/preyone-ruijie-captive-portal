import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { LandingPage } from './LandingPage';
import { applyPageMeta, isMarketingPath } from './marketing';

/**
 * Route shell. The landing page is the only eagerly-loaded surface: the
 * dashboard, login and marketing pages are lazy chunks so anonymous visitors
 * (and crawlers) never download the authenticated command-centre code.
 */
const Dashboard = lazy(() =>
  import('./Dashboard').then((m) => ({ default: m.Dashboard })),
);
const LoginPage = lazy(() =>
  import('./LoginPage').then((m) => ({ default: m.LoginPage })),
);
const MarketingPage = lazy(() =>
  import('./MarketingPage').then((m) => ({ default: m.MarketingPage })),
);
const ContactPage = lazy(() =>
  import('./ContactPage').then((m) => ({ default: m.ContactPage })),
);
const ProductsPage = lazy(() =>
  import('./ProductsPage').then((m) => ({ default: m.ProductsPage })),
);
const SignUpPage = lazy(() =>
  import('./SignupPage').then((m) => ({ default: m.SignUpPage })),
);
const VerifyEmailPage = lazy(() =>
  import('./SignupPage').then((m) => ({ default: m.VerifyEmailPage })),
);
const ResetPasswordPage = lazy(() =>
  import('./SignupPage').then((m) => ({ default: m.ResetPasswordPage })),
);

type Route = 'home' | 'login' | 'app' | 'marketing' | 'contact' | 'products' | 'signup' | 'verify' | 'reset';

const ROUTE_META: Record<'home' | 'login' | 'app' | 'products' | 'signup', { title: string; description: string }> = {
  home: {
    title: 'Preyone Home — Intelligent Home Automation',
    description:
      'Preyone Home — intelligent home automation for lighting, climate, security, energy and Starlink. One live command centre for every device.',
  },
  login: {
    title: 'Sign in · Preyone Home',
    description: 'Sign in to Preyone Home to manage devices, scenes, energy and your Starlink gateway.',
  },
  app: {
    title: 'Command centre · Preyone Home',
    description: 'Your Preyone Home command centre — live devices, automations, energy and Starlink telemetry.',
  },
  products: {
    title: 'Products & Packages · Preyone Home',
    description:
      'Smart Starter from $1,500 and Premium Smart Home from $3,000 installed — switches, curtains, locks, cameras, speakers and full home automation.',
  },
  signup: {
    title: 'Create account · Preyone Home',
    description: 'Create your free Preyone Home account, verify your email, and sign in to your command centre.',
  },
};

function normalizePath(pathname: string): string {
  const path = pathname.replace(/\/+$/, '');
  return path === '' ? '/' : path;
}

function routeFromPath(pathname: string): Route {
  const path = normalizePath(pathname);
  if (path === '/login' || path.startsWith('/login/')) return 'login';
  if (
    path === '/app' ||
    path.startsWith('/app/') ||
    path === '/dashboard' ||
    path.startsWith('/dashboard/')
  ) {
    return 'app';
  }
  if (path === '/contact') return 'contact';
  if (path === '/products' || path.startsWith('/products/')) return 'products';
  if (path === '/signup') return 'signup';
  if (path === '/verify-email') return 'verify';
  if (path === '/reset-password') return 'reset';
  if (isMarketingPath(path)) return 'marketing';
  return 'home';
}

function RouteFallback() {
  return (
    <div className="ha-page-loading" aria-busy="true">
      <span className="ha-page-spinner" aria-hidden />
      <p>Loading Preyone Home…</p>
    </div>
  );
}

export default function App() {
  const [location, setLocation] = useState(() => ({
    route: routeFromPath(window.location.pathname),
    path: normalizePath(window.location.pathname),
  }));
  const { route, path } = location;

  useEffect(() => {
    const onPop = () => {
      setLocation({
        route: routeFromPath(window.location.pathname),
        path: normalizePath(window.location.pathname),
      });
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    if (route === 'marketing' || route === 'contact' || route === 'verify' || route === 'reset') {
      // Title/description are set from the fetched page copy; only the
      // canonical/OG URL changes with the route here.
      applyPageMeta(undefined, undefined, path);
      return;
    }
    const meta = ROUTE_META[route];
    applyPageMeta(meta.title, meta.description, path);
  }, [route, path]);

  const go = useCallback((target: string, replace = false) => {
    const nextPath = normalizePath(target);
    if (window.location.pathname !== target) {
      if (replace) window.history.replaceState({}, '', target);
      else window.history.pushState({}, '', target);
    }
    setLocation({ route: routeFromPath(nextPath), path: nextPath });
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  const signOut = useCallback(async () => {
    try {
      await fetch('/api/admin/auth/logout', { method: 'POST', credentials: 'include' });
    } catch {
      /* offline — clear the local session anyway */
    }
    for (const key of ['gateway_token', 'admin_token']) {
      localStorage.removeItem(key);
      sessionStorage.removeItem(key);
    }
    go('/', true);
  }, [go]);

  if (route === 'login') {
    return (
      <Suspense fallback={<RouteFallback />}>
        <LoginPage onBack={() => go('/')} onSignedIn={() => go('/app', true)} onSignup={() => go('/signup')} />
      </Suspense>
    );
  }

  if (route === 'signup') {
    return (
      <Suspense fallback={<RouteFallback />}>
        <SignUpPage onBack={() => go('/')} onLogin={() => go('/login')} />
      </Suspense>
    );
  }

  if (route === 'verify') {
    return (
      <Suspense fallback={<RouteFallback />}>
        <VerifyEmailPage onLogin={() => go('/login')} onSignup={() => go('/signup')} />
      </Suspense>
    );
  }

  if (route === 'reset') {
    return (
      <Suspense fallback={<RouteFallback />}>
        <ResetPasswordPage onLogin={() => go('/login')} />
      </Suspense>
    );
  }

  if (route === 'products') {
    return (
      <Suspense fallback={<RouteFallback />}>
        <ProductsPage onNavigate={go} onLogin={() => go('/login')} onSignup={() => go('/signup')} />
      </Suspense>
    );
  }

  if (route === 'app') {
    return (
      <Suspense fallback={<RouteFallback />}>
        <Dashboard
          onHome={() => go('/')}
          onSignOut={() => void signOut()}
          onLogin={() => go('/login')}
        />
      </Suspense>
    );
  }

  if (route === 'marketing') {
    return (
      <Suspense fallback={<RouteFallback />}>
        <MarketingPage path={path} onNavigate={go} onLogin={() => go('/login')} />
      </Suspense>
    );
  }

  if (route === 'contact') {
    return (
      <Suspense fallback={<RouteFallback />}>
        <ContactPage onNavigate={go} onLogin={() => go('/login')} />
      </Suspense>
    );
  }

  return (
    <LandingPage
      onLogin={() => go('/login')}
      onSubscribe={() => {
        window.location.href = 'https://preyone.com/business-apps';
      }}
      onNavigate={go}
      onSignup={() => go('/signup')}
    />
  );
}
