"""Eval harness for the vaccine navigator (issue #8). Standard library only, Python 3.9+.

Modules:
  contract  - enums and response paths taken from contracts/openapi.yaml (branch task/contract)
  cases     - loading and validating case files (eval/cases/**/*.json)
  runner    - sending cases to the engine over HTTP or in-process
  scoring   - comparing responses with expected answers and aggregating the metrics
  report    - results file and Markdown summary
"""
