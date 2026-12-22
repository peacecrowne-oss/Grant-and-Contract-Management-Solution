// The API, one line per endpoint.
import { all } from './db.mjs';
import { AppError, PERMISSIONS, audit, userById, publicUser } from './core.mjs';
import { router, startSession, endSession } from './http.mjs';
import { listRoles, createRole, setRolePermissions, assignRole, listUsers, readAudit } from './admin.mjs';
import { DOCUMENT_TYPES, STATUSES, searchDocuments, createDocument, getDocument, visibleDocument } from './documents.mjs';
import { listWorkflows, defineWorkflow, startWorkflow, retryRouting, myReviews, decideReview } from './workflow.mjs';
import { createTask, reassignTask, updateTask, myTasks } from './tasks.mjs';
import { generateDocument, editAreas, modifyDocument, documentHistory, readVersion, TEMPLATES } from './generate.mjs';
import { listSegments, createSegment, assignSegment, getFieldRules, setFieldRules, viewExternalStatuses, setExternalStatuses } from './security.mjs';
import { inbox, markRead, sendCustomMessage, retryDelivery, deliveryReport } from './notify.mjs';
import { routeForSignature, mySignatures, signOrDecline, documentSignatures } from './signatures.mjs';
import { listApplications, getApplication, saveApplication, setBudget, uploadAttachment, submitApplication, addNote, editNote, MAX_UPLOAD } from './applications.mjs';
import { listAgreements, getAgreement, createAgreement, proposeAmendment, decideAmendment } from './agreements.mjs';
import { reportMeta, runReport, listReports, saveReport, updateReport, runSavedReport, exportReport, exportSavedReport } from './reports.mjs';
import { getDashboard, customizeDashboard } from './dashboards.mjs';
import { generateInsights } from './insights.mjs';
import { listProposals, getProposal, proposeEnhancement, decideEnhancement, applyEnhancement, listFields } from './enhancements.mjs';
import { listDeadlines, setDeadline, documentRequirements, attachToDocument, runMissingDocumentAlerts } from './deadlines.mjs';
import { requestPayment, listPayments, viewPayment, submitPayment, syncPayments, generateInvoice, exportInvoice, ledger } from './payments.mjs';

