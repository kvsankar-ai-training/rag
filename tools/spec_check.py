#!/usr/bin/env python3
"""Deterministic checker for the /spec-review command.

Computes the spec-review checks mechanically over an SRS Markdown file and prints
Pass/Fail with the computed evidence. Exits non-zero if any gating check fails.

Usage:
    python tools/spec_check.py path/to/srs.md
"""
from __future__ import annotations

import re
import sys
from pathlib import Path

REQ_DEF = re.compile(r"^\s*-\s+\*\*((?:FR|NFR)-\d+[A-Za-z]*):\*\*", re.MULTILINE)
GOAL_DEF = re.compile(r"^\s*-\s+\*\*(G-\d+):\*\*", re.MULTILINE)
UC_HEAD = re.compile(r"^###\s+(UC-\d+)\b", re.MULTILINE)
REQ_ANY = re.compile(r"\b(?:FR|NFR)-\d+[A-Za-z]*\b")
GOAL_ANY = re.compile(r"\bG-\d+\b")
SHALL = re.compile(r"\bshall\b")
TBD = re.compile(r"\b(?:TBD|TODO|FIXME)\b|\?\?\?")
VAGUE = re.compile(
    r"\b(?:fast|quick(?:ly)?|easy|easily|efficient(?:ly)?|user-friendly|simple|simply|"
    r"seamless(?:ly)?|intuitive|robust|better|nice|reasonable|approximately|"
    r"as appropriate|if needed|and/or|etc\.?)\b",
    re.IGNORECASE,
)

REQUIRED_SECTIONS = [
    "Overview & Scope",
    "Glossary",
    "Stakeholders & Actors",
    "Functional Requirements",
    "Non-Functional Requirements",
    "Use Cases",
    "Acceptance Tests",
    "Assumptions & Constraints",
]
UC_LABELS = ["Actor", "Precondition", "Main flow", "Alternate flows", "Postcondition"]
GATING = {1, 2, 3, 5, 7, 8}

results: list[tuple[int, str, bool, list[str]]] = []


def record(num: int, name: str, ok: bool, evidence: list[str]) -> None:
    results.append((num, name, ok, evidence))


def strip_code_fences(text: str) -> str:
    return re.sub(r"```.*?```", "", text, flags=re.DOTALL)


def section_body(text: str, name: str) -> str:
    """Return the body of the `## ... name ...` section up to the next `## `."""
    pat = re.compile(rf"^##\s+.*{re.escape(name)}.*$", re.MULTILINE)
    m = pat.search(text)
    if not m:
        return ""
    start = m.end()
    nxt = re.compile(r"^##\s+", re.MULTILINE).search(text, start)
    return text[start : nxt.start()] if nxt else text[start:]


def table_rows(body: str, id_prefix: str) -> list[list[str]]:
    rows = []
    for line in body.splitlines():
        line = line.strip()
        if line.startswith(f"| {id_prefix}"):
            cells = [c.strip() for c in line.strip("|").split("|")]
            rows.append(cells)
    return rows


