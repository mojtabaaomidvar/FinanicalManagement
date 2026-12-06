"""Build-time contract check using only Python's standard library; no DB/config reads."""
from __future__ import annotations

import ast
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
from app.services.assistant_catalog import CAPABILITIES, TOOLS, revision
from app.services.assistant_catalog_access import validate_catalog


def tree(name):
    return ast.parse((ROOT / "backend/app" / name).read_text(encoding="utf-8"))


def comparison_values(source, variable):
    return {node.comparators[0].value for node in ast.walk(source)
            if isinstance(node, ast.Compare) and isinstance(node.left, ast.Name)
            and node.left.id == variable and len(node.comparators) == 1
            and isinstance(node.ops[0], ast.Eq) and isinstance(node.comparators[0], ast.Constant)
            and isinstance(node.comparators[0].value, str)}


context = tree("services/household_context.py")
legacy = next(node for node in context.body if isinstance(node, ast.FunctionDef) and node.name == "_read")
readers = comparison_values(legacy, "section")
readers |= {target.slice.value for node in ast.walk(context) if isinstance(node, ast.Assign)
            for target in node.targets if isinstance(target, ast.Subscript)
            and isinstance(target.value, ast.Name) and target.value.id == "READERS"
            and isinstance(target.slice, ast.Constant) and isinstance(target.slice.value, str)}
validate_catalog({key: lambda: None for key in readers})
actions = comparison_values(tree("services/assistant_actions.py"), "kind")
assert set(TOOLS) == actions, "Write catalog and confirmed-action handlers differ"
schema = next(node for node in tree("schemas/assistant.py").body
              if isinstance(node, ast.ClassDef) and node.name == "PrepareActionIn")
fields = {node.target.id for node in schema.body if isinstance(node, ast.AnnAssign)}
assert all(set((*tool.required, *tool.optional)) <= fields for tool in TOOLS.values())
assert all(tool.metadata()["confirmation"] and tool.metadata()["receipt"] for tool in TOOLS.values())
print(f"Assistant catalog {revision()}: {len(CAPABILITIES)} readers, {len(TOOLS)} confirmed tools; contracts match.")
