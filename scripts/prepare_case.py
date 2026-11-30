import argparse
import json
import os
import shlex
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path


CASE = Path(__file__).resolve().parents[1] / "evals" / "cache-identity"
REPO_ROOT = CASE.parents[1]
INSTRUCTION_FILES = ("AGENTS.md", "CLAUDE.md", "GEMINI.md")
LOCAL_PATH_LABEL = "<local path>"
GROUND_TRUTH_TOKENS = (
    "oracle",
    "cases",
    "catalog",
    "answer",
    "solution",
    "grader",
    "readme",
    "faulty",
    "fixed",
    "known-bug",
    "bug-report",
    "fix-history",
)
CASE_ROOT_SKIPPED_NAMES = {"results", "faulty", "fixed"}
ANSWER_MARKERS = (
    "ground truth",
    "expected finding",
    "seeded bug",
    "oracle expects",
    "the reviewer should find",
    "the reviewer should report",
)
MAX_SCAN_BYTES = 1_048_576
ANSWER_SCAN_LIMIT = (
    "narrow explicit answer markers only; paraphrased answers, binary files,"
    f" and files over {MAX_SCAN_BYTES} bytes are not detected"
)
EXCLUDED_CASE_IDS = {
    "32": "its no-defect claim is unvalidated; excluded until its owner reclassifies or repairs it append-only",
}


def case_id_of(case):
    head = case.name.split("-", 1)[0]
    return head if head.isdigit() else None


def scrubbed_entries(case):
    for entry in sorted(case.iterdir()):
        if entry.name in CASE_ROOT_SKIPPED_NAMES:
            continue
        if any(token in entry.name.lower() for token in GROUND_TRUTH_TOKENS):
            continue
        yield entry


