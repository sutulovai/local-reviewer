import os
import subprocess
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]

COMMENT_BASES = ("src", "test", "tests", "scripts", ".agents")
CODE_SUFFIXES = {".ts", ".mjs", ".js", ".py"}
SKIPPED_DIRS = {"node_modules", "dist", "reference", ".git"}
REASON_TAGS = ("WORKAROUND:", "EXTERNAL:", "INVARIANT:", "INCIDENT:")
TEST_LABELS = ("given", "when", "then")


def is_permitted(text, is_test_file):
    stripped = text.lstrip()
    if stripped.startswith(REASON_TAGS):
        return True
    return is_test_file and stripped.startswith(TEST_LABELS)


def comment_findings(root, path):
    findings = []
    in_block = False
    is_test_file = "test" in path.name.lower()
    for number, line in enumerate(path.read_text().splitlines(), start=1):
        stripped = line.strip()
        if number == 1 and stripped.startswith("#!"):
            continue
        if in_block:
            in_block = "*/" not in stripped
            text = stripped.lstrip("*/")
        elif stripped.startswith("//"):
            text = stripped[2:]
        elif stripped.startswith("#"):
            text = stripped[1:]
        elif stripped.startswith("/*"):
            in_block = "*/" not in stripped
            text = stripped[2:]
        else:
            continue
        if is_permitted(text, is_test_file):
            continue
        findings.append(f"{path.relative_to(root).as_posix()}:{number}: comment without a reason tag")
    return findings


def find_untagged_comments(root):
    findings = []
    for base in COMMENT_BASES:
        for dirpath, dirnames, filenames in os.walk(root / base):
            dirnames[:] = sorted(d for d in dirnames if d not in SKIPPED_DIRS)
            for name in sorted(filenames):
                path = Path(dirpath) / name
                if path.suffix not in CODE_SUFFIXES:
                    continue
                findings.extend(comment_findings(root, path))
    return findings


def check_no_default_comments(root):
    findings = find_untagged_comments(root)
    if findings:
        raise ValueError("\n".join(findings))


def check_reference_boundary(root):
    if subprocess.check_output(["git", "ls-files", "-z", "--", "reference"], cwd=root):
        raise ValueError("Local reference material is tracked")
    subprocess.run(["git", "check-ignore", "--", "reference/example"], cwd=root, check=True)


if __name__ == "__main__":
    check_reference_boundary(ROOT)
    check_no_default_comments(ROOT)
    subprocess.run(["openspec", "validate", "--all", "--strict"], cwd=ROOT, check=True)
    subprocess.run([sys.executable, "-B", "-m", "unittest", "discover", "-s", "tests", "-v"],
                   cwd=ROOT, check=True)
