import crypto from 'node:crypto';
import { config } from '../config.js';
import { z } from 'zod';
import { User, Session, Report, AuditLog, MentorApplication, MatchRequest, OperationalIncident } from '../models.js';
import { requireAuth, requireRole } from '../auth.js';
import { snapshot as metricsSnapshot, evaluateAlerts, incrementMetric, prometheusText } from '../observability.js';

export function registerOpsRoutes(app, ctx) {
  // Scraper endpoint: bearer METRICS_TOKEN only (never exposed without it).
  app.get('/api/v1/metrics', (req, res) => {
    const token = config.METRICS_TOKEN;
    const given = String(req.headers.authorization || '').replace(/^Bearer /, '');
    const a = Buffer.from(given); const b = Buffer.from(token || '');
    if (!token || a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.status(404).end();
    res.type('text/plain; version=0.0.4').send(prometheusText());
  });
  const { userLimiter } = ctx;
  // Operational monitoring and incident management are restricted to platform admins.
  app.get('/api/v1/admin/ops/metrics', requireAuth, userLimiter, requireRole('admin'), async (_req, res) => { res.set('Cache-Control', 'no-store').json({ metrics: metricsSnapshot() }); });
  app.get('/api/v1/admin/ops/alerts', requireAuth, userLimiter, requireRole('admin'), async (_req, res, next) => {
    try {
      const metrics = metricsSnapshot(); const alerts = evaluateAlerts(metrics);
      const openIncidents = await OperationalIncident.countDocuments({ state: { $ne: 'resolved' } });
      res.set('Cache-Control', 'no-store').json({ alerts, openIncidents, checkedAt: new Date().toISOString() });
    } catch (err) { next(err); }
  });
  app.get('/api/v1/admin/ops/incidents', requireAuth, userLimiter, requireRole('admin'), async (req, res, next) => {
    try { const filter = req.query.state && ['open', 'contained', 'resolved'].includes(req.query.state) ? { state: req.query.state } : {}; const incidents = await OperationalIncident.find(filter).sort({ createdAt: -1 }).limit(200).populate('createdBy updatedBy', 'alias role'); res.json({ incidents }); } catch (err) { next(err); }
  });
  app.post('/api/v1/admin/ops/incidents', requireAuth, userLimiter, requireRole('admin'), async (req, res, next) => {
    try { const input = z.object({ severity: z.enum(['low', 'medium', 'high', 'critical']).default('medium'), summary: z.string().trim().min(5).max(500), category: z.string().trim().max(80).default('operational'), institution: z.string().trim().max(120).optional(), actionTaken: z.string().trim().max(1000).default('') }).strict().parse(req.body); const incident = await OperationalIncident.create({ ...input, createdBy: req.user._id }); await AuditLog.create({ actor: req.user._id, action: 'ops.incident_created', targetType: 'OperationalIncident', targetId: String(incident._id), metadata: { severity: incident.severity, category: incident.category } }); incrementMetric('ops_incidents_created'); res.status(201).json({ incident }); } catch (err) { next(err); }
  });
  app.patch('/api/v1/admin/ops/incidents/:id', requireAuth, userLimiter, requireRole('admin'), async (req, res, next) => {
    try { const input = z.object({ state: z.enum(['open', 'contained', 'resolved']), severity: z.enum(['low', 'medium', 'high', 'critical']).optional(), actionTaken: z.string().trim().max(1000).optional() }).strict().parse(req.body); const incident = await OperationalIncident.findById(req.params.id); if (!incident) return res.status(404).json({ error: 'Incident not found.' }); const allowed = { open: ['open', 'contained', 'resolved'], contained: ['contained', 'resolved'], resolved: ['resolved'] }; if (!allowed[incident.state].includes(input.state)) return res.status(409).json({ error: 'Invalid incident state transition.' }); incident.state = input.state; if (input.severity) incident.severity = input.severity; if (input.actionTaken !== undefined) incident.actionTaken = input.actionTaken; incident.updatedBy = req.user._id; if (input.state === 'resolved') incident.resolvedAt = new Date(); await incident.save(); await AuditLog.create({ actor: req.user._id, action: 'ops.incident_updated', targetType: 'OperationalIncident', targetId: String(incident._id), metadata: { state: incident.state, severity: incident.severity } }); res.json({ incident }); } catch (err) { next(err); }
  });
  app.get('/api/v1/admin/ops/pilot-readiness', requireAuth, userLimiter, requireRole('admin'), async (_req, res, next) => {
    try { const [users, approvedMentors, openReports, openIncidents, queuedMatches, groupSessions] = await Promise.all([User.countDocuments({ isBanned: false }), MentorApplication.countDocuments({ status: 'approved' }), Report.countDocuments({ status: { $in: ['open', 'reviewing'] } }), OperationalIncident.countDocuments({ state: { $ne: 'resolved' } }), MatchRequest.countDocuments({ status: 'queued' }), Session.countDocuments({ format: 'group', status: { $in: ['accepted', 'active'] } })]); const alerts = evaluateAlerts(metricsSnapshot()); const gates = { databaseConnected: User.db.readyState === 1, activeUsers: users > 0, approvedMentors: approvedMentors > 0, noCriticalIncidents: await OperationalIncident.countDocuments({ severity: 'critical', state: { $ne: 'resolved' } }) === 0, noActiveOperationalAlerts: alerts.length === 0 }; res.json({ status: Object.values(gates).every(Boolean) ? 'ready_for_review' : 'hold', gates, counts: { users, approvedMentors, openReports, openIncidents, queuedMatches, groupSessions }, alerts, checkedAt: new Date().toISOString() }); } catch (err) { next(err); }
  });

}
