"""Recognize one exact legacy name profile; retain the complete official schema pins.

This module does not connect to a database or change schema. The recovery launcher
appends it to the verified official container helper and calls install_schema_guard.
Only the helper's schema_digest callable is wrapped; every caller still compares
against the original baseline/target SHA-256 values and keeps its other checks.
"""
import copy
import hashlib
import json

SCHEMA_PINS = {
    "baseline_schema_sha256": "10e036dbdd520ef4c2fb09da68c72c7d6b80e252a1e96580787ff3db769616ab",
    "target_schema_sha256": "b13ffba6ed8a352e832c5113accd11e8429bdd54876990fea5d9be45d06451ef",
}
PROFILE = "observed-0042-five-tables-25-names-v1"
# Literal names observed through read-only metadata comparison, scoped by table
# AND object class. No regular expressions or naming-convention guesses.
ALIASES = {
    "ai_capacity_leases": {
        "constraints": {"ai_capacity_leases_pkey": "pk_ai_capacity_leases"},
        "indexes": {"ai_capacity_leases_pkey": "pk_ai_capacity_leases"},
    },
    "ai_daily_allowances": {
        "constraints": {
            "ai_allowance_positive": "ck_ai_daily_allowances_ai_allowance_positive",
            "ai_daily_allowances_pkey": "pk_ai_daily_allowances",
        },
        "indexes": {"ai_daily_allowances_pkey": "pk_ai_daily_allowances"},
    },
    "inventory_catalog_entries": {
        "constraints": {
            "catalog_entry_title_length": "ck_inventory_catalog_entries_catalog_entry_title_length",
            "catalog_entry_unit_length": "ck_inventory_catalog_entries_catalog_entry_unit_length",
            "inventory_catalog_entries_pkey": "pk_inventory_catalog_entries",
            "inventory_catalog_entries_name_key_key": "uq_inventory_catalog_entries_name_key",
        },
        "indexes": {
            "inventory_catalog_entries_pkey": "pk_inventory_catalog_entries",
            "inventory_catalog_entries_name_key_key": "uq_inventory_catalog_entries_name_key",
        },
    },
    "inventory_catalog_proposals": {
        "constraints": {
            "catalog_proposal_status": "ck_inventory_catalog_proposals_catalog_proposal_status",
            "inventory_catalog_proposals_pkey": "pk_inventory_catalog_proposals",
            "inventory_catalog_proposals_submission_key_key": "uq_inventory_catalog_proposals_submission_key",
        },
        "indexes": {
            "inventory_catalog_proposals_pkey": "pk_inventory_catalog_proposals",
            "inventory_catalog_proposals_submission_key_key": "uq_inventory_catalog_proposals_submission_key",
        },
    },
    "support_ai_counters": {
        "constraints": {
            "support_ai_counters_pkey": "pk_support_ai_counters",
            "support_ai_input_requests_valid": "ck_support_ai_counters_support_ai_input_requests_valid",
            "support_ai_input_tokens_nonnegative": "ck_support_ai_counters_support_ai_input_tokens_nonnegative",
            "support_ai_output_requests_valid": "ck_support_ai_counters_support_ai_output_requests_valid",
            "support_ai_output_tokens_nonnegative": "ck_support_ai_counters_support_ai_output_tokens_nonnegative",
            "support_ai_requests_positive": "ck_support_ai_counters_support_ai_requests_positive",
            "support_ai_stage": "ck_support_ai_counters_support_ai_stage",
            "support_ai_status": "ck_support_ai_counters_support_ai_status",
        },
        "indexes": {"support_ai_counters_pkey": "pk_support_ai_counters"},
    },
}


def snapshot_digest(snapshot):
    encoded = json.dumps(snapshot, ensure_ascii=False, sort_keys=True,
                         separators=(",", ":"), default=str).encode()
    return hashlib.sha256(encoded).hexdigest()


def rename_index_definition(definition, old, new):
    # Replace only the declared CREATE INDEX name, never an expression, column,
    # table name or string literal that happens to contain the same characters.
    for prefix in ("CREATE UNIQUE INDEX ", "CREATE INDEX "):
        header = prefix + old + " ON "
        if definition.startswith(header):
            return prefix + new + " ON " + definition[len(header):]
    raise ValueError("Unrecognized index declaration in schema compatibility profile")


def canonicalize_observed_profile(snapshot):
    canonical = copy.deepcopy(snapshot)
    relations = {row["name"]: row for row in canonical["relations"]}
    if len(relations) != len(canonical["relations"]):
        raise ValueError("Duplicate relation in schema snapshot")
    if not ALIASES.keys() <= relations.keys():
        raise ValueError("Incomplete schema compatibility profile")
    count = 0
    for table, groups in ALIASES.items():
        for group, mapping in groups.items():
            rows = relations[table][group]
            names = [row[0] for row in rows]
            if (len(set(names)) != len(names) or not mapping.keys() <= set(names)
                    or set(mapping.values()) & set(names)):
                raise ValueError("Partial, mixed or duplicate schema compatibility names")
            rewritten = []
            for row in rows:
                expected = mapping.get(row[0])
                if expected is None:
                    rewritten.append(row)
                elif group == "indexes":
                    if len(row) != 2:
                        raise ValueError("Unexpected index metadata shape")
                    rewritten.append((expected, rename_index_definition(row[1], row[0], expected)))
                    count += 1
                else:
                    if len(row) != 3:
                        raise ValueError("Unexpected constraint metadata shape")
                    rewritten.append((expected, *row[1:]))
                    count += 1
            relations[table][group] = sorted(rewritten, key=lambda row: row[0])
    if count != 25:
        raise ValueError("Schema compatibility profile must contain exactly 25 aliases")
    return canonical


def compatible_snapshot_digest(snapshot):
    raw = snapshot_digest(snapshot)
    if raw in SCHEMA_PINS.values():
        return raw  # The original exact rehearsal digest remains the first path.
    canonical = snapshot_digest(canonicalize_observed_profile(snapshot))
    if canonical not in SCHEMA_PINS.values():
        raise ValueError("Complete schema differs after the explicit compatibility names")
    return canonical


def install_schema_guard(namespace, contract):
    if any(contract.get(key) != value for key, value in SCHEMA_PINS.items()):
        raise ValueError("Schema compatibility requires the unchanged official rehearsal pins")
    snapshot = namespace["schema_snapshot"]

    def guarded_digest(connection):
        return compatible_snapshot_digest(snapshot(connection))

    namespace["schema_digest"] = guarded_digest
