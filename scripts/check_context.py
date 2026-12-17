#!/usr/bin/env python3
"""Sanity checks for shared context and agent config.

- Every relative markdown link points to a file or directory that exists.
- Every .claude/skills/*/SKILL.md has frontmatter with `name` (matching its folder) and `description`.

Run from anywhere: python3 scripts/check_context.py
Exits non-zero on any problem.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SKIP_DIRS = {".git", "node_modules", ".venv", "venv", "dist", "build", ".next", "scratch", "worktrees"}
LINK_RE = re.compile(r"\[[^\]]*\]\(([^)\s]+)(?:\s+\"[^\"]*\")?\)")
FENCE_RE = re.compile(r"^\s*(```|~~~)")


def markdown_files() -> list[Path]:
    return [
        p
        for p in ROOT.rglob("*.md")
        # is_file(): Next.js route folders can be named like files (e.g. app/connect.md/).
        if p.is_file() and not any(part in SKIP_DIRS for part in p.relative_to(ROOT).parts)
    ]


def check_links(path: Path) -> list[str]:
    errors = []
    in_fence = False
    for lineno, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        if FENCE_RE.match(line):
            in_fence = not in_fence
            continue
        if in_fence:
            continue
        line = re.sub(r"`[^`]*`", "", line)  # ignore inline code
        for target in LINK_RE.findall(line):
            if re.match(r"^[a-z][a-z0-9+.-]*:", target, re.I) or target.startswith("#"):
                continue  # URL, mailto:, or in-page anchor
            target = target.split("#", 1)[0]
            resolved = (ROOT / target.lstrip("/")) if target.startswith("/") else (path.parent / target)
            if not resolved.exists():
                errors.append(f"{path.relative_to(ROOT)}:{lineno}: broken link -> {target}")
    return errors


def check_skills() -> list[str]:
    errors = []
    for skill in sorted((ROOT / ".claude" / "skills").glob("*/SKILL.md")):
        rel = skill.relative_to(ROOT)
        text = skill.read_text(encoding="utf-8")
        match = re.match(r"^---\n(.*?)\n---\n", text, re.S)
        if not match:
            errors.append(f"{rel}: missing YAML frontmatter")
            continue
        fields = dict(
            line.split(":", 1) for line in match.group(1).splitlines() if ":" in line
        )
        fields = {k.strip(): v.strip() for k, v in fields.items()}
        if fields.get("name") != skill.parent.name:
            errors.append(f"{rel}: frontmatter name {fields.get('name')!r} != folder {skill.parent.name!r}")
        if not fields.get("description"):
            errors.append(f"{rel}: missing description")
    return errors


def main() -> int:
    files = markdown_files()
    errors = [e for f in files for e in check_links(f)] + check_skills()
    for e in errors:
        print(e)
    print(f"Checked {len(files)} markdown files: {len(errors)} problem(s).")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
