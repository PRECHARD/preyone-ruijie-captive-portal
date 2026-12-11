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

type Route = 'home' | 'login' | 'app' | 'marketing' | 'contact';

const ROUTE_META: Record<Exclude<Route, 'marketing' | 'contact'>, { title: string; description: string }> = {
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
    if (route === 'marketing' || route === 'contact') {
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
        <LoginPage onBack={() => go('/')} onSignedIn={() => go('/app', true)} />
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
    />
  );
}