def main(path: Path) -> int:
    text = path.read_text(encoding="utf-8")
    no_code = strip_code_fences(text)

    func_body = section_body(text, "Functional Requirements")
    nfr_body = section_body(text, "Non-Functional Requirements")
    at_body = section_body(text, "Acceptance Tests")
    trace_body = section_body(text, "Traceability") or section_body(text, "Coherence")
    goals_body = section_body(text, "Overview") or text

    req = REQ_DEF.findall(func_body) + REQ_DEF.findall(nfr_body)
    goals = GOAL_DEF.findall(goals_body) or GOAL_DEF.findall(text)
    ucs = UC_HEAD.findall(text)

    at_rows = table_rows(at_body, "AT-")
    at_ids = [r[0] for r in at_rows]
    atreq: list[str] = []
    for r in at_rows:
        if len(r) >= 2:
            atreq += REQ_ANY.findall(r[1])
    trace = REQ_ANY.findall(trace_body)

    req_set, atreq_set, trace_set = set(req), set(atreq), set(trace)

    # 1. Structure (gating)
    missing = [s for s in REQUIRED_SECTIONS if not re.search(rf"^##\s+.*{re.escape(s)}", text, re.MULTILINE)]
    record(1, "Structure", not missing, [f"missing: {m}" for m in missing])

    # 2. Unique IDs (gating)
    dups = []
    for label, items in (("REQ", req), ("AT", at_ids), ("UC", ucs), ("GOAL", goals)):
        seen, dd = set(), set()
        for i in items:
            (dd if i in seen else seen).add(i)
        dups += [f"{label}:{d}" for d in sorted(dd)]
    record(2, "Unique IDs", not dups, dups)

    # 3. shall usage (gating)
    no_shall = []
    for body in (func_body, nfr_body):
        for line in body.splitlines():
            m = re.match(r"^\s*-\s+\*\*((?:FR|NFR)-\d+[A-Za-z]*):\*\*", line)
            if m and not SHALL.search(line):
                no_shall.append(m.group(1))
    record(3, '"shall" usage', not no_shall, no_shall)

    # 4. Atomicity flag
    flagged = []
    for body in (func_body, nfr_body):
        for line in body.splitlines():
            m = re.match(r"^\s*-\s+\*\*((?:FR|NFR)-\d+[A-Za-z]*):\*\*", line)
            if m and (len(SHALL.findall(line)) > 1):
                flagged.append(m.group(1))
    record(4, "Atomicity flag", not flagged, flagged)

    # 5. No TBDs (gating)
    tbds = [t for t in TBD.findall(text)]
    record(5, "No TBDs", not tbds, tbds)

    # 6. Vague wording (within requirement statements, excluding defined glossary terms)
    glossary = section_body(text, "Glossary")
    defined = set()
    for term in re.findall(r"\|\s*\*\*([^*]+)\*\*\s*\|", glossary):
        for part in term.split("/"):
            defined.add(part.strip().lower())
    hits = []
    for body in (func_body, nfr_body):
        for line in body.splitlines():
            m = re.match(r"^\s*-\s+\*\*((?:FR|NFR)-\d+[A-Za-z]*):\*\*", line)
            if not m:
                continue
            for w in VAGUE.findall(line):
                if w.lower() not in defined:
                    hits.append(f"{m.group(1)}:{w.lower()}")
    record(6, "Vague wording", not hits, sorted(set(hits)))

    # 7. AT coverage (gating)
    uncovered = sorted(req_set - atreq_set)
    record(7, "AT coverage", not uncovered, [f"uncovered: {u}" for u in uncovered])

    # 8. Traceability (gating)
    untraced = sorted(req_set - trace_set)
    dangling = sorted(trace_set - req_set)
    keyed = bool(GOAL_ANY.search(trace_body))
    ok8 = not untraced and not dangling and keyed
    ev8 = [f"untraced: {untraced}", f"dangling: {dangling}", f"rows keyed by goal: {keyed}"]
    record(8, "Traceability", ok8, ev8)

    # 9. Use-case completeness
    uc_blocks = re.split(r"^###\s+UC-\d+", text, flags=re.MULTILINE)[1:]
    uc_problems = []
    for uc_id, block in zip(ucs, uc_blocks):
        miss = [lbl for lbl in UC_LABELS if lbl.lower() not in block.lower()]
        if miss:
            uc_problems.append(f"{uc_id} missing {miss}")
    record(9, "Use-case completeness", not uc_problems, uc_problems)

    # 10. AT row format
    bad_rows = []
    for r in at_rows:
        if len(r) < 5 or not all(c for c in r[1:5]) or not REQ_ANY.search(r[1]):
            bad_rows.append(r[0] if r else "?")
    record(10, "AT row format", not bad_rows, bad_rows)

    # Report
    print(f"SRS: {path}")
    print(f"REQ ({len(req_set)}): {sorted(req_set)}")
    print(f"ATREQ ({len(atreq_set)}): {sorted(atreq_set)}")
    print(f"TRACE ({len(trace_set)}): {sorted(trace_set)}")
    print(f"GOALS ({len(set(goals))}): {sorted(set(goals))}")
    print(f"UCS ({len(ucs)}): {ucs}\n")

    gating_fail = False
    for num, name, ok, ev in results:
        gate = " (gating)" if num in GATING else ""
        status = "PASS" if ok else "FAIL"
        print(f"[{status}] {num}. {name}{gate}")
        if not ok:
            for e in ev:
                print(f"        - {e}")
            if num in GATING:
                gating_fail = True

    print()
    print("VERDICT:", "FAIL" if gating_fail else "PASS")
    return 1 if gating_fail else 0


if __name__ == "__main__":
    if len(sys.argv) != 2:
        print("usage: python tools/spec_check.py path/to/srs.md", file=sys.stderr)
        sys.exit(2)
    sys.exit(main(Path(sys.argv[1])))
