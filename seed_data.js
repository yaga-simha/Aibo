// @ts-check
/** @param {any} root */
(function (root) {
  "use strict";

  const EMPTY_SEED_SHELL = {
    schemaVersion: 4,
    createdAt: null,
    activeLockCandidateId: null,
    candidates: [],
    ecosystemEntities: [],
    entities: [],
    buyers: [],
    experiments: [],
    ledger: [],
    ideaNotes: [],
    weeklyRetros: [],
    beliefUpdates: [],
    focusLog: {
      knowledgeHrs: 0,
      validationHrs: 0,
      entries: []
    }
  };

  if (typeof module === "object" && module.exports && typeof require === "function") {
    const nodeFs = require("fs");
    const nodePath = require("path");
    const seedPath = nodePath.join(__dirname, "data", "seed_data.json");
    module.exports = JSON.parse(nodeFs.readFileSync(seedPath, "utf8"));
  } else {
    root.VENTURE_SEED = EMPTY_SEED_SHELL;
  }
})(typeof globalThis !== "undefined" ? globalThis : /** @type {any} */ (this));