export function buildRoutes({ devSignIn = true, gw } = {}) {
  const r = router();
  const me = ({ db, user }) => publicUser(db, user);

  r.add('GET', '/api/health', () => ({ ok: true }), { public: true });
  // Development sign-in: pick a seeded person. Replace with TxDOT single sign-on before real use.
  r.add('GET', '/api/session/people', ({ db }) => {
    if (!devSignIn) throw new AppError(404, 'not_found', 'No such endpoint');
    return listUsers(db).map((u) => ({ id: u.id, name: u.name, role: u.role, is_external: u.is_external }));
  }, { public: true });
  r.add('POST', '/api/session', ({ db, body }) => {
    if (!devSignIn) throw new AppError(404, 'not_found', 'No such endpoint');
    const u = typeof body.user_id === 'string' && userById(db, body.user_id);
    if (!u) throw new AppError(422, 'invalid', 'Unknown person');
    audit(db, { actor: u, action: 'session.signin', detail: { method: 'development' } });
    return { __status: 200, __headers: { 'Set-Cookie': startSession(db, u.id) }, __body: publicUser(db, u) };
  }, { public: true });
  r.add('DELETE', '/api/session', ({ db, req, user }) => {
    audit(db, { actor: user, action: 'session.signout' });
    return { __status: 200, __headers: { 'Set-Cookie': endSession(db, req) }, __body: { ok: true } };
  });
  r.add('GET', '/api/me', me);
  r.add('GET', '/api/meta', ({ db }) => ({
    document_types: DOCUMENT_TYPES, statuses: STATUSES, permissions: PERMISSIONS, templates: TEMPLATES,
    org_segments: all(db, 'SELECT * FROM org_segment ORDER BY name'),
    people: listUsers(db).map((u) => ({ id: u.id, name: u.name, role: u.role, role_id: u.role_id, is_external: u.is_external, org_segment_id: u.org_segment_id })),
  }));

  r.add('GET', '/api/documents', ({ db, user, query }) => searchDocuments(db, user, query));
  r.add('POST', '/api/documents', ({ db, user, body }) => createDocument(db, user, body));
  r.add('GET', '/api/documents/:id', ({ db, user, params }) => getDocument(db, user, params.id));
  r.add('POST', '/api/documents/:id/start', ({ db, user, params }) => ({ __status: 200, __body: startWorkflow(db, user, params.id) }));
  r.add('POST', '/api/documents/:id/advance', ({ db, user, params }) => ({ __status: 200, __body: retryRouting(db, user, params.id) }));
  r.add('POST', '/api/documents/:id/generate', ({ db, user, params, body }) => generateDocument(db, user, params.id, body));
  // Edit the content areas of a generated document (STORY-006); each save is a new version.
  // Modification and version history (STORY-021): every change is a version, with what changed.
  r.add('PATCH', '/api/documents/:id', ({ db, user, params, body }) => modifyDocument(db, user, params.id, body));
  r.add('GET', '/api/documents/:id/history', ({ db, user, params }) => documentHistory(db, user, params.id));
  r.add('PATCH', '/api/documents/:id/areas', ({ db, user, params, body }) => editAreas(db, user, params.id, body));
  r.add('GET', '/api/documents/:id/versions/:no', ({ db, user, params }) => readVersion(db, user, params.id, params.no));
  r.add('POST', '/api/documents/:id/tasks', ({ db, user, params, body }) => createTask(db, user, params.id, body));

  r.add('POST', '/api/documents/:id/signatures', ({ db, user, params, body }) => routeForSignature(db, gw, user, params.id, body));
  r.add('GET', '/api/documents/:id/signatures', ({ db, user, params }) => { visibleDocument(db, user, params.id); return documentSignatures(db, params.id); });
  r.add('GET', '/api/signatures/mine', ({ db, user }) => mySignatures(db, user));
  r.add('POST', '/api/signatures/:id/decision', async ({ db, user, params, body }) => ({ __status: 200, __body: await signOrDecline(db, gw, user, params.id, body) }));

  // Application forms (STORY-007): save, resume and submit. Submission needs a budget summary
  // and the required supporting documents, so those two routes are wired here as well.
  r.add('GET', '/api/applications', ({ db, user, query }) => listApplications(db, user, query));
  r.add('POST', '/api/applications', ({ db, user, body }) => saveApplication(db, user, null, body));
  r.add('GET', '/api/applications/:id', ({ db, user, params }) => getApplication(db, user, params.id));
  r.add('PUT', '/api/applications/:id', ({ db, user, params, body }) => saveApplication(db, user, params.id, body));
  r.add('PUT', '/api/applications/:id/budget', ({ db, user, params, body }) => setBudget(db, user, params.id, body));
  // Supporting documents (STORY-016). The file travels as base64, a third larger than the file, so the
  // body limit sits just above that: a slightly oversized file still reaches the size check and its clear message.
  r.add('POST', '/api/applications/:id/attachments', ({ db, user, params, body }) => uploadAttachment(db, user, params.id, body), { maxBody: Math.ceil(MAX_UPLOAD * 4 / 3) + 1024 * 1024 });
  r.add('GET', '/api/applications/:id/attachments', ({ db, user, params }) => getApplication(db, user, params.id).attachments);
  r.add('POST', '/api/applications/:id/submit', ({ db, user, params, body }) => ({ __status: 200, __body: submitApplication(db, user, params.id, body) }));
  // Collaboration notes (STORY-008): shown on the application to everyone who can open it.
  r.add('POST', '/api/applications/:id/notes', ({ db, user, params, body }) => addNote(db, user, params.id, body));
  r.add('PATCH', '/api/notes/:id', ({ db, user, params, body }) => editNote(db, user, params.id, body));

  // Agreements and amendments (STORY-017): proposed against a revision, decided by someone else.
  r.add('GET', '/api/agreements', ({ db, user }) => listAgreements(db, user));
  r.add('POST', '/api/agreements', ({ db, user, body }) => createAgreement(db, user, body));
  r.add('GET', '/api/agreements/:id', ({ db, user, params }) => getAgreement(db, user, params.id));
  r.add('POST', '/api/agreements/:id/amendments', ({ db, user, params, body }) => proposeAmendment(db, user, params.id, body));
  r.add('POST', '/api/amendments/:id/decision', ({ db, user, params, body }) => ({ __status: 200, __body: decideAmendment(db, user, params.id, body) }));

  // Payment requests sent to PeopleSoft through MuleSoft (STORY-012). Approval is by a finance
  // officer other than the requester; every send carries the request's idempotency key.
  r.add('POST', '/api/payments', ({ db, user, body }) => requestPayment(db, user, body));
  r.add('GET', '/api/payments', ({ db, user, query }) => listPayments(db, user, query));
  r.add('POST', '/api/payments/sync', async ({ db, user }) => ({ __status: 200, __body: await syncPayments(db, gw, user) }));
  r.add('GET', '/api/payments/:id', ({ db, user, params }) => viewPayment(db, user, params.id));
  r.add('POST', '/api/payments/:id/submit', async ({ db, user, params, body }) => ({ __status: 200, __body: await submitPayment(db, gw, user, params.id, body) }));

  // Tracking (STORY-024): every payment, reimbursement and refund on an agreement, with what remains.
  r.add('GET', '/api/agreements/:id/ledger', ({ db, user, params }) => ledger(db, user, params.id));

  // Invoices (STORY-018): generated from a payment's billing information, exported as PDF, CSV or JSON.
  r.add('POST', '/api/payments/:id/invoice', ({ db, user, params, body }) => generateInvoice(db, user, params.id, body));
  r.add('GET', '/api/invoices/:id/export', ({ db, user, params, query }) => ({ __file: exportInvoice(db, user, params.id, query.format) }));

  // Time frames for required documents (STORY-022), enforced when a document is sent for review.
  r.add('GET', '/api/deadlines', ({ db, user }) => listDeadlines(db, user));
  r.add('POST', '/api/deadlines', ({ db, user, body }) => setDeadline(db, user, null, body));
  r.add('PUT', '/api/deadlines/:id', ({ db, user, params, body }) => setDeadline(db, user, params.id, body));
  r.add('GET', '/api/documents/:id/requirements', ({ db, user, params }) => documentRequirements(db, user, params.id));
  r.add('POST', '/api/documents/:id/attachments', ({ db, user, params, body }) => attachToDocument(db, user, params.id, body), { maxBody: Math.ceil(MAX_UPLOAD * 4 / 3) + 1024 * 1024 });
  // Missing-document alerts (STORY-023): run hourly by the server; this runs them now.
  r.add('POST', '/api/deadlines/alerts', ({ db, user }) => ({ __status: 200, __body: runMissingDocumentAlerts(db, user) }));

  // Role-based dashboard (STORY-011): widgets for the role's work; layout is the person's own.
  r.add('GET', '/api/dashboard', ({ db, user }) => getDashboard(db, user));
  r.add('PUT', '/api/dashboard', ({ db, user, body }) => customizeDashboard(db, user, body));
  // Real-time insights (STORY-025): live figures and chart series, with a warning when data is out of date.
  r.add('GET', '/api/insights', ({ db, user }) => generateInsights(db, gw, user));
  r.add('POST', '/api/insights/refresh', async ({ db, user }) => ({ __status: 200, __body: await generateInsights(db, gw, user, { refresh: true }) }));

  // Dynamic reporting (STORY-010): build a query from named parts, run it, save and customize it.
  r.add('GET', '/api/reports/meta', ({ db, user }) => reportMeta(db, user));
  r.add('POST', '/api/reports/run', ({ db, user, body }) => ({ __status: 200, __body: runReport(db, user, body) }));
  r.add('GET', '/api/reports', ({ db, user }) => listReports(db, user));
  r.add('POST', '/api/reports', ({ db, user, body }) => saveReport(db, user, body));
  r.add('PUT', '/api/reports/:id', ({ db, user, params, body }) => updateReport(db, user, params.id, body));
  r.add('POST', '/api/reports/:id/run', ({ db, user, params }) => ({ __status: 200, __body: runSavedReport(db, user, params.id) }));
  // Future enhancements (STORY-027): propose, check, decide, then apply field and form changes at runtime.
  r.add('GET', '/api/enhancements', ({ db, user }) => listProposals(db, user));
  r.add('POST', '/api/enhancements', ({ db, user, body }) => proposeEnhancement(db, user, body));
  r.add('GET', '/api/enhancements/:id', ({ db, user, params }) => getProposal(db, user, params.id));
  r.add('POST', '/api/enhancements/:id/decision', ({ db, user, params, body }) => ({ __status: 200, __body: decideEnhancement(db, user, params.id, body) }));
  r.add('POST', '/api/enhancements/:id/apply', ({ db, user, params }) => ({ __status: 200, __body: applyEnhancement(db, user, params.id) }));
  r.add('GET', '/api/fields', ({ db, user }) => listFields(db, user));
  // Custom report export (STORY-026): csv, xlsx, json or pdf, sent as a download with its SHA-256.
  r.add('POST', '/api/reports/export', ({ db, user, body }) => ({ __file: exportReport(db, user, body) }));
  r.add('GET', '/api/reports/:id/export', ({ db, user, params, query }) => ({ __file: exportSavedReport(db, user, params.id, query.format) }));

  r.add('GET', '/api/workflows', ({ db, user }) => listWorkflows(db, user));
  r.add('POST', '/api/workflows', ({ db, user, body }) => defineWorkflow(db, user, body));
  r.add('GET', '/api/reviews/mine', ({ db, user }) => myReviews(db, user));
  r.add('POST', '/api/reviews/:id/decision', ({ db, user, params, body }) => ({ __status: 200, __body: decideReview(db, user, params.id, body) }));

  r.add('GET', '/api/tasks/mine', ({ db, user }) => myTasks(db, user));
  r.add('PATCH', '/api/tasks/:id', ({ db, user, params, body }) => updateTask(db, user, params.id, body));
  r.add('POST', '/api/tasks/:id/assign', ({ db, user, params, body }) => ({ __status: 200, __body: reassignTask(db, user, params.id, body) }));

  r.add('GET', '/api/messages', ({ db, user }) => inbox(db, user));
  // Communication tool (STORY-009): alerts, notifications and mass email, in-app and by email.
  r.add('POST', '/api/messages', async ({ db, user, body }) => sendCustomMessage(db, gw, user, body));
  r.add('GET', '/api/messages/report', ({ db, user }) => deliveryReport(db, user));
  r.add('POST', '/api/messages/deliver', async ({ db, user }) => ({ __status: 200, __body: await retryDelivery(db, gw, user) }));
  r.add('POST', '/api/messages/:id/read', ({ db, user, params }) => ({ __status: 200, __body: markRead(db, user, params.id) }));

  r.add('GET', '/api/roles', ({ db, user }) => listRoles(db, user));
  r.add('POST', '/api/roles', ({ db, user, body }) => createRole(db, user, body));
  r.add('PUT', '/api/roles/:id/permissions', ({ db, user, params, body }) => setRolePermissions(db, user, params.id, body));
  r.add('PUT', '/api/users/:id/role', ({ db, user, params, body }) => assignRole(db, user, params.id, body));
  // Security configuration: structure (STORY-013), field-level permissions (STORY-019),
  // statuses external users see (STORY-020). Each change is audited with the administrator.
  r.add('GET', '/api/segments', ({ db }) => listSegments(db));
  r.add('POST', '/api/segments', ({ db, user, body }) => createSegment(db, user, body));
  r.add('PUT', '/api/users/:id/segment', ({ db, user, params, body }) => assignSegment(db, user, params.id, body));
  r.add('GET', '/api/roles/:id/fields', ({ db, user, params }) => getFieldRules(db, user, params.id));
  r.add('PUT', '/api/roles/:id/fields', ({ db, user, params, body }) => setFieldRules(db, user, params.id, body));
  r.add('GET', '/api/security/external-statuses', ({ db, user }) => viewExternalStatuses(db, user));
  r.add('PUT', '/api/security/external-statuses', ({ db, user, body }) => setExternalStatuses(db, user, body));
  r.add('GET', '/api/audit', ({ db, user, query }) => readAudit(db, user, query));
  return r;
}
