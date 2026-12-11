import { isNative, rememberNativeCheckout } from '../api/transport';

const checkoutViews = ['history', 'changes', 'recovery', 'outgoing', 'incoming', 'remotes'] as const;
export type CheckoutView = typeof checkoutViews[number];
export type Route = { page: 'workspace' } | { page: 'checkout'; checkoutId: string; initialView?: CheckoutView };

function initialRoute(): Route {
  const url = new URL(window.location.href);
  const view = checkoutViews.find(candidate => candidate === url.searchParams.get('view'));
  let id: string | null = null;
  try {
    if (isNative() && url.searchParams.get('overview') !== '1') {
      id = url.searchParams.get('repo');
      if (!id) {
        const saved: unknown = JSON.parse(localStorage.getItem('branchwork.last-checkout') ?? 'null');
        id = typeof saved === 'string' ? saved : null;
      }
    } else if (!isNative()) {
      const path = url.pathname.match(/^\/r\/([^/]+)\/?$/);
      id = path ? decodeURIComponent(path[1]) : null;
    }
  } catch {
    return { page: 'workspace' };
  }
  return id ? { page: 'checkout', checkoutId: id, initialView: view } : { page: 'workspace' };
}

class Router {
  route = $state<Route>(initialRoute());
  private nativeSelection = Promise.resolve();

  constructor() {
    window.addEventListener('popstate', () => this.setRoute(initialRoute()));
  }
  navigate(route: Route) {
    if (route.page === this.route.page && (route.page === 'workspace' ||
      (this.route.page === 'checkout' && this.route.checkoutId === route.checkoutId && this.route.initialView === route.initialView))) return;
    const url = route.page === 'workspace'
      ? (isNative() ? '/index.html?overview=1' : '/')
      : (() => {
        const path = isNative() ? '/index.html' : `/r/${encodeURIComponent(route.checkoutId)}/`;
        const params = new URLSearchParams(isNative() ? { repo: route.checkoutId } : {});
        if (route.initialView) params.set('view', route.initialView);
        return params.size ? `${path}?${params}` : path;
      })();
    history.pushState(null, '', url);
    this.setRoute(route);
  }
  private setRoute(route: Route) {
    this.route = route;
    const id = route.page === 'checkout' ? route.checkoutId : null;
    if (id) localStorage.setItem('branchwork.last-checkout', JSON.stringify(id));
    if (isNative()) {
      this.nativeSelection = this.nativeSelection
        .then(async () => { await rememberNativeCheckout(id); })
        .catch(() => undefined);
    }
  }
  workspace() { this.navigate({ page: 'workspace' }); }
  checkout(checkoutId: string, initialView?: CheckoutView) { this.navigate({ page: 'checkout', checkoutId, initialView }); }
}

export const router = new Router();
