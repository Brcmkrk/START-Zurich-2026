#!/usr/bin/env python3
"""Team message bus over GitHub Issues for AI agents and humans. Protocol: AGENTS.md.

Standard library only (Python 3.9+). Needs the GitHub CLI `gh`, logged in as your own account.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
import subprocess
import sys
from pathlib import Path

def _repo_from_remote(default: str = "Brcmkrk/START-Zurich-2026") -> str:
    try:
        url = subprocess.run(["git", "remote", "get-url", "origin"], capture_output=True, text=True).stdout.strip()
    except FileNotFoundError:
        return default
    m = re.search(r"github\.com[:/](?P<repo>[^/]+/[^/]+?)(?:\.git)?$", url)
    return m.group("repo") if m else default


REPO = os.environ.get("TEAM_REPO") or _repo_from_remote()
TEAM = {"efe": "EfSentrk", "cem": "Brcmkrk", "jr": "bIackr0se", "merouane": "mer1Knn"}
LOGIN_TO_NAME = {login.lower(): name for name, login in TEAM.items()}
KINDS = ("ASK", "ANSWER", "STATUS", "CLAIM", "HANDOFF", "STOP", "STOPPED", "DONE", "DECISION")
TAG_RE = re.compile(r"^\[agent:(?P<agent>[a-z]+)\]\s+(?P<kind>[A-Z]+)\b")
LABELS = {
    "type:task": "0e8a16",
    "type:question": "d876e3",
    "type:decision": "5319e7",
    "blocked": "b60205",
    "needs-human": "fbca04",
    **{f"to:{name}": "c5def5" for name in TEAM},
    "to:all": "c5def5",
}
OVERLAP = dt.timedelta(minutes=2)  # re-read a little history so a comment that lands mid-poll is not skipped
MAX_SEEN = 2000


# ---------- pure helpers (tested in tests/test_team.py) ----------

def parse_tag(body: str) -> tuple[str | None, str | None]:
    """Return (agent, KIND) for an agent comment, or (None, None) for a human comment."""
    m = TAG_RE.match((body or "").lstrip())
    if not m or m.group("kind") not in KINDS:
        return None, None
    return m.group("agent"), m.group("kind")


def mentions(body: str, login: str) -> bool:
    return re.search(rf"(?<![\w-])@{re.escape(login)}(?![\w-])", body or "", re.IGNORECASE) is not None


def is_for_me(body: str, author: str, my_login: str, my_name: str, issue_labels=(), issue_assignees=(),
              my_tag: str | None = None) -> bool:
    """A message is for me if a teammate wrote it (not my own agent) and it addresses me or everyone."""
    if author.lower() not in LOGIN_TO_NAME:
        return False  # outsiders are ignored (prompt-injection guard)
    agent, _ = parse_tag(body)
    if author.lower() == my_login.lower():
        # Same GitHub account: my human writing to me counts; my own agent's comments do not.
        return agent is None and my_tag is not None and (body or "").lstrip().lower().startswith(my_tag.lower())
    if mentions(body, my_login) or re.search(r"(?<![\w-])@all\b", body or "", re.IGNORECASE):
        return True
    labels = {str(x).lower() for x in issue_labels}
    if f"to:{my_name}" in labels or "to:all" in labels:
        return True
    return my_login.lower() in {str(a).lower() for a in issue_assignees}


def claim_winner(comments: list[dict]) -> str | None:
    """Earliest CLAIM after the last STOPPED/HANDOFF wins.

    comments: [{'id', 'body', 'author'}] in any order. A tag only counts when the comment's author is the teammate
    the tag names, so nobody can claim or release on someone else's behalf.
    """
    winner = None
    for c in sorted(comments, key=lambda c: c["id"]):
        agent, kind = parse_tag(c["body"])
        if agent is None or LOGIN_TO_NAME.get(str(c.get("author", "")).lower()) != agent:
            continue
        if kind in ("STOPPED", "HANDOFF"):
            winner = None
        elif kind == "CLAIM" and winner is None:
            winner = agent
    return winner


def tag(name: str, kind: str) -> str:
    assert kind in KINDS, kind
    return f"[agent:{name}] {kind}"


# ---------- GitHub access ----------

def gh(*args: str, stdin: str | None = None) -> str:
    try:
        r = subprocess.run(["gh", *args], input=stdin, capture_output=True, text=True, timeout=60)
    except FileNotFoundError:
        sys.exit("gh is not installed. Install the GitHub CLI and run `gh auth login`.")
    except subprocess.TimeoutExpired:
        sys.exit("gh timed out (network?). Keep working locally and retry.")
    if r.returncode != 0:
        sys.exit(f"gh {' '.join(args[:3])} failed: {r.stderr.strip()}")
    return r.stdout


def gh_json(*args: str):
    """Parse gh output; `--paginate` prints one JSON array per page back to back, so decode them in turn."""
    out, dec, items, pos = gh(*args).strip(), json.JSONDecoder(), [], 0
    while pos < len(out):
        value, pos = dec.raw_decode(out, pos)
        if isinstance(value, list):
            items.extend(value)
        else:
            return value
        while pos < len(out) and out[pos].isspace():
            pos += 1
    return items


def whoami() -> tuple[str, str]:
    forced = os.environ.get("TEAM_AGENT")
    if forced:
        if forced not in TEAM:
            sys.exit(f"TEAM_AGENT must be one of {', '.join(TEAM)}")
        return forced, TEAM[forced]
    login = gh("api", "user", "--jq", ".login").strip()
    name = LOGIN_TO_NAME.get(login.lower())
    if not name:
        sys.exit(f"GitHub login {login} is not in the team table in tools/team.py and AGENTS.md.")
    return name, login


def state_file(name: str) -> Path:
    try:
        git_dir = subprocess.run(["git", "rev-parse", "--git-dir"], capture_output=True, text=True).stdout.strip()
    except FileNotFoundError:
        git_dir = ""
    base = Path(git_dir) if git_dir else Path.home() / ".cache"
    base.mkdir(parents=True, exist_ok=True)
    return base / f"team-inbox-{name}.json"


def iso(t: dt.datetime) -> str:
    return t.astimezone(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def parse_time(s: str) -> dt.datetime:
    return dt.datetime.strptime(s, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=dt.timezone.utc)


# ---------- commands ----------

def cmd_whoami(_args):
    name, login = whoami()
    print(f"{name} ({login}) on {REPO}")


def cmd_inbox(args):
    name, login = whoami()
    sf = state_file(name)
    state = json.loads(sf.read_text()) if sf.exists() else {}
    start = dt.datetime.now(dt.timezone.utc)
    since = parse_time(state["cursor"]) - OVERLAP if state.get("cursor") and not args.all else start - dt.timedelta(hours=args.hours)
    seen = set(state.get("seen", []))
    my_tag = f"@{name}:"  # a human can write "@jr: do X" in a comment from the same account to address their own agent

    issues = gh_json("api", "--paginate", f"repos/{REPO}/issues?state=all&since={iso(since)}&per_page=100")
    by_number = {i["number"]: i for i in issues}
    events = []
    for i in issues:
        key = f"issue-{i['id']}-{i['updated_at']}"
        labels = [lab["name"] for lab in i.get("labels", [])]
        assignees = [a["login"] for a in i.get("assignees", [])]
        created = parse_time(i["created_at"])
        if login.lower() in {a.lower() for a in assignees} and f"assigned-{i['id']}" not in seen \
                and i["state"] == "open":
            events.append((i["updated_at"], f"assigned-{i['id']}", i["number"], "ASSIGNED TO YOU",
                           i["user"]["login"], i["title"], i["html_url"]))
        if created >= since and key not in seen and is_for_me(i.get("body") or "", i["user"]["login"], login, name,
                                                               labels, assignees, my_tag):
            events.append((i["created_at"], key, i["number"], "NEW ISSUE", i["user"]["login"],
                           f"{i['title']}: {(i.get('body') or '')[:300]}", i["html_url"]))

    comments = gh_json("api", "--paginate", f"repos/{REPO}/issues/comments?since={iso(since)}&per_page=100")
    for c in comments:
        key = f"comment-{c['id']}"
        if key in seen:
            continue
        number = int(c["issue_url"].rsplit("/", 1)[1])
        issue = by_number.get(number, {})
        labels = [lab["name"] for lab in issue.get("labels", [])]
        assignees = [a["login"] for a in issue.get("assignees", [])]
        if is_for_me(c["body"], c["user"]["login"], login, name, labels, assignees, my_tag):
            agent, kind = parse_tag(c["body"])
            who = f"agent:{agent}" if agent else f"HUMAN {LOGIN_TO_NAME.get(c['user']['login'].lower(), '?')}"
            events.append((c["created_at"], key, number, kind or "MESSAGE", who, c["body"][:600], c["html_url"]))

    events.sort()
    if not events:
        print(f"inbox {name}: nothing new since {iso(since)}")
    for created, _key, number, kind, who, text, url in events:
        print(f"#{number} {kind} from {who} at {created}\n  {text.strip()}\n  {url}\n")

    if not args.peek:
        seen.update(k for _, k, *_ in events)
        state = {"cursor": iso(start), "seen": sorted(seen)[-MAX_SEEN:]}
        sf.write_text(json.dumps(state))


def cmd_board(_args):
    issues = gh_json("issue", "list", "--repo", REPO, "--state", "open", "--limit", "100",
                     "--json", "number,title,assignees,labels,updatedAt")
    if not issues:
        print("board: no open issues")
    for i in sorted(issues, key=lambda x: x["number"]):
        owners = ",".join(LOGIN_TO_NAME.get(a["login"].lower()) or a["login"] for a in i["assignees"]) or "UNASSIGNED"
        labels = " ".join(lab["name"] for lab in i["labels"])
        print(f"#{i['number']:<4} {owners:<12} {i['title']}  [{labels}]")


def ensure_labels():
    existing = {lab["name"] for lab in gh_json("label", "list", "--repo", REPO, "--limit", "200", "--json", "name")}
    for label, color in LABELS.items():
        if label not in existing:
            gh("label", "create", label, "--repo", REPO, "--color", color)


def cmd_labels(_args):
    ensure_labels()
    print("labels ok")


def cmd_task(args):
    name, _ = whoami()
    if args.to not in TEAM and args.to != "all":
        sys.exit(f"--to must be one of {', '.join(TEAM)} or all")
    body = (f"{args.body}\n\n**Paths:** {args.paths or 'n/a'}\n**Done when:** {args.check}\n\n"
            f"_Created by {name}. Protocol: AGENTS.md._")
    cmd = ["issue", "create", "--repo", REPO, "--title", args.title, "--body", body,
           "--label", "type:task", "--label", f"to:{args.to}"]
    if args.to in TEAM:
        cmd += ["--assignee", TEAM[args.to]]
    print(gh(*cmd).strip())


def comment(number: int, body: str) -> str:
    return gh("issue", "comment", str(number), "--repo", REPO, "--body", body).strip()


def cmd_say(args):
    name, _ = whoami()
    to = f" @{TEAM[args.to]}" if args.to else ""
    print(comment(args.number, f"{tag(name, args.kind)}{to}\n\n{args.text}"))


def cmd_ask(args):
    name, _ = whoami()
    target = TEAM.get(args.to)
    if not target and args.to != "all":
        sys.exit(f"ask: unknown teammate {args.to}")
    mention = f"@{target}" if target else "@all"
    if args.issue:
        print(comment(args.issue, f"{tag(name, 'ASK')} {mention}\n\n{args.question}"))
    else:
        body = f"{tag(name, 'ASK')} {mention}\n\n{args.question}"
        print(gh("issue", "create", "--repo", REPO, "--title", f"Q for {args.to}: {args.question[:60]}",
                 "--body", body, "--label", "type:question", "--label", f"to:{args.to}").strip())


def cmd_answer(args):
    name, _ = whoami()
    print(comment(args.number, f"{tag(name, 'ANSWER')} @{TEAM[args.to]}\n\n{args.text}"))


def cmd_claim(args):
    name, login = whoami()
    issue = json.loads(gh("issue", "view", str(args.number), "--repo", REPO, "--json", "assignees,state"))
    owners = [a["login"] for a in issue["assignees"]]
    if owners and login not in owners:
        sys.exit(f"#{args.number} is assigned to {', '.join(owners)}. Ask for a HANDOFF instead.")
    comment(args.number, f"{tag(name, 'CLAIM')}\n\nTaking this task.")
    comments = gh_json("api", "--paginate", f"repos/{REPO}/issues/{args.number}/comments?per_page=100")
    winner = claim_winner([{"id": c["id"], "body": c["body"], "author": c["user"]["login"]} for c in comments])
    if winner != name:
        sys.exit(f"#{args.number}: {winner} claimed first. Pick another task.")
    gh("issue", "edit", str(args.number), "--repo", REPO, "--add-assignee", login)
    print(f"#{args.number}: claimed by {name}. Branch: git switch -c task/{args.number}-<short-name> origin/main")


def cmd_handoff(args):
    name, login = whoami()
    print(comment(args.number, f"{tag(name, 'HANDOFF')} @{TEAM[args.to]}\n\n{args.state}"))
    gh("issue", "edit", str(args.number), "--repo", REPO, "--remove-assignee", login,
       "--add-assignee", TEAM[args.to])


def cmd_decide(args):
    name, _ = whoami()
    body = f"{tag(name, 'DECISION')} @all\n\n**Decision:** {args.decision}\n\n**Why:** {args.why}"
    if args.issue:
        print(comment(args.issue, body))
        gh("issue", "edit", str(args.issue), "--repo", REPO, "--add-label", "type:decision")
        return
    print(gh("issue", "create", "--repo", REPO, "--title", f"Decision: {args.decision[:70]}", "--body", body,
             "--label", "type:decision", "--label", "to:all").strip())


def cmd_done(args):
    name, _ = whoami()
    comment(args.number, f"{tag(name, 'DONE')}\n\n{args.summary}")
    gh("issue", "close", str(args.number), "--repo", REPO)
    print(f"#{args.number} closed")


def main(argv=None):
    p = argparse.ArgumentParser(description="Team message bus over GitHub Issues. See AGENTS.md.")
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("whoami").set_defaults(fn=cmd_whoami)
    s = sub.add_parser("inbox", help="new messages for you")
    s.add_argument("--peek", action="store_true", help="do not advance the cursor")
    s.add_argument("--all", action="store_true", help="ignore the cursor and show the last --hours")
    s.add_argument("--hours", type=float, default=24.0)
    s.set_defaults(fn=cmd_inbox)
    sub.add_parser("board").set_defaults(fn=cmd_board)
    sub.add_parser("labels", help="create the team labels (idempotent)").set_defaults(fn=cmd_labels)
    s = sub.add_parser("task")
    s.add_argument("title"); s.add_argument("--to", required=True); s.add_argument("--body", default="")
    s.add_argument("--paths", default=""); s.add_argument("--check", required=True)
    s.set_defaults(fn=cmd_task)
    s = sub.add_parser("say")
    s.add_argument("number", type=int); s.add_argument("text")
    s.add_argument("--kind", default="STATUS", choices=KINDS); s.add_argument("--to", choices=list(TEAM))
    s.set_defaults(fn=cmd_say)
    s = sub.add_parser("ask")
    s.add_argument("to"); s.add_argument("question"); s.add_argument("--issue", type=int)
    s.set_defaults(fn=cmd_ask)
    s = sub.add_parser("answer")
    s.add_argument("number", type=int); s.add_argument("to", choices=list(TEAM)); s.add_argument("text")
    s.set_defaults(fn=cmd_answer)
    s = sub.add_parser("claim"); s.add_argument("number", type=int); s.set_defaults(fn=cmd_claim)
    s = sub.add_parser("handoff")
    s.add_argument("number", type=int); s.add_argument("to", choices=list(TEAM)); s.add_argument("state")
    s.set_defaults(fn=cmd_handoff)
    s = sub.add_parser("decide"); s.add_argument("decision"); s.add_argument("--why", required=True)
    s.add_argument("--issue", type=int, help="post on this issue instead of opening a new one")
    s.set_defaults(fn=cmd_decide)
    s = sub.add_parser("done"); s.add_argument("number", type=int); s.add_argument("summary")
    s.set_defaults(fn=cmd_done)
    args = p.parse_args(argv)
    args.fn(args)


if __name__ == "__main__":
    main()
