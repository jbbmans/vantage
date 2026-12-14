import { Router, type Response } from 'express';
import { wrap } from '../lib/http.ts';
import { notFound } from '../lib/errors.ts';
import { requireAuth } from '../auth/middleware.ts';
import { scopeFor } from '../authz/scope.ts';
import { isOrgMember } from '../services/organizations.ts';
import { markImage } from '../services/branding.ts';
import { MARK_TYPE } from '../../shared/branding.ts';

/**
 * The uploaded marks (ADR-0078), served as images and nothing else: a PNG checked when it was kept, never read as
 * another type, never run as a page, and named by its version, so a page that names the new one asks for it.
 */
export const brandRouter = Router();

function sendMark(res: Response, mark: { image: Buffer; version: string }) {
  res.set({
    'Content-Type': MARK_TYPE,
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'Content-Disposition': 'inline; filename="mark.png"',
    'Cache-Control': 'private, max-age=300',
    ETag: `"${mark.version}"`,
  });
  res.send(mark.image);
}

// The service's mark is on the sign-in page, so anyone may read it.
brandRouter.get('/mark', wrap((req, res) => {
  const mark = markImage(req.ctx, { scope: 'platform' });
  if (!mark) throw notFound('No mark is set.');
  sendMark(res, mark);
}));

// A Unit Instance's mark: for its members, the people who hold a role in it, and Vantage staff, who see its name.
brandRouter.get('/mark/:orgId', requireAuth, wrap((req, res) => {
  const orgId = String(req.params.orgId);
  const reader = Boolean(scopeFor(req.ctx, req.user, req).orgs[orgId]) || isOrgMember(req.ctx, orgId, req.user.id) || req.user.platformPermissions.includes('platform.view');
  const mark = reader ? markImage(req.ctx, { scope: 'org', orgId }) : null;
  if (!mark) throw notFound('No mark is set.');
  sendMark(res, mark);
}));
