(function (root) {
  "use strict";
  // DEV-POSTING: additive compatibility helpers; no Firestore writes.
  const ID = /^[A-Za-z0-9_-]{1,128}$/;
  function staffIdsOf(record) {
    const primary = record?.staffId;
    const ids = Object.hasOwn(record || {}, "staffIds") ? record.staffIds : [primary];
    if (!Array.isArray(ids) || !ids.length || ids.length > 8 || ids.some(id => typeof id !== "string" || !ID.test(id)) ||
        new Set(ids).size !== ids.length || ids[0] !== primary) {
      throw new Error("INVALID_POSTING_STAFF_IDS");
    }
    return ids.slice();
  }
  function validateStaffSelection(record, activeStaff) {
    const ids = staffIdsOf(record);
    if (!Array.isArray(activeStaff)) throw new Error("POSTING_STAFF_MASTER_NOT_READY");
    const active = new Set(activeStaff.filter(s => s && s.active === true).map(s => s.staffId || s.id));
    if (ids.some(id => !active.has(id))) throw new Error("POSTING_STAFF_INACTIVE");
    return ids;
  }
  // Reassign a lead without resurrecting previously unchecked collaborators.
  function reassignLead(oldLead, newLead, checkedIds) {
    if (!Array.isArray(checkedIds) || typeof newLead !== "string" || !ID.test(newLead)) {
      throw new Error("INVALID_POSTING_STAFF_IDS");
    }
    const selected = [newLead, ...checkedIds, oldLead].filter(
      (id, index, array) => id && id !== newLead && array.indexOf(id) === index
    );
    const ids=[newLead,...selected.filter(id=>id!==newLead)];
    staffIdsOf({staffId:newLead, staffIds:ids});
    return ids;
  }
  function effectiveStaffIds(record) {
    // Legacy rows have only staffId; historical records are never rewritten.
    return staffIdsOf(record);
  }
  const api = Object.freeze({staffIdsOf, validateStaffSelection, effectiveStaffIds, reassignLead});
  root.SeedStudioPostingStaffSelection = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
