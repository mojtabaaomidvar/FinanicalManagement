"""Verify the new API source and unchanged 0047 schema for the sections release."""

from __future__ import annotations


def sections_main(mode, contract, database=None):
    if mode == "image":
        expected = contract["pyproject_sha256"]
        if normalized_tree(Path.cwd() / "app") in contract["baseline_app_variants"]:
            expected = contract["baseline_pyproject_sha256"]
        state = source_state({**contract, "pyproject_sha256": expected})
        if state != "NEW":
            raise ValueError("API image source differs from the release")
        import app.main  # noqa: F401

        print("VERIFIED")
        return
    main(mode, contract, database)
