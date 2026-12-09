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

  if (typeof module === "object" && module.exports) {
    const fs = require("fs");
    const path = require("path");
    const seedPath = path.join(__dirname, "data", "seed_data.json");
    module.exports = JSON.parse(fs.readFileSync(seedPath, "utf8"));
  } else {
    root.VENTURE_SEED = EMPTY_SEED_SHELL;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
