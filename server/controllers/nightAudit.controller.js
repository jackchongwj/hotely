import { logActivity } from '../services/activityLog.service.js';
import { AuditError, auditHistory, previewAudit, runAudit } from '../services/nightAudit.service.js';
import { getBusinessDate } from '../services/businessDate.service.js';
import { toClient } from '../utils/serialize.js';

const fail = (res, err) => res.status(err instanceof AuditError ? err.status : 500).json({ message: err.message });

export const getAuditPreview = async (req, res) => {
  try {
    res.json(await previewAudit());
  } catch (err) {
    fail(res, err);
  }
};

export const getAuditHistory = async (req, res) => {
  try {
    res.json({ runs: toClient(await auditHistory()) });
  } catch (err) {
    fail(res, err);
  }
};

export const postAuditRun = async (req, res) => {
  try {
    const noShowIds = req.body?.noShowIds ?? [];
    if (!Array.isArray(noShowIds) || noShowIds.some((id) => typeof id !== 'string')) return res.status(400).json({ message: 'noShowIds must be a list of reservation ids.' });
    const run = await runAudit({ mode: 'manual', runById: req.user?.id ?? null, noShowIds });
    logActivity(req, 'night_audit', `Night audit closed ${run.businessDate}`, 'audit', run.id);
    res.json({ run: toClient(run), businessDate: await getBusinessDate() });
  } catch (err) {
    fail(res, err);
  }
};
