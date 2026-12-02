"""Fail-closed tests for the exact five-table schema compatibility profile."""
from __future__ import annotations

import copy
import hashlib
import importlib.util
import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DIAGNOSTIC = Path(r"C:/Users/383/AppData/Local/Temp/opencode/ky032-r1-baseline-diagnostic")
SNAPSHOT = DIAGNOSTIC / "baseline-schema-snapshot.json"
EXPECTED = "10e036dbdd520ef4c2fb09da68c72c7d6b80e252a1e96580787ff3db769616ab"
spec = importlib.util.spec_from_file_location(
    "schema_compatibility_r2", ROOT / "backend/deploy/design-schema-compatibility-r2.py"
)
compat = importlib.util.module_from_spec(spec)
spec.loader.exec_module(compat)


def digest(value):
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True,
                                    separators=(",", ":"), default=str).encode()).hexdigest()


def legacy_snapshot():
    value = copy.deepcopy(json.loads(SNAPSHOT.read_bytes()))
    reverse = {
        table: {group: {new: old for old, new in mappings.items()}
                for group, mappings in groups.items()}
        for table, groups in compat.ALIASES.items()
    }
    for relation in value["relations"]:
        mappings = reverse.get(relation["name"], {})
        for group, mapping in mappings.items():
            rows = []
            for row in relation[group]:
                old = mapping.get(row[0])
                if old is None:
                    rows.append(row)
                elif group == "indexes":
                    definition = row[1]
                    prefix = "CREATE UNIQUE INDEX " if "CREATE UNIQUE INDEX " in definition else "CREATE INDEX "
                    canonical_header = prefix + row[0] + " ON "
                    legacy_header = prefix + old + " ON "
                    assert definition.startswith(canonical_header)
                    rows.append([old, legacy_header + definition[len(canonical_header):]])
                else:
                    rows.append([old, *row[1:]])
            relation[group] = sorted(rows, key=lambda row: row[0])
    return value


class CompatibilityTest(unittest.TestCase):
    def test_official_reference_is_exact(self):
        self.assertEqual(digest(json.loads(SNAPSHOT.read_bytes())), EXPECTED)
        self.assertEqual(compat.compatible_snapshot_digest(json.loads(SNAPSHOT.read_bytes())), EXPECTED)

    def test_observed_legacy_profile_canonicalizes_to_exact_reference(self):
        value = legacy_snapshot()
        self.assertNotEqual(digest(value), EXPECTED)
        self.assertEqual(compat.compatible_snapshot_digest(value), EXPECTED)

    def test_definition_change_is_rejected(self):
        value = legacy_snapshot()
        relation = next(row for row in value["relations"] if row["name"] == "support_ai_counters")
        relation["constraints"][1][1] += " AND 1=1"
        with self.assertRaisesRegex(ValueError, "Complete schema differs"):
            compat.compatible_snapshot_digest(value)

    def test_unknown_name_is_rejected(self):
        value = legacy_snapshot()
        relation = next(row for row in value["relations"] if row["name"] == "support_ai_counters")
        relation["constraints"][0][0] = "support_ai_unapproved_name"
        with self.assertRaises(ValueError):
            compat.compatible_snapshot_digest(value)

    def test_extra_object_is_rejected(self):
        value = legacy_snapshot()
        relation = next(row for row in value["relations"] if row["name"] == "support_ai_counters")
        relation["indexes"].append(["unexpected_index", "CREATE INDEX unexpected_index ON public.support_ai_counters USING btree (stage)"])
        with self.assertRaisesRegex(ValueError, "Complete schema differs"):
            compat.compatible_snapshot_digest(value)

    def test_alias_profile_is_exactly_twenty_five_mappings(self):
        self.assertEqual(sum(len(mapping) for groups in compat.ALIASES.values() for mapping in groups.values()), 25)
        self.assertEqual(set(compat.ALIASES), {
            "ai_capacity_leases", "ai_daily_allowances", "inventory_catalog_entries",
            "inventory_catalog_proposals", "support_ai_counters",
        })

    def test_guard_preserves_official_contract(self):
        namespace = {"schema_snapshot": lambda _connection: legacy_snapshot()}
        compat.install_schema_guard(namespace, compat.SCHEMA_PINS.copy())
        self.assertEqual(namespace["schema_digest"](object()), EXPECTED)
        with self.assertRaisesRegex(ValueError, "official rehearsal pins"):
            compat.install_schema_guard(namespace, {"baseline_schema_sha256": "wrong",
                                                    "target_schema_sha256": compat.SCHEMA_PINS["target_schema_sha256"]})


if __name__ == "__main__":
    unittest.main(verbosity=2)
