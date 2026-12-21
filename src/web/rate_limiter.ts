export interface RateLimitBucketConfig {
  windowMs: number;
  maxRequests: number;
}

export interface RateLimitDecision {
  allowed: boolean;
  remaining: number;
  resetAtMs: number;
  retryAfterSeconds: number;
}

interface CounterEntry {
  count: number;
  resetAtMs: number;
}

export class SlidingRateLimiter {
  private readonly buckets = new Map<string, CounterEntry>();
  private readonly defaultConfig: RateLimitBucketConfig;
  private readonly authConfig: RateLimitBucketConfig;
  private readonly maxKeys: number;
  private lastCleanupMs = Date.now();

  constructor(options: {
    defaultWindowMs?: number;
    defaultMaxRequests?: number;
    authWindowMs?: number;
    authMaxRequests?: number;
    maxKeys?: number;
  } = {}) {
    this.defaultConfig = {
      windowMs: options.defaultWindowMs ?? 60_000,
      maxRequests: options.defaultMaxRequests ?? 180,
    };
    this.authConfig = {
      windowMs: options.authWindowMs ?? 15 * 60_000,
      maxRequests: options.authMaxRequests ?? 25,
    };
    this.maxKeys = options.maxKeys ?? 5000;
  }

  public check(ip: string, routeKey: string, isAuthRoute = false): RateLimitDecision {
    const now = Date.now();
    this.maybeCleanup(now);

    const cfg = isAuthRoute ? this.authConfig : this.defaultConfig;
    const key = `${isAuthRoute ? 'auth' : 'api'}:${ip}:${routeKey}`;
    const existing = this.buckets.get(key);

    if (!existing || now >= existing.resetAtMs) {
      const resetAtMs = now + cfg.windowMs;
      this.buckets.set(key, { count: 1, resetAtMs });
      return {
        allowed: true,
        remaining: Math.max(0, cfg.maxRequests - 1),
        resetAtMs,
        retryAfterSeconds: 0,
      };
    }

    existing.count += 1;
    const allowed = existing.count <= cfg.maxRequests;
    const remaining = Math.max(0, cfg.maxRequests - existing.count);
    const retryAfterSeconds = allowed ? 0 : Math.max(1, Math.ceil((existing.resetAtMs - now) / 1000));

    return {
      allowed,
      remaining,
      resetAtMs: existing.resetAtMs,
      retryAfterSeconds,
    };
  }

  public reset(): void {
    this.buckets.clear();
  }

  private maybeCleanup(now: number): void {
    if (now - this.lastCleanupMs < 30_000 && this.buckets.size < this.maxKeys) return;
    this.lastCleanupMs = now;
    for (const [k, v] of this.buckets.entries()) {
      if (now >= v.resetAtMs) this.buckets.delete(k);
    }
    if (this.buckets.size > this.maxKeys) {
      const overflow = this.buckets.size - this.maxKeys;
      let removed = 0;
      for (const k of this.buckets.keys()) {
        this.buckets.delete(k);
        removed += 1;
        if (removed >= overflow) break;
      }
    }
  }
}

export function classifyRateLimitRoute(pathname: string): { routeKey: string; isAuth: boolean } {
  if (pathname === '/api/auth/login') return { routeKey: 'login', isAuth: true };
  if (pathname === '/api/auth/reset-password') return { routeKey: 'reset', isAuth: true };
  if (pathname === '/api/setup') return { routeKey: 'setup', isAuth: true };
  if (pathname.startsWith('/api/backup')) return { routeKey: 'backup', isAuth: true };
  if (pathname.startsWith('/api/jobs/') && pathname.endsWith('/stream')) {
    return { routeKey: 'sse', isAuth: false };
  }
  const group = pathname.split('/').slice(0, 4).join('/');
  return { routeKey: group, isAuth: false };
}

