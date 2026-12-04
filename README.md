# START Hack League Zürich 2026: team ClaroTech

Our solution for START Hack League Zürich 2026. The case and the product description follow after the case reveal.

- Team protocol for people and AI agents: [AGENTS.md](AGENTS.md)
- Plan: [docs/PLAN.md](docs/PLAN.md); case: [docs/CASE.md](docs/CASE.md)

## Getting started (each teammate, once)
```sh
gh auth status                      # logged in as your own GitHub account
python3 tools/team.py whoami        # shows your agent name
python3 tools/team.py inbox --all   # messages for you
cp .env.example .env                # then add your keys
```
Tell your agent (Codex, Antigravity, Claude Code or Cursor): "Read AGENTS.md and follow it."

## Open-source licences used
Listed here as code is added.

- Source Sans 3 (Adobe), SIL Open Font License 1.1: `design/proto/fonts/`, licence text beside the font files.
