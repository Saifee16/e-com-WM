import { onCLS, onINP, onLCP, type Metric } from 'web-vitals';

const path = window.location.pathname;
const template = path === '/' ? 'home' : /^\/products\/[^/]+$/.test(path) ? 'product'
  : /^\/(phones|products|tablets|gadgets|smart-watches|search)(\/|$)/.test(path) ? 'catalogue' : null;

function report({ name, value, rating }: Metric) {
  const api = import.meta.env.VITE_API_BASE_URL;
  if (!api || !template) return;
  void fetch(api.replace(/\/$/, '') + '/vitals', {
    method: 'POST', keepalive: true, credentials: 'omit', referrerPolicy: 'no-referrer',
    headers: { 'Content-Type': 'text/plain' },
    body: JSON.stringify({ name, value, rating, template, mobile: window.innerWidth < 768 }),
  }).catch(() => undefined);
}
if (template && navigator.doNotTrack !== '1') {
  onCLS(report); onINP(report); onLCP(report);
}
