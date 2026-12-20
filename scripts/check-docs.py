#!/usr/bin/env python3
"""Documentation checks for trapez-matrix-core.

Smaller than the client's, on purpose: this repository has no roadmap of its
own and no user-facing features to over-promise. Two checks:

1. Every internal link resolves — the file exists, and where the link carries
   a `#fragment`, the target has that heading.
2. Every module the README's table names exists in `src/`, and every module in
   `src/` is in the table. The README is a map of this library; a map with a
   road that is not there, or a road that is not on the map, is worse than
   none.

Exits non-zero when something is wrong. `--github` adds Actions annotations.
"""

import argparse
import pathlib
import re
import sys

SKIP = {"node_modules", ".git", "dist", "coverage"}
# Not modules in the sense the README's table means.
NOT_MODULES = {"index", "types"}


def slug(text: str) -> str:
    """GitHub's heading-anchor algorithm."""
    text = text.strip().lower()
    text = re.sub(r"[^\w\s-]", "", text)
    return text.replace(" ", "-")


def anchors(path: pathlib.Path) -> set[str]:
    return {
        slug(m.group(1))
        for line in path.read_text(encoding="utf-8").splitlines()
        if (m := re.match(r"^#{1,6}\s+(.*)$", line))
    }


def markdown_files(root: pathlib.Path) -> list[pathlib.Path]:
    return sorted(p for p in root.rglob("*.md") if not SKIP.intersection(p.parts))


def check_links(docs: list[pathlib.Path]) -> list[str]:
    problems = []
    for doc in docs:
        for link in re.findall(r"\]\(([^)\s]+)\)", doc.read_text(encoding="utf-8")):
            if link.startswith(("http://", "https://", "mailto:", "#")):
                continue
            path_part, _, frag = link.partition("#")
            if not path_part:
                continue
            target = (doc.parent / path_part).resolve()
            if not target.exists():
                problems.append(f"{doc}: {link} → file not found")
            elif frag and target.suffix == ".md" and frag not in anchors(target):
                problems.append(f"{doc}: {link} → no such heading")
    return problems


def check_module_table(root: pathlib.Path) -> list[str]:
    readme = root / "README.md"
    if not readme.is_file():
        return ["README.md is missing"]

    listed = set(re.findall(r"^\| `([a-z]+)` \|", readme.read_text(encoding="utf-8"), re.M))
    present = {
        p.stem
        for p in (root / "src").glob("*.ts")
        if not p.name.endswith(".test.ts") and p.stem not in NOT_MODULES
    }

    problems = []
    for missing in sorted(listed - present):
        problems.append(
            f"README.md names a module `{missing}` that does not exist in src/."
        )
    for unlisted in sorted(present - listed):
        problems.append(
            f"src/{unlisted}.ts exists but the README's table does not mention it. "
            f"Add a row saying what it answers."
        )
    return problems


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--github", action="store_true")
    args = parser.parse_args()

    root = pathlib.Path(__file__).resolve().parent.parent
    docs = markdown_files(root)
    problems = check_links(docs) + check_module_table(root)

    for problem in problems:
        if args.github:
            print(f"::error::{problem}")
        print(problem, file=sys.stderr)

    if problems:
        return 1

    print(f"Checked {len(docs)} documents: every internal link resolves, and the "
          f"README's module table matches src/.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
