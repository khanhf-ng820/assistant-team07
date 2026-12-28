#!/usr/bin/env python3
"""Validate GitHub workflow and composite action YAML files.

Checks:
1. Valid YAML with a mapping root.
2. Files under `.github/workflows/` declare a top-level `permissions:` key
   (mapping, or a string such as `read-all`).
3. `pull_request` triggers do not combine `labeled` in `types` with a `paths`
   or `paths-ignore` filter (because path filters also suppress `labeled` runs).
"""

from __future__ import annotations

import pathlib
import sys
from typing import Any

import yaml


def is_workflow_path(path: pathlib.Path) -> bool:
    parts = path.as_posix().split("/")
    for i in range(len(parts) - 2):
        if parts[i] == ".github" and parts[i + 1] == "workflows":
            return True
    return False


def check_file(path_str: str) -> list[str]:
    path = pathlib.Path(path_str)
    try:
        raw = path.read_text(encoding="utf-8")
    except OSError as exc:
        return [f"{path}: failed to read file: {exc}"]

    try:
        data: Any = yaml.safe_load(raw)
    except yaml.YAMLError as exc:
        return [f"{path}: invalid YAML: {exc}"]

    if not isinstance(data, dict):
        return [f"{path}: root must be a YAML mapping"]

    if not is_workflow_path(path):
        return []

    errors: list[str] = []
    if not isinstance(data.get("permissions"), (dict, str)):
        errors.append(
            f"{path}: missing top-level 'permissions:' (restrict GITHUB_TOKEN permissions)"
        )

    # PyYAML 1.1 parses bare `on:` as boolean True.
    triggers = data.get("on", data.get(True))
    if isinstance(triggers, dict):
        pr_trigger = triggers.get("pull_request")
        if isinstance(pr_trigger, dict):
            types = pr_trigger.get("types")
            if isinstance(types, str):
                types = [types]
            has_labeled = isinstance(types, list) and "labeled" in types
            has_path_filter = "paths" in pr_trigger or "paths-ignore" in pr_trigger
            if has_labeled and has_path_filter:
                errors.append(
                    f"{path}: pull_request combines 'labeled' in types with 'paths'/'paths-ignore'; "
                    "move label-triggered builds to an unfiltered workflow"
                )

    return errors


def main(argv: list[str]) -> int:
    if len(argv) < 2:
        print("Usage: check_github_workflows.py <file> [<file> ...]", file=sys.stderr)
        return 2

    all_errors: list[str] = []
    for file_arg in argv[1:]:
        all_errors.extend(check_file(file_arg))

    if all_errors:
        for err in all_errors:
            print(f"ERROR: {err}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
