import type { IncomingMessage, ServerResponse } from 'node:http';

export interface SecurityHeadersConfig {
  allowedOrigins: string[];
  allowDataImages?: boolean;
  isHttps?: boolean;
}

export function parseAllowedOrigins(envValue = process.env.CODEGRAPH_ALLOWED_ORIGINS ?? ''): string[] {
  return envValue
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && s !== '*');
}

export function buildContentSecurityPolicy(allowDataImages = true): string {
  const imgSrc = allowDataImages ? "img-src 'self' data: blob:" : "img-src 'self' blob:";
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    imgSrc,
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
    "form-action 'self'",
  ].join('; ');
}

export function applySecurityHeaders(
  req: IncomingMessage,
  res: ServerResponse,
  config?: Partial<SecurityHeadersConfig>,
): void {
  const csp = buildContentSecurityPolicy(config?.allowDataImages ?? true);
  res.setHeader('Content-Security-Policy', csp);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');

  if (config?.isHttps) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }

  const origin = req.headers.origin;
  if (typeof origin === 'string' && origin.length > 0) {
    const allowed = config?.allowedOrigins ?? parseAllowedOrigins();
    const hostHeader = req.headers.host ?? '';
    const sameOriginHttp = `http://${hostHeader}`;
    const sameOriginHttps = `https://${hostHeader}`;
    if (origin === sameOriginHttp || origin === sameOriginHttps || allowed.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
    }
  }
}

export function isRequestHttps(req: IncomingMessage): boolean {
  const proto = req.headers['x-forwarded-proto'];
  if (typeof proto === 'string' && proto.split(',')[0].trim().toLowerCase() === 'https') {
    return true;
  }
  const socket = req.socket as { encrypted?: boolean } | undefined;
  return Boolean(socket?.encrypted);
}

export function handleCorsPreflight(
  req: IncomingMessage,
  res: ServerResponse,
  allowedOrigins: string[],
): boolean {
  if (req.method !== 'OPTIONS') return false;
  applySecurityHeaders(req, res, { allowedOrigins, isHttps: isRequestHttps(req) });
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Request-Id');
  res.writeHead(204);
  res.end();
  return true;
}

export function getClientIp(req: IncomingMessage): string {
  const remote = req.socket?.remoteAddress ?? '127.0.0.1';
  return remote.replace(/^::ffff:/, '');
}

