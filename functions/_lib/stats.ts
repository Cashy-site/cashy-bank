// Counters for /api/health. Route names and status classes only: never addresses, amounts, IPs or bodies.
//
// They live in memory in one Worker isolate. Cloudflare runs several isolates and recycles them,
// so a reading is a sample since `since`, not an all-time total. For totals, use the Pages
// Functions metrics in the Cloudflare dashboard.

type RouteCount = { ok: number; clientError: number; serverError: number; tooMany: number; msTotal: number };

const EVENTS = ["kyberRateLimited", "buildsServed", "buildsRefusedPaused"] as const;
export type StatEvent = (typeof EVENTS)[number];

// Set on first use: in Workers the clock reads 0 while a module loads, so Date.now() at the top
// level would say 1970.
let since = 0;
const start = (now: number) => {
  if (!since) since = now;
};
const routes = new Map<string, RouteCount>();
const events = new Map<StatEvent, number>();

export function countRequest(route: string, status: number, ms: number, now = Date.now()): void {
  start(now);
  const r = routes.get(route) ?? { ok: 0, clientError: 0, serverError: 0, tooMany: 0, msTotal: 0 };
  if (status === 429) r.tooMany += 1;
  else if (status >= 500) r.serverError += 1;
  else if (status >= 400) r.clientError += 1;
  else r.ok += 1;
  r.msTotal += ms;
  routes.set(route, r);
}

export function countEvent(name: StatEvent, now = Date.now()): void {
  start(now);
  events.set(name, (events.get(name) ?? 0) + 1);
}

export function statsSnapshot(now = Date.now()) {
  start(now);
  const byRoute: Record<string, { ok: number; clientError: number; serverError: number; tooMany: number; avgMs: number }> = {};
  for (const [route, r] of [...routes].sort(([a], [b]) => a.localeCompare(b))) {
    const n = r.ok + r.clientError + r.serverError + r.tooMany;
    byRoute[route] = { ok: r.ok, clientError: r.clientError, serverError: r.serverError, tooMany: r.tooMany, avgMs: n ? Math.round(r.msTotal / n) : 0 };
  }
  return {
    since: new Date(since).toISOString(),
    seconds: Math.round((now - since) / 1000),
    routes: byRoute,
    events: Object.fromEntries(EVENTS.map((e) => [e, events.get(e) ?? 0])),
  };
}

export function resetStats(): void {
  since = 0;
  routes.clear();
  events.clear();
}
