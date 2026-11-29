import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
PREPARE = ROOT / "scripts" / "prepare_case.py"

ORACLE = (
    "import sys\n"
    "sys.path.insert(0, sys.argv[1])\n"
    "from core import value\n"
    "print('expected=42 actual=' + str(value))\n"
    "raise SystemExit(0 if value == 42 else 1)\n"
)


def build_case(root, name, faulty_value, fixed_value, extra_faulty=None):
    case = root / name
    (case / "faulty").mkdir(parents=True)
    (case / "fixed").mkdir(parents=True)
    (case / "shared.py").write_text("name = 'fixture'\n")
    (case / "faulty" / "core.py").write_text(f"value = {faulty_value}\n")
    (case / "fixed" / "core.py").write_text(f"value = {fixed_value}\n")
    (case / "oracle.py").write_text(ORACLE)
    if extra_faulty is not None:
        (case / "faulty" / extra_faulty).write_text("answer\n")
    return case


def run_pair(case, destination, *extra):
    return subprocess.run(
        [sys.executable, "-B", str(PREPARE), "pair", str(case), str(destination), *extra],
        capture_output=True,
        text=True,
    )


def oracle_template(case):
    return f"{sys.executable} -B {case / 'oracle.py'} {{checkout}}"


class PairAdmissionTests(unittest.TestCase):
    def test_pair_admitted_when_oracle_separates(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            case = build_case(root, "42-fixture-case", 41, 42)
            destination = root / "pair"
            result = run_pair(
                case, destination, "--oracle", oracle_template(case), "--oracle-marker", "expected=42"
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            record_text = (destination / "admission.json").read_text()
            record = json.loads(record_text)
            self.assertEqual(record["outcome"], "admitted")
            self.assertEqual(record["reason"], "oracle separated the pair")
            self.assertEqual(record["arms"]["faulty"]["inventory"], ["core.py", "shared.py"])
            self.assertEqual(record["arms"]["fixed"]["inventory"], ["core.py", "shared.py"])
            self.assertEqual(record["arms"]["faulty"]["oracleExit"], 1)
            self.assertEqual(record["arms"]["fixed"]["oracleExit"], 0)
            self.assertEqual(record["arms"]["faulty"]["leaks"], [])
            self.assertNotIn(str(root), record_text)
            for revision in ("faulty", "fixed"):
                snapshot = destination / revision
                self.assertFalse(
                    (snapshot / "__pycache__").exists(),
                    f"oracle left bytecode cache in {revision} snapshot",
                )

    def test_pair_not_admitted_when_fixed_fails(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            case = build_case(root, "42-fixture-case", 41, 43)
            destination = root / "pair"
            result = run_pair(case, destination, "--oracle", oracle_template(case))
            self.assertNotEqual(result.returncode, 0)
            record = json.loads((destination / "admission.json").read_text())
            self.assertEqual(record["outcome"], "rejected")
            self.assertEqual(record["reason"], "fixed arm fails the oracle")

    def test_pair_not_admitted_when_faulty_passes_or_oracle_missing(self):
        for faulty_value, with_oracle, expected_reason in (
            (42, True, "faulty arm passes the oracle"),
            (41, False, "no deterministic oracle declared; pair not admitted"),
        ):
            with self.subTest(faulty_value=faulty_value):
                with tempfile.TemporaryDirectory() as directory:
                    root = Path(directory)
                    case = build_case(root, "42-fixture-case", faulty_value, 42)
                    destination = root / "pair"
                    extra = ["--oracle", oracle_template(case)] if with_oracle else []
                    result = run_pair(case, destination, *extra)
                    self.assertNotEqual(result.returncode, 0)
                    record = json.loads((destination / "admission.json").read_text())
                    self.assertEqual(record["outcome"], "rejected")
                    self.assertEqual(record["reason"], expected_reason)

    def test_leak_check_fails_on_answer_bearing_artifact(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            case = build_case(root, "42-fixture-case", 41, 42, extra_faulty="ORACLE.md")
            destination = root / "pair"
            result = run_pair(case, destination, "--oracle", oracle_template(case))
            self.assertNotEqual(result.returncode, 0)
            record = json.loads((destination / "admission.json").read_text())
            self.assertEqual(record["outcome"], "rejected")
            self.assertEqual(record["reason"], "ground truth leaked into the reviewer-visible inventory")
            self.assertTrue(
                any("ORACLE.md" in leak for leak in record["arms"]["faulty"]["leaks"]),
                record["arms"]["faulty"]["leaks"],
            )
            check = subprocess.run(
                [sys.executable, "-B", str(PREPARE), "leak-check", str(destination / "faulty")],
                capture_output=True,
                text=True,
            )
            self.assertNotEqual(check.returncode, 0)
            self.assertIn("ORACLE.md", check.stdout)

    def test_case_32_is_excluded_until_its_owner_acts(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            case = build_case(root, "32-fixture-case", 41, 42)
            destination = root / "pair"
            result = run_pair(case, destination, "--oracle", oracle_template(case))
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("case 32", result.stderr)
            self.assertIn("reclassifies or repairs", result.stderr)
            self.assertFalse(destination.exists())


if __name__ == "__main__":
    unittest.main()
