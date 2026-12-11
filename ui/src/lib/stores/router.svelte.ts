import { isNative, rememberNativeCheckout } from '../api/transport';

export type CheckoutView = 'history' | 'changes' | 'recovery' | 'outgoing' | 'incoming' | 'remotes';
export type Route = { page: 'workspace' } | { page: 'checkout'; checkoutId: string; initialView?: CheckoutView };

function initialRoute(): Route {
  const url = new URL(window.location.href);
  const explicitOverview = isNative() && url.searchParams.get('overview') === '1';
  const saved = (() => {
    try { return JSON.parse(localStorage.getItem('branchwork.last-checkout') ?? 'null') as string | null; }
    catch { return null; }
  })();
  const id = isNative()
    ? (explicitOverview ? null : url.searchParams.get('repo') ?? saved)
    : url.pathname.match(/^\/r\/([^/]+)/)?.[1];
  return id ? { page: 'checkout', checkoutId: decodeURIComponent(id), initialView: (url.searchParams.get('view') as CheckoutView) || undefined } : { page: 'workspace' };
}

class Router {
  route = $state<Route>(initialRoute());
  constructor() {
    window.addEventListener('popstate', () => { this.route = initialRoute(); });
  }
  navigate(route: Route) {
    this.route = route;
    const url = route.page === 'workspace'
      ? (isNative() ? '/index.html?overview=1' : '/')
      : (() => {
        const path = isNative() ? '/index.html' : `/r/${encodeURIComponent(route.checkoutId)}/`;
        const params = new URLSearchParams(isNative() ? { repo: route.checkoutId } : {});
        if (route.initialView) params.set('view', route.initialView);
        return params.size ? `${path}?${params}` : path;
      })();
    history.pushState(null, '', url);
    if (route.page === 'checkout') {
      localStorage.setItem('branchwork.last-checkout', JSON.stringify(route.checkoutId));
      void rememberNativeCheckout(route.checkoutId);
    }
  }
  workspace() { this.navigate({ page: 'workspace' }); }
  checkout(checkoutId: string, initialView?: CheckoutView) { this.navigate({ page: 'checkout', checkoutId, initialView }); }
}

export const router = new Router();
