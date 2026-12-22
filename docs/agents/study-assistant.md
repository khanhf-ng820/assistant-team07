# Study Assistant (CSC10014) — Legacy Workspace Notes

## Current import blocker

- Source files are currently in `src/assistant-core/`, but the CLI, tests, environment checker, and benchmark still import `assistant`. There is no `src/assistant/`; the documented commands currently fail with `ModuleNotFoundError: assistant`. Do not report a passing baseline or silently rename packages during unrelated work.
- `pyproject.toml` discovers packages under `src` and adds `src` to pytest's import path; that does not alias `assistant-core` to `assistant`.

## Setup and verification

- Python ≥3.10; use a virtual environment. From the repository root:

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt
python -m pip install -e .
```

- `requirements.txt` pins pytest separately; installing the package alone does not install it. Windows PowerShell activation: `.venv\Scripts\Activate.ps1`.
- Intended commands below require the import blocker above to be resolved:

```sh
python scripts/check_env.py
python -m pytest -q
python -m pytest tests/test_smoke.py::test_office_lookup -q
python -m pytest tests/test_eval.py -q
python eval/run.py
python -m assistant "where is the training office?"
python -m assistant
```

- Interactive mode exits on `quit`, `exit`, or EOF. The environment checker also requires a configured git `user.email`.

## Runtime and project boundaries

- `src/assistant-core/__main__.py` delegates to `reply()` in `rules.py`. `reply()` is synchronous and returns a string, not a structured response or HTTP API.
- Matching normalizes case, surrounding whitespace, and trailing `?!.`; full office-name substrings are checked before partial names. The first match in CSV order wins. Preserve partial-name coverage in `tests/test_smoke.py`.
- `load_offices()` reads root `data/offices.csv` relative to the source file, not the working directory; `reply(..., offices=...)` accepts an injected lookup for isolated tests.
- `ui/README.md` and `docs/ui-sources.md` are Study Assistant UI plans, not implemented Streamlit code. `docs/ai-interface.md` is a future LLM contract, not an implemented adapter. The rule-based backend needs no API key and does not load `.env`.
- `lab02/` contains collaboration exercises. `lab03/monolith/` is an intentionally flawed refactoring exercise with its own data, simulated LLM, and unsafe patterns; it is not the packaged backend. `docs/lab3/` contains worksheets, not evidence of a completed refactor.

## Data and evaluation

- Office records are demonstration data, not verified university information. Follow `data/README.md` for schema, provenance, ownership, and production review requirements; `load_offices()` does not enforce the full specification.
- `eval/cases.csv` uses `question,expected,category`; quote fields containing commas. Whitespace-only questions are intentional. `tests/test_eval.py` requires exactly 15 cases, at least 3 `edge` cases, and exact equality with `reply()` output.
- `eval/run.py` reports exact-match accuracy and mismatches but does not exit nonzero for wrong answers; use `tests/test_eval.py` as the regression gate. Keep benchmark expectations aligned with deliberate response or office-data changes.
