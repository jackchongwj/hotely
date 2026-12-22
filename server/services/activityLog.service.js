// The audit middleware writes one activity_logs row per request. A controller
// calls this to replace the generic wording with a specific description.
export const logActivity = (req, action, description, entityType, entityId) => {
  req.auditDetail = { action, description, entityType, entityId };
};
