import { Router } from 'express';
import { badRequest, notFound } from '../../shared/errors.js';
import {
  abortClientSecureIntakeUpload,
  beginClientSecureIntakeBatch,
  clientSecureIntakeResponseHeaders,
  completeClientSecureIntakeUpload,
  loadClientSecureIntakePublicAggregate,
  verifyClientSecureIntakeIdentity,
} from './client-secure-document-intake.service.js';
import { parseIntakeToken } from './client-secure-document-intake.pure.js';

export const clientSecureIntakePublicRoutes = Router();

function applyIntakeHeaders(res: { setHeader: (name: string, value: string) => void }): void {
  for (const [name, value] of Object.entries(clientSecureIntakeResponseHeaders())) {
    res.setHeader(name, value);
  }
}

function tokenFromReq(req: { query: Record<string, unknown>; body?: Record<string, unknown> }): string {
  const token = parseIntakeToken(String(req.body?.token ?? req.query.t ?? ''));
  if (!token) throw notFound('Not found', 'INVALID_INTAKE');
  return token;
}

function sessionFromReq(req: { headers: Record<string, unknown> }): string | null {
  const raw = req.headers['x-client-intake-session'];
  const value = Array.isArray(raw) ? raw[0] : raw;
  return parseIntakeToken(typeof value === 'string' ? value : '');
}

clientSecureIntakePublicRoutes.get('/', async (req, res, next) => {
  try {
    applyIntakeHeaders(res);
    const token = tokenFromReq(req);
    const aggregate = await loadClientSecureIntakePublicAggregate({
      token,
      sessionToken: sessionFromReq(req),
    });
    if (aggregate.state === 'invalid') throw notFound('Not found', 'INVALID_INTAKE');
    res.json(aggregate);
  } catch (e) {
    next(e);
  }
});

clientSecureIntakePublicRoutes.post('/commands', async (req, res, next) => {
  try {
    applyIntakeHeaders(res);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const type = String(body.type ?? '').trim();
    const payload = (body.payload ?? {}) as Record<string, unknown>;
    const token = tokenFromReq({ query: req.query as Record<string, unknown>, body: { ...payload, token: payload.token ?? body.token } });
    const sessionToken = sessionFromReq(req);
    const sourceIp = typeof req.trustedClientIp === 'string' ? req.trustedClientIp : null;

    if (type === 'verify_identity') {
      const out = await verifyClientSecureIntakeIdentity({
        token,
        identity: String(payload.identity ?? ''),
        sourceIp,
      });
      res.json({ ...out.aggregate, session_token: out.session_token });
      return;
    }
    if (!sessionToken) throw badRequest('Upload session is required');
    if (type === 'begin_upload_batch') {
      const files = Array.isArray(payload.files) ? payload.files : [];
      const out = await beginClientSecureIntakeBatch({
        token,
        sessionToken,
        files: files.map((file) => {
          const row = (file ?? {}) as Record<string, unknown>;
          return {
            file_name: String(row.file_name ?? ''),
            declared_bytes: Number(row.declared_bytes),
            claimed_mime: row.claimed_mime != null ? String(row.claimed_mime) : null,
          };
        }),
        commentText: payload.comment_text != null ? String(payload.comment_text) : null,
      });
      res.json({ ...out.aggregate, uploads: out.items });
      return;
    }
    if (type === 'complete_upload') {
      const aggregate = await completeClientSecureIntakeUpload({
        token,
        sessionToken,
        uploadId: String(payload.upload_id ?? ''),
        claimedMime: payload.claimed_mime != null ? String(payload.claimed_mime) : null,
        sourceIp,
      });
      res.json(aggregate);
      return;
    }
    if (type === 'abort_upload') {
      const aggregate = await abortClientSecureIntakeUpload({
        token,
        sessionToken,
        uploadId: String(payload.upload_id ?? ''),
      });
      res.json(aggregate);
      return;
    }
    throw badRequest('Unknown command');
  } catch (e) {
    next(e);
  }
});
