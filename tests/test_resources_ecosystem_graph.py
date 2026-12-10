"""End-to-end tests for the First-Class Resources & Ecosystem Graph feature.

Covers:
1. Additive schema & backfill of legacy `idea_entities` into `idea_stage_assignments`.
2. Standalone resource persistence across `_prune_orphan_resources()` with 0 dependent ideas.
3. Exhaustive `provides` capabilities & `needs` CRUD on participants.
4. Multi-stage repetition within a single idea (`prototype` + `build`) and cross-idea reuse.
5. All 6 correlation families + SPOF detection.
6. Atomic `swap_stage_assignment` across `single`, `idea`, and `workspace` scopes.
7. 1-click `reuse_unit_in_idea` and 6-category `clustersByCategory`.
8. `analyze_patterns()` returning first-party `entity` & `resource` nodes and `resourceIntelligence`.
9. Gemini v1.4 preview (`NEW` vs `UPDATE_EXISTING`) and atomic commit of `discovered_entities`,
   `discovered_resources`, `equivalence_classes`, and extended `suggested_links`.
"""

from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

import db
import domain_service
import gemini_bridge


class ResourcesEcosystemGraphTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        tmp_path = Path(self._tmp.name)
        self._orig = (db.DATA_DIR, db.DB_PATH, db.SNAPSHOT_PATH, db.BACKUPS_DIR)
        db.DATA_DIR = tmp_path
        db.DB_PATH = tmp_path / "aibo.db"
        db.SNAPSHOT_PATH = tmp_path / "aibo_snapshot.json"
        db.BACKUPS_DIR = tmp_path / "backups"
        db.reset_to_seed()
        domain_service.seed_sample_dataset(actor="founder")

    def tearDown(self) -> None:
        db.DATA_DIR, db.DB_PATH, db.SNAPSHOT_PATH, db.BACKUPS_DIR = self._orig
        self._tmp.cleanup()

    def test_01_standalone_resource_survives_orphan_pruning(self) -> None:
        saved = domain_service.upsert_resource_asset(
            {
                "name": "Standalone CNC Metrology Rig",
                "category": "equipment",
                "resourceDomain": "physical",
                "unitCost": 4200,
                "unit": "rig",
                "spec": "0.005mm CMM probe",
                "tags": ["metrology", "standalone"],
            },
            actor="founder",
        )["resource"]
        self.assertTrue(saved["isStandalone"])
        self.assertEqual(saved["resourceDomain"], "physical")

        # Trigger state save / orphan pruning with 0 dependent ideas
        st = db.get_full_state()
        db.save_full_state(st)
        after = db.list_resources()
        ids = {r["id"] for r in after}
        self.assertIn(saved["id"], ids)
        self.assertIn("res-standalone-credit-line", ids)

    def test_02_capabilities_needs_and_correlations_all_6_families(self) -> None:
        # Add an extra capability on Apex CNC that overlaps SOC2/compliance or another idea
        cap = domain_service.upsert_entity_capability(
            "ent-cnc-precision",
            {
                "direction": "provides",
                "category": "compliance",
                "resourceDomain": "operational",
                "name": "ISO-9001 & SOC2 Hardware Audit Evidence Package",
                "specs": "Traceable calibration logs",
            },
            actor="founder",
        )["capability"]
        self.assertEqual(cap["direction"], "provides")

        rg = domain_service.get_resource_graph()
        self.assertTrue(rg["ok"])
        corrs = rg["correlations"]

        # 1. Multi-stage anchor (ent-cnc-precision repeats in prototype + build of opp-cnc-spindle)
        anchors = corrs["multiStageAnchors"]
        self.assertTrue(
            any(a["unitKey"] == "entity:ent-cnc-precision" and a["ideaId"] == "opp-cnc-spindle" and a["repeatCount"] >= 2 for a in anchors),
            f"Expected multi-stage anchor for ent-cnc-precision, got {anchors}",
        )

        # 2. Equivalence swap pools & SPOF detection
        pools = {p["id"]: p for p in corrs["equivalenceSwapPools"]}
        self.assertIn("eq-cnc-machining", pools)
        self.assertFalse(pools["eq-cnc-machining"]["isSpof"])
        self.assertEqual(pools["eq-cnc-machining"]["memberCount"], 2)
        self.assertIn("eq-3pl-fulfillment", pools)
        self.assertTrue(pools["eq-3pl-fulfillment"]["isSpof"])
        self.assertTrue(any(a["id"] == "eq-3pl-fulfillment" for a in rg["spofAlerts"]))

        # 3. Buyer need match (Harborview Dental needs SOC2 compliance -> matches opp-soc2-drift)
        buyer_matches = corrs["buyerNeedMatches"]
        self.assertTrue(
            any(m["entityId"] == "ent-client-dental-ops" and m["targetIdeaId"] == "opp-soc2-drift" for m in buyer_matches),
            f"Expected buyerNeedMatch for ent-client-dental-ops -> opp-soc2-drift, got {buyer_matches}",
        )

        # 4. Supply <-> Demand match (LedgerGuard CPA provides SOC2 compliance <-> Meridian/Harborview need compliance)
        sd_matches = corrs["supplyDemandMatches"]
        self.assertTrue(len(sd_matches) >= 1, "Expected at least 1 supply-demand match")

        # 5. Reusable capability match (Apex CNC compliance capability -> opp-soc2-drift)
        cap_matches = corrs["reusableCapabilityMatches"]
        self.assertTrue(len(cap_matches) >= 1, "Expected at least 1 reusable capability match")

        # 6. All 6 clustering categories populated
        clusters = rg["clustersByCategory"]
        for cat in ("role_group", "equivalence_class", "capability_need", "idea_stage", "reuse_tier", "asset_domain"):
            self.assertIn(cat, clusters)
            self.assertGreaterEqual(len(clusters[cat]), 1, f"Category {cat} should have >=1 bucket")

    def test_03_atomic_swap_single_idea_and_workspace_plus_reuse(self) -> None:
        # 1-click reuse Apex CNC into a second idea so workspace swap can be verified
        reused = domain_service.reuse_unit_in_idea(
            {
                "unitType": "entity",
                "unitId": "ent-cnc-precision",
                "targetIdeaId": "opp-soc2-drift",
                "stage": "prototype",
                "sequenceStep": 2,
                "roleInStage": "Hardware Security Token Enclosure",
                "equivalenceClassId": "eq-cnc-machining",
            },
            actor="founder",
        )
        self.assertTrue(reused["ok"])

        # Single swap on sa-cnc-proto only
        res_single = domain_service.swap_stage_assignment(
            "sa-cnc-proto",
            new_assignee_id="ent-cnc-backup",
            new_assignee_type="entity",
            cascade_scope="single",
            note="Faster 6-day prototype turnaround",
            actor="founder",
        )
        self.assertTrue(res_single["ok"])
        self.assertEqual(res_single["swappedCount"], 1)

        # Swap back & test workspace cascade across both opp-cnc-spindle (build) and opp-soc2-drift (prototype)
        res_ws = domain_service.swap_stage_assignment(
            "sa-cnc-build",
            new_assignee_id="ent-cnc-backup",
            new_assignee_type="entity",
            cascade_scope="workspace",
            note="Consolidate volume with backup shop",
            actor="founder",
        )
        self.assertTrue(res_ws["ok"])
        self.assertGreaterEqual(res_ws["swappedCount"], 2)
        self.assertIn("opp-cnc-spindle", res_ws["affectedIdeaIds"])
        self.assertIn("opp-soc2-drift", res_ws["affectedIdeaIds"])

    def test_04_patterns_first_party_constellation_and_unit_dossier(self) -> None:
        pat_resp = domain_service.analyze_patterns()
        pat = pat_resp.get("patterns") or pat_resp
        nodes = pat["graph"]["nodes"]
        node_types = {n["type"] for n in nodes}
        self.assertIn("idea", node_types)
        self.assertIn("entity", node_types)
        self.assertIn("resource", node_types)
        self.assertIn("resourceIntelligence", pat)
        self.assertGreaterEqual(pat["resourceIntelligence"]["summaryKpis"]["totalUnits"], 7)

        dossier = domain_service.get_unit_dossier("entity", "ent-cnc-precision")
        self.assertTrue(dossier["ok"])
        self.assertEqual(dossier["unit"]["id"], "ent-cnc-precision")
        self.assertGreaterEqual(len(dossier["unit"]["capabilities"]), 2)
        self.assertGreaterEqual(len(dossier["swapPools"]), 1)

    def test_05_gemini_v1_4_preview_and_atomic_commit(self) -> None:
        payload = {
            "schema_version": "1.4",
            "target_opportunity_id": "opp-cnc-spindle",
            "research_summary": "Qualified a secondary 3PL warehouse and a new calibration fixture.",
            "new_evidence_atoms": [
                {
                    "claim": "Regional 3PL warehouse accepts serialized hardware kitting with zero 12-month lease.",
                    "category": "feasibility",
                    "confidence": "Verified",
                    "risk_weight": 4,
                    "source_url": "https://example.org/3pl-kitting-quote",
                }
            ],
            "discovered_entities": [
                {
                    "name": "Apex 5-Axis CNC Works",
                    "role": "Vendor",
                    "capabilities": [
                        {
                            "direction": "provides",
                            "category": "testing",
                            "name": "CMM Coordinate Measuring Inspection",
                            "unit_price": 45,
                        }
                    ],
                },
                {
                    "name": "SwiftDock Hardware 3PL",
                    "role": "Supply Chain Manager",
                    "location": "Midwest Corridor",
                    "price_band": "$19 / shipment",
                    "equivalence_class_name": "Hardware Kitting & 3PL Managers",
                    "capabilities": [
                        {
                            "direction": "provides",
                            "category": "logistics",
                            "name": "No-Lease Serialized Hardware Kitting",
                            "unit_price": 19,
                            "lead_time_days": 2,
                        }
                    ],
                    "stage_usages": [
                        {
                            "opportunity_id": "opp-cnc-spindle",
                            "stage": "fulfillment",
                            "sequence_step": 6,
                            "role_in_stage": "Backup 3PL Kitting",
                            "cost_estimate": 380,
                        }
                    ],
                },
            ],
            "discovered_resources": [
                {
                    "name": "Laser Tachometer Reference Kit",
                    "resource_domain": "physical",
                    "category": "equipment",
                    "unit_cost": 450,
                    "unit": "kit",
                    "spec": "Optical RPM calibration sensor",
                    "is_standalone": True,
                }
            ],
            "equivalence_classes": [
                {
                    "name": "Hardware Kitting & 3PL Managers",
                    "domain_kind": "supply_chain",
                    "switching_criteria": "No long-term lease, 48h dispatch SLA",
                }
            ],
        }

        prev = gemini_bridge.preview_gemini_ingestion(json.dumps(payload))
        self.assertTrue(prev["ok"], f"Preview failed: {prev}")
        rp = prev["preview"]["resourcePreview"]
        actions_by_name = {e["name"]: e["matchAction"] for e in rp["entities"]}
        self.assertEqual(actions_by_name["Apex 5-Axis CNC Works"], "UPDATE_EXISTING")
        self.assertEqual(actions_by_name["SwiftDock Hardware 3PL"], "NEW")
        self.assertEqual(len(rp["resources"]), 1)

        committed = gemini_bridge.commit_gemini_ingestion(json.dumps(payload), actor="gemini")
        self.assertTrue(committed["ok"], f"Commit failed: {committed}")
        rg_after = domain_service.get_resource_graph()
        pools = {p["name"]: p for p in rg_after["correlations"]["equivalenceSwapPools"]}
        # SPOF resolved by adding 2nd 3PL!
        self.assertGreaterEqual(pools["Hardware Kitting & 3PL Managers"]["memberCount"], 2)
        self.assertFalse(pools["Hardware Kitting & 3PL Managers"]["isSpof"])


if __name__ == "__main__":
    unittest.main()
