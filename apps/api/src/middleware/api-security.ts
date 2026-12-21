import { createHash } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { config } from '../config.js';
import { classifyApiRequest, quotaForSecurityClass, requestExceedsClassSize } from '../shared/api-security.pure.js';
import { originPullSecretMatches, resolveEdgeTrustedIp, shouldRejectUnprotectedOrigin } from '../shared/trusted-proxy.pure.js';
import { shouldOverlapAuthSessionRateLimitWithGetUser } from '../shared/login-risk.pure.js';
import { classifyRateLimitStoreError } from './rate-limit.js';

export type SecurityRateLimitDecision = 'allow' | 'deny' | 'unavailable';

function sendSecurityRateLimitDecision(
  decision: SecurityRateLimitDecision,
  res: Response,
  next: NextFunction,
): void {
  if (decision === 'deny') {
    res.status(429).json({ code: 'TOO_MANY_REQUESTS', message: 'Too many requests. Please wait and try again later.' });
    return;
  }
  if (decision === 'unavailable') {
    res.status(503).json({ code: 'RATE_LIMIT_UNAVAILABLE', message: 'This action is temporarily unavailable' });
    return;
  }
  next();
}

async function consumeClassSecurityRateLimit(input: {
  securityClass: string;
  raw: string;
  windowMs: number;
  max: number;
  failClosed: boolean;
}): Promise<SecurityRateLimitDecision> {
  try {
    const { supabaseAdmin } = await import('../db/client.js');
    const rpc = await supabaseAdmin.rpc('consume_security_rate_bucket', {
      p_key: classBucketKey(input.securityClass, input.raw),
      p_window_seconds: Math.max(1, Math.ceil(input.windowMs / 1000)),
      p_max: input.max,
    });
    if (!rpc.error) {
      const row = (Array.isArray(rpc.data) ? rpc.data[0] : rpc.data) as { allowed?: boolean } | null;
      return row?.allowed === false ? 'deny' : 'allow';
    }
    if (classifyRateLimitStoreError(String(rpc.error.message ?? ''), rpc.error.code) === 'unavailable' && input.failClosed) {
      return 'unavailable';
    }
    return 'allow';
  } catch {
    return input.failClosed ? 'unavailable' : 'allow';
  }
}

function classBucketKey(securityClass: string, raw: string): string {
  return createHash('sha256').update(`api-sec:${securityClass}:${raw}`).digest('hex');
}

function contentLengthOf(req: Request): number | null {
  const raw = req.headers['content-length'];
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) return null;
  return Number(raw);
}

function requestPath(req: Request): string {
  return String(req.originalUrl ?? req.path ?? '').split('?')[0];
}

export function attachTrustedClientIp(req: Request): string | null {
  const originSecret = typeof req.headers['x-nodexpro-origin-secret'] === 'string' ? req.headers['x-nodexpro-origin-secret'] : '';
  const verified = originPullSecretMatches(originSecret, config.cloudflareOriginPullSecret);
  const forwarded = typeof req.headers['x-forwarded-for'] === 'string' ? req.headers['x-forwarded-for'] : null;
  const resolved = resolveEdgeTrustedIp({
    reqIp: typeof req.ip === 'string' ? req.ip : null,
    cfConnectingIp: typeof req.headers['cf-connecting-ip'] === 'string' ? req.headers['cf-connecting-ip'] : null,
    peerIp: req.socket?.remoteAddress ?? null,
    forwardedFor: forwarded,
    vercelForwardedFor: typeof req.headers['x-vercel-forwarded-for'] === 'string' ? req.headers['x-vercel-forwarded-for'] : null,
    vercelId: typeof req.headers['x-vercel-id'] === 'string' ? req.headers['x-vercel-id'] : null,
    realIp: typeof req.headers['x-real-ip'] === 'string' ? req.headers['x-real-ip'] : null,
    originPullVerified: verified,
  });
  req.trustedClientIp = resolved.ip;
  req.trustedClientIpDisplay = resolved.ip ? resolved.ip : 'Unknown';
  return resolved.ip;
}

export function apiSecurityMiddleware() {
  return async (req: Request, res: Response, next: NextFunction) => {
    const path = requestPath(req);
    const securityClass = classifyApiRequest(req.method, path);
    const quota = quotaForSecurityClass(securityClass);
    attachTrustedClientIp(req);

    if (
      shouldRejectUnprotectedOrigin({
        enabled: config.cloudflareOriginProtection,
        path,
        originPullConfigured: Boolean(config.cloudflareOriginPullSecret),
        originPullVerified: originPullSecretMatches(
          typeof req.headers['x-nodexpro-origin-secret'] === 'string' ? req.headers['x-nodexpro-origin-secret'] : '',
          config.cloudflareOriginPullSecret,
        ),
      })
    ) {
      return res.status(403).json({ code: 'ORIGIN_PROTECTED', message: 'Direct origin access is not allowed' });
    }

    if (requestExceedsClassSize(contentLengthOf(req), quota.maxBytes)) {
      return res.status(413).json({ code: 'PAYLOAD_TOO_LARGE', message: 'Request payload is too large' });
    }

    if (securityClass === 'health') return next();

    const raw = `${req.trustedClientIp ?? req.ip ?? 'unknown'}:${req.context?.user?.id ?? 'anon'}`;
    const authorization = req.headers.authorization;
    const hasBearerToken = typeof authorization === 'string' && authorization.startsWith('Bearer ');
    const decisionPromise = consumeClassSecurityRateLimit({
      securityClass,
      raw,
      windowMs: quota.windowMs,
      max: quota.max,
      failClosed: quota.failClosed,
    });
    if (shouldOverlapAuthSessionRateLimitWithGetUser(path, hasBearerToken)) {
      req.securityRateLimitDecision = decisionPromise;
      return next();
    }
    sendSecurityRateLimitDecision(await decisionPromise, res, next);
  };
}

declare module 'express-serve-static-core' {
  interface Request {
    trustedClientIp?: string | null;
    trustedClientIpDisplay?: string;
  }
}
