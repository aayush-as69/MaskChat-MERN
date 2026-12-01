import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { User, MentorProfile, Notification, AuditLog, MentorApplication, MentorRecommendation } from '../models.js';
import { config } from '../config.js';
import { encryptDocument, decryptDocument } from '../idcrypto.js';
import { requireAuth, requireRole, blockDemo } from '../auth.js';
import { isObjectId, idStorageDir, qualifyingRecommendationCounts, qualifyingRecommendationCount, detectFileType, publicApplication, adminApplication } from '../helpers.js';

export function registerMentorApplicationsRoutes(app, ctx) {
  const { userLimiter, idUploadLimiter } = ctx;
  // Mentor applications: users register as students and can only gain mentor privileges after approval.
  app.post('/api/v1/mentor-applications', requireAuth, userLimiter, blockDemo, async (req, res, next) => {
    try {
      const input = z.object({
        pathway: z.enum(['senior', 'junior_exception']),
        skills: z.array(z.string().trim().min(1).max(60)).min(1).max(15),
        evidence: z.string().trim().max(2500).default(''),
        academicYear: z.number().int().min(1).max(8).optional(),
        cohortYear: z.number().int().min(2000).max(2100).optional()
      }).strict().parse(req.body);
      const existing = await MentorApplication.findOne({ applicant: req.user._id, status: { $nin: ['rejected', 'revoked'] } });
      if (existing) return res.status(409).json({ error: 'You already have an active mentor application.', application: publicApplication(existing) });
      if (config.REQUIRE_INSTITUTION_DOMAIN && !config.INSTITUTION_DOMAINS.some((domain) => String(req.user.email || '').endsWith(`@${domain}`))) {
        return res.status(403).json({ error: 'Your account must be verified against an approved institutional domain before applying.' });
      }
      const application = await MentorApplication.create({ applicant: req.user._id, institution: req.user.institution, ...input, cohortYear: input.cohortYear ?? req.user.cohortYear, status: 'identity_pending', identityStatus: 'missing' });
      await AuditLog.create({ actor: req.user._id, action: 'mentor_application.submitted', targetType: 'MentorApplication', targetId: String(application._id), metadata: { pathway: input.pathway } });
      res.status(201).json({ application: publicApplication(application) });
    } catch (err) { next(err); }
  });

  app.get('/api/v1/mentor-applications/me', requireAuth, userLimiter, async (req, res, next) => {
    try {
      const application = await MentorApplication.findOne({ applicant: req.user._id }).sort({ createdAt: -1 });
      if (!application) return res.json({ application: null, recommendations: [] });
      const recommendations = await MentorRecommendation.find({ application: application._id, status: 'active' }).populate('mentor', 'alias').select('decision rationale mentor createdAt');
      res.json({ application: publicApplication(application), recommendations: recommendations.map((r) => ({ decision: r.decision, rationale: r.rationale, mentorAlias: r.mentor?.alias || 'Verified mentor', createdAt: r.createdAt })) });
    } catch (err) { next(err); }
  });

  app.post('/api/v1/mentor-applications/:id/id', requireAuth, userLimiter, blockDemo, idUploadLimiter, express.raw({ type: () => true, limit: '5mb' }), async (req, res, next) => {
    try {
      if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid application ID' });
      const application = await MentorApplication.findOne({ _id: req.params.id, applicant: req.user._id }).select('+document.storageName');
      if (!application) return res.status(404).json({ error: 'Application not found' });
      if (['approved', 'suspended', 'revoked'].includes(application.status) || (application.identityStatus === 'verified' && application.status !== 'identity_pending')) return res.status(409).json({ error: 'This application cannot replace its identity document in the current state. Ask a reviewer to request changes if re-verification is needed.' });
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) return res.status(400).json({ error: 'Send one ID image or PDF as the request body (maximum 5 MB).' });
      const actualType = detectFileType(req.body);
      if (!actualType || !['image/jpeg', 'image/png', 'application/pdf'].includes(actualType)) return res.status(400).json({ error: 'Unsupported or invalid document. Use a genuine JPEG, PNG, or PDF file.' });
      const storageName = `${crypto.randomUUID()}.${actualType === 'image/jpeg' ? 'jpg' : actualType === 'image/png' ? 'png' : 'pdf'}`;
      const dir = idStorageDir();
      await fs.mkdir(dir, { recursive: true, mode: 0o700 });
      await fs.chmod(dir, 0o700).catch(() => {});
      await fs.writeFile(path.join(dir, storageName), encryptDocument(req.body), { flag: 'wx', mode: 0o600 });
      const oldName = application.document?.storageName;
      application.document = { storageName, mimeType: actualType, size: req.body.length, uploadedAt: new Date() };
      application.identityStatus = 'pending';
      application.status = 'identity_pending';
      await application.save();
      if (oldName) await fs.unlink(path.join(dir, path.basename(oldName))).catch(() => {});
      await AuditLog.create({ actor: req.user._id, action: 'mentor_application.id_uploaded', targetType: 'MentorApplication', targetId: String(application._id), metadata: { mimeType: actualType, size: req.body.length } });
      res.status(201).json({ application: publicApplication(application), message: 'Document received. An authorized reviewer must verify it before mentor privileges can be granted.' });
    } catch (err) {
      if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'The file exceeds the 5 MB limit.' });
      next(err);
    }
  });

  app.get('/api/v1/admin/mentor-applications', requireAuth, userLimiter, requireRole('admin', 'institution_admin'), async (req, res, next) => {
    try {
      const applicationFilter = req.query.includeApproved === 'true'
        ? { status: { $in: ['approved', 'suspended'] } }
        : { status: { $in: ['submitted', 'identity_pending', 'eligibility_review', 'recommendations_pending', 'assessment_pending'] } };
      if (req.user.role === 'institution_admin') applicationFilter.institution = req.user.institution;
      const applications = await MentorApplication.find(applicationFilter).select('+document.storageName').sort({ createdAt: 1 }).limit(200).populate('applicant', 'alias institution role createdAt');
      const counts = await qualifyingRecommendationCounts(applications);
      res.json({ applications: applications.map((a) => ({ ...adminApplication(a), applicant: a.applicant ? { id: String(a.applicant._id), alias: a.applicant.alias, institution: a.applicant.institution, role: a.applicant.role } : null, recommendationCount: counts.get(String(a._id)) || 0, documentAvailable: Boolean(a.document?.storageName) })) });
    } catch (err) { next(err); }
  });

  app.get('/api/v1/admin/mentor-applications/:id/document', requireAuth, userLimiter, requireRole('admin', 'institution_admin'), async (req, res, next) => {
    try {
      if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid application ID' });
      const documentFilter = { _id: req.params.id };
      if (req.user.role === 'institution_admin') documentFilter.institution = req.user.institution;
      const application = await MentorApplication.findOne(documentFilter).select('+document.storageName');
      if (!application?.document?.storageName) return res.status(404).json({ error: 'Verification document not found' });
      const fullPath = path.join(idStorageDir(), path.basename(application.document.storageName));
      const buffer = decryptDocument(await fs.readFile(fullPath));
      await AuditLog.create({ actor: req.user._id, action: 'mentor_application.document_viewed', targetType: 'MentorApplication', targetId: String(application._id), metadata: {} });
      res.set('Cache-Control', 'no-store, private');
      res.set({ 'Content-Disposition': 'attachment; filename="verification-document"', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox" });
      res.type(application.document.mimeType || 'application/octet-stream').send(buffer);
    } catch (err) { if (err?.code === 'ENOENT') return res.status(404).json({ error: 'Verification document not found' }); next(err); }
  });

  app.patch('/api/v1/admin/mentor-applications/:id/decision', requireAuth, userLimiter, requireRole('admin', 'institution_admin'), async (req, res, next) => {
    try {
      if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid application ID' });
      const input = z.object({ decision: z.enum(['verify_identity', 'request_changes', 'approve', 'reject', 'suspend', 'revoke']), notes: z.string().trim().max(1500).default('') }).strict().parse(req.body);
      const decisionFilter = { _id: req.params.id };
      if (req.user.role === 'institution_admin') decisionFilter.institution = req.user.institution;
      const application = await MentorApplication.findOne(decisionFilter).select('+document.storageName');
      if (!application) return res.status(404).json({ error: 'Application not found' });
      if (String(application.applicant) === String(req.user._id)) return res.status(403).json({ error: 'Reviewers cannot approve their own application.' });
      const allowedReviewStates = {
        verify_identity: ['submitted', 'identity_pending', 'eligibility_review', 'recommendations_pending', 'assessment_pending'],
        request_changes: ['submitted', 'identity_pending', 'eligibility_review', 'recommendations_pending', 'assessment_pending'],
        approve: ['eligibility_review', 'recommendations_pending', 'assessment_pending'],
        reject: ['submitted', 'identity_pending', 'eligibility_review', 'recommendations_pending', 'assessment_pending'],
        suspend: ['approved'],
        revoke: ['approved', 'suspended']
      };
      if (!allowedReviewStates[input.decision].includes(application.status)) {
        return res.status(409).json({ error: `Cannot apply '${input.decision}' while the application is '${application.status}'.` });
      }
      const rejectedDocumentStorageName = input.decision === 'reject' ? application.document?.storageName : null;
      if (input.decision === 'verify_identity') {
        if (!application.document?.storageName) return res.status(409).json({ error: 'An ID document must be uploaded before identity can be verified.' });
        application.identityStatus = 'verified'; application.status = application.pathway === 'junior_exception' ? 'recommendations_pending' : 'eligibility_review';
      } else if (input.decision === 'request_changes') { application.identityStatus = application.document?.storageName ? 'pending' : 'missing'; application.status = 'identity_pending'; }
      else if (input.decision === 'approve') {
        if (application.identityStatus !== 'verified') return res.status(409).json({ error: 'Identity must be verified before approval.' });
        if (application.pathway === 'senior') {
          const currentYear = new Date().getFullYear();
          const cohortEligible = Number.isInteger(application.cohortYear) && application.cohortYear < currentYear;
          const academicYearEligible = Number.isInteger(application.academicYear) && application.academicYear >= 2;
          if (!cohortEligible && !academicYearEligible) return res.status(409).json({ error: 'Senior eligibility is not established. Verify an earlier enrollment cohort or a current academic year of at least 2 before approval.' });
          if (Number.isInteger(application.cohortYear) && application.cohortYear >= currentYear) return res.status(409).json({ error: 'The recorded enrollment cohort does not meet the senior pathway. Review the application or route it through the junior exception process.' });
        }
        if (application.pathway === 'junior_exception') {
          const recs = await qualifyingRecommendationCount(application._id, application.institution);
          if (recs < 3) return res.status(409).json({ error: 'Junior applicants require three qualifying mentor recommendations.' });
        }
        application.status = 'approved'; application.approvedAt = new Date();
        await User.updateOne({ _id: application.applicant }, { $set: { role: 'mentor' } });
        await MentorProfile.findOneAndUpdate({ user: application.applicant }, { $setOnInsert: { user: application.applicant, expertise: application.skills, available: false } }, { upsert: true, new: true });
      } else if (input.decision === 'reject') { application.status = 'rejected'; application.identityStatus = application.identityStatus === 'verified' ? 'verified' : 'rejected'; application.document = undefined; }
      else if (input.decision === 'suspend') { application.status = 'suspended'; await MentorProfile.updateOne({ user: application.applicant }, { $set: { available: false } }); }
      else if (input.decision === 'revoke') { application.status = 'revoked'; application.revokedAt = new Date(); await MentorProfile.updateOne({ user: application.applicant }, { $set: { available: false } }); await User.updateOne({ _id: application.applicant }, { $set: { role: 'student' } }); }
      application.reviewer = req.user._id; application.reviewerNotes = input.notes; application.reviewedAt = new Date();
      await application.save();
      if (rejectedDocumentStorageName) await fs.unlink(path.join(idStorageDir(), path.basename(rejectedDocumentStorageName))).catch(() => {});
      await AuditLog.create({ actor: req.user._id, action: `mentor_application.${input.decision}`, targetType: 'MentorApplication', targetId: String(application._id), metadata: { pathway: application.pathway } });
      await Notification.create({ user: application.applicant, kind: 'mentor_application_update', message: `Your mentor application status is now ${application.status.replaceAll('_', ' ')}.` });
      res.json({ application: adminApplication(application) });
    } catch (err) { next(err); }
  });

  app.get('/api/v1/mentor-applications/recommendable', requireAuth, userLimiter, requireRole('mentor'), async (req, res, next) => {
    try {
      const profile = await MentorProfile.findOne({ user: req.user._id });
      const approved = await MentorApplication.exists({ applicant: req.user._id, status: 'approved' });
      if (!profile || !approved || profile.ratingAverage < config.JUNIOR_MENTOR_MIN_RATING || profile.ratingCount < config.JUNIOR_MENTOR_MIN_SESSIONS) return res.status(403).json({ error: `Only qualifying approved mentors can recommend applicants. Minimum policy: ${config.JUNIOR_MENTOR_MIN_RATING}/5 and ${config.JUNIOR_MENTOR_MIN_SESSIONS} rated sessions.` });
      const applications = await MentorApplication.find({ institution: req.user.institution, pathway: 'junior_exception', status: { $in: ['recommendations_pending', 'eligibility_review'] }, applicant: { $ne: req.user._id } }).sort({ createdAt: 1 }).limit(50).populate('applicant', 'alias institution');
      const already = await MentorRecommendation.find({ mentor: req.user._id, application: { $in: applications.map((a) => a._id) }, status: 'active' }).select('application decision');
      const byApplication = new Map(already.map((r) => [String(r.application), r.decision]));
      res.json({ applications: applications.map((a) => ({ id: String(a._id), pathway: a.pathway, skills: a.skills, evidence: a.evidence, status: a.status, createdAt: a.createdAt, applicantAlias: a.applicant?.alias || 'Student', previousDecision: byApplication.get(String(a._id)) || null })) });
    } catch (err) { next(err); }
  });

  app.post('/api/v1/mentor-applications/:id/recommendations', requireAuth, userLimiter, blockDemo, requireRole('mentor'), async (req, res, next) => {
    try {
      if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid application ID' });
      const input = z.object({ decision: z.enum(['recommend', 'decline']), rationale: z.string().trim().min(20).max(1200) }).strict().parse(req.body);
      const application = await MentorApplication.findById(req.params.id);
      if (!application || application.pathway !== 'junior_exception' || !['recommendations_pending', 'eligibility_review'].includes(application.status)) return res.status(404).json({ error: 'Eligible junior mentor application not found' });
      if (String(application.applicant) === String(req.user._id)) return res.status(403).json({ error: 'You cannot recommend yourself.' });
      const [profile, applicant] = await Promise.all([MentorProfile.findOne({ user: req.user._id }), User.findById(application.applicant)]);
      const mentorApproved = await MentorApplication.exists({ applicant: req.user._id, status: 'approved' });
      if (!profile || !mentorApproved || profile.ratingAverage < config.JUNIOR_MENTOR_MIN_RATING || profile.ratingCount < config.JUNIOR_MENTOR_MIN_SESSIONS) return res.status(403).json({ error: `Recommendations require an approved mentor with at least ${config.JUNIOR_MENTOR_MIN_RATING}/5 rating and ${config.JUNIOR_MENTOR_MIN_SESSIONS} rated sessions.` });
      if (!applicant || applicant.institution !== req.user.institution || application.institution !== req.user.institution) return res.status(403).json({ error: 'Recommendations are limited to the same institution.' });
      const recommendation = await MentorRecommendation.create({ application: application._id, applicant: application.applicant, mentor: req.user._id, institution: req.user.institution, ...input, mentorRatingAtSubmission: profile.ratingAverage });
      const count = await qualifyingRecommendationCount(application._id, application.institution);
      if (count >= 3) application.status = 'assessment_pending';
      await application.save();
      await AuditLog.create({ actor: req.user._id, action: 'mentor_application.recommendation_submitted', targetType: 'MentorApplication', targetId: String(application._id), metadata: { decision: input.decision } });
      res.status(201).json({ recommendation: { id: String(recommendation._id), decision: recommendation.decision }, qualifyingRecommendations: count });
    } catch (err) { next(err); }
  });

}