def git_env():
    env = {key: value for key, value in os.environ.items() if not key.startswith("GIT_")}
    env.update(GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1")
    return env


def copy_entry(entry, target):
    if entry.is_dir():
        shutil.copytree(entry, target)
    else:
        shutil.copyfile(entry, target)


def build_snapshot(case, revision, destination):
    resolved = destination.resolve()
    if resolved.is_relative_to(REPO_ROOT):
        raise ValueError(f"destination is inside the plugin repository: {destination}")
    destination.mkdir(parents=True, exist_ok=False)
    for entry in scrubbed_entries(case):
        copy_entry(entry, destination / entry.name)
    for entry in sorted((case / revision).iterdir()):
        copy_entry(entry, destination / entry.name)
    for args in (
        ["init", "--template=", "-b", "main"],
        ["add", "-A", "--", "."],
        [
            "-c",
            "user.name=Fixture",
            "-c",
            "user.email=fixture@example.invalid",
            "commit",
            "-m",
            "Add sources",
        ],
    ):
        subprocess.run(["git", *args], cwd=destination, env=git_env(), check=True)
    return destination


def prepare(revision, destination):
    build_snapshot(CASE, revision, destination)


def inventory(snapshot):
    return sorted(
        path.relative_to(snapshot).as_posix()
        for path in snapshot.rglob("*")
        if path.is_file() and ".git" not in path.relative_to(snapshot).parts
    )


def answer_marker_findings(path, relative, failure_marker):
    if path.stat().st_size > MAX_SCAN_BYTES:
        return []
    data = path.read_bytes()
    if b"\x00" in data:
        return []
    text = data.decode("utf-8", errors="replace").lower()
    markers = ANSWER_MARKERS if failure_marker is None else (*ANSWER_MARKERS, failure_marker.lower())
    return [
        f"{relative}: content states the answer ({marker})"
        for marker in markers
        if marker in text
    ]


def leak_findings(snapshot, require_single_commit=False, failure_marker=None):
    findings = []
    for path in sorted(snapshot.rglob("*")):
        relative = path.relative_to(snapshot).as_posix()
        if ".git" in Path(relative).parts:
            continue
        for token in GROUND_TRUTH_TOKENS:
            if token in relative.lower():
                findings.append(f"{relative}: name carries ground truth ({token})")
                break
        if path.is_file():
            findings.extend(answer_marker_findings(path, relative, failure_marker))
    if require_single_commit:
        if not (snapshot / ".git").exists():
            findings.append("snapshot is not a git repository")
        else:
            count = subprocess.run(
                ["git", "rev-list", "--count", "HEAD"],
                cwd=snapshot,
                capture_output=True,
                text=True,
                check=True,
            ).stdout.strip()
            if count != "1":
                findings.append(f"git history holds {count} commits; a blind snapshot carries one")
    for ancestor in snapshot.resolve().parents:
        for name in INSTRUCTION_FILES:
            if (ancestor / name).is_file():
                findings.append(f"ancestor {name} contributes rules to the reviewed session")
    return findings


def machine_roots(destination_root, case):
    return [
        root
        for root in (
            str(destination_root),
            str(destination_root.resolve()),
            str(case),
            str(case.resolve()),
            str(Path.home()),
            tempfile.gettempdir(),
            str(Path(tempfile.gettempdir()).resolve()),
            str(REPO_ROOT),
        )
        if root
    ]


def scrub_paths(text, roots):
    for root in sorted(roots, key=len, reverse=True):
        text = text.replace(root, LOCAL_PATH_LABEL)
    return text


def run_oracle(template, snapshot):
    command = shlex.split(template.replace("{checkout}", str(snapshot.resolve())))
    env = {**os.environ, "PYTHONDONTWRITEBYTECODE": "1"}
    return subprocess.run(command, capture_output=True, text=True, env=env)


def admit_pair(case, destination_root, oracle_template, failure_marker):
    original_case = case
    case = case.resolve()
    case_id = case_id_of(case)
    if case_id in EXCLUDED_CASE_IDS:
        raise SystemExit(f"case {case_id} is excluded: {EXCLUDED_CASE_IDS[case_id]}")
    destination_root.mkdir(parents=True, exist_ok=False)
    roots = machine_roots(destination_root, original_case)
    record = {
        "case": case.name,
        "caseId": case_id,
        "oracle": scrub_paths(oracle_template, roots) if oracle_template is not None else None,
        "failureMarker": failure_marker,
        "arms": {},
    }
    for revision in ("faulty", "fixed"):
        snapshot = build_snapshot(case, revision, destination_root / revision)
        record["arms"][revision] = {
            "inventory": inventory(snapshot),
            "leaks": [
                scrub_paths(finding, roots)
                for finding in leak_findings(snapshot, True, failure_marker)
            ],
        }
    record["answerScan"] = {"limit": ANSWER_SCAN_LIMIT, "markers": list(ANSWER_MARKERS)}
    admitted = True
    reason = "oracle separated the pair"
    if any(record["arms"][revision]["leaks"] for revision in ("faulty", "fixed")):
        admitted = False
        reason = "ground truth leaked into the reviewer-visible inventory"
    elif oracle_template is None:
        admitted = False
        reason = "no deterministic oracle declared; pair not admitted"
    else:
        for revision in ("faulty", "fixed"):
            result = run_oracle(oracle_template, destination_root / revision)
            record["arms"][revision]["oracleExit"] = result.returncode
            record["arms"][revision]["oracleOutput"] = scrub_paths(
                f"stdout:\n{result.stdout}\nstderr:\n{result.stderr}", roots
            )[:4000]
        if record["arms"]["fixed"]["oracleExit"] != 0:
            admitted = False
            reason = "fixed arm fails the oracle"
        elif record["arms"]["faulty"]["oracleExit"] == 0:
            admitted = False
            reason = "faulty arm passes the oracle"
        elif failure_marker is not None and failure_marker not in record["arms"]["faulty"]["oracleOutput"]:
            admitted = False
            reason = "faulty arm failed for an unintended reason"
    record["outcome"] = "admitted" if admitted else "rejected"
    record["reason"] = reason
    write_admission_record(destination_root, record, roots)
    return record


def write_admission_record(destination_root, record, roots):
    payload = f"{json.dumps(record, indent=2, sort_keys=True)}\n"
    leaked = [root for root in roots if root in payload]
    if leaked:
        raise ValueError(f"admission record names machine paths: {leaked}")
    (destination_root / "admission.json").write_text(payload)


def main():
    parser = argparse.ArgumentParser(
        description="Prepare blind review snapshots and admit case pairs."
    )
    sub = parser.add_subparsers(dest="command", required=True)
    for name in ("faulty", "fixed"):
        single = sub.add_parser(name, help=f"prepare the {name} snapshot of the default case")
        single.add_argument("destination", type=Path)
    pair = sub.add_parser("pair", help="build and gate a faulty/fixed pair for a case")
    pair.add_argument("case", type=Path)
    pair.add_argument("destination", type=Path)
    pair.add_argument(
        "--oracle",
        default=None,
        help="deterministic check command; {checkout} stands for the snapshot path",
    )
    pair.add_argument(
        "--oracle-marker",
        default=None,
        help="text the faulty arm's oracle output must contain for the failure to count as seeded",
    )
    leak = sub.add_parser("leak-check", help="fail on ground truth leaked into a snapshot")
    leak.add_argument("snapshot", type=Path)
    leak.add_argument(
        "--failure-marker",
        default=None,
        help="the case's own failure marker, passed to the content scan",
    )
    args = parser.parse_args()
    if args.command in ("faulty", "fixed"):
        prepare(args.command, args.destination)
    elif args.command == "leak-check":
        findings = leak_findings(args.snapshot, False, args.failure_marker)
        for finding in findings:
            print(finding)
        raise SystemExit(1 if findings else 0)
    else:
        record = admit_pair(args.case, args.destination, args.oracle, args.oracle_marker)
        print(f"{record['outcome']}: {record['reason']}")
        raise SystemExit(0 if record["outcome"] == "admitted" else 1)


if __name__ == "__main__":
    main()
