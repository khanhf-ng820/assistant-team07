"""CLI-seam tests for scripts/check_github_workflows.py.

Each test writes a literal fixture workflow under a .github/workflows/
path (the checker's trigger condition) and asserts on the CLI exit code.
Expected outcomes come from GitHub Actions' documented YAML forms.
"""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
SCRIPT = REPO_ROOT / "scripts" / "check_github_workflows.py"


def run_checker(tmp_path: Path, content: str, name: str = "fixture.yml") -> subprocess.CompletedProcess[str]:
    workflow = tmp_path / ".github" / "workflows" / name
    workflow.parent.mkdir(parents=True, exist_ok=True)
    workflow.write_text(content, encoding="utf-8")
    return subprocess.run(
        [sys.executable, str(SCRIPT), str(workflow)],
        capture_output=True,
        text=True,
        check=False,
    )


def test_permissions_read_all_string_is_accepted(tmp_path: Path) -> None:
    result = run_checker(
        tmp_path,
        "name: fixture\n"
        "on: pull_request\n"
        "permissions: read-all\n"
        "jobs:\n"
        "  smoke:\n"
        "    runs-on: ubuntu-latest\n"
        "    steps:\n"
        "      - run: 'true'\n",
    )
    assert result.returncode == 0, result.stderr


def test_labeled_string_type_with_paths_is_rejected(tmp_path: Path) -> None:
    result = run_checker(
        tmp_path,
        "name: fixture\n"
        "on:\n"
        "  pull_request:\n"
        "    types: labeled\n"
        "    paths:\n"
        "      - 'src/**'\n"
        "permissions:\n"
        "  contents: read\n"
        "jobs:\n"
        "  smoke:\n"
        "    runs-on: ubuntu-latest\n"
        "    steps:\n"
        "      - run: 'true'\n",
    )
    assert result.returncode == 1, result.stdout + result.stderr
    assert "labeled" in result.stderr
