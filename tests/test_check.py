import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
CASE = ROOT / "evals" / "cache-identity"
sys.path.insert(0, str(ROOT / "scripts"))
from check import check_reference_boundary, find_untagged_comments


class CommentPolicyTests(unittest.TestCase):
    def test_untagged_comment_is_reported_with_path_and_line(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "src").mkdir()
            (root / "src" / "sample.ts").write_text("export const x = 1\n// polish later\n")
            self.assertEqual(
                find_untagged_comments(root),
                ["src/sample.ts:2: comment without a reason tag"],
            )

    def test_reason_tags_and_test_labels_pass(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "src").mkdir()
            (root / "tests").mkdir()
            (root / "src" / "gate.ts").write_text(
                "// WORKAROUND: upstream rejects empty ids\n"
                "// EXTERNAL: host injects the header\n"
                "// INVARIANT: count never exceeds capacity\n"
                "// INCIDENT: 2026-11-27 duplicate sends\n"
            )
            (root / "tests" / "test_gate.py").write_text(
                "# given an empty cart\n# when an item is added\n# then the count is one\n"
            )
            self.assertEqual(find_untagged_comments(root), [])

    def test_block_comment_is_reported_on_each_line(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "src").mkdir()
            (root / "src" / "sample.mjs").write_text("/* first\n   second\n*/\n")
            self.assertEqual(
                find_untagged_comments(root),
                [
                    "src/sample.mjs:1: comment without a reason tag",
                    "src/sample.mjs:2: comment without a reason tag",
                    "src/sample.mjs:3: comment without a reason tag",
                ],
            )

    def test_url_inside_a_string_is_not_reported(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "src").mkdir()
            (root / "src" / "sample.js").write_text(
                'const u = "https://example.invalid/x";\n'
            )
            self.assertEqual(find_untagged_comments(root), [])

    def test_shebang_is_not_reported(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "scripts").mkdir()
            (root / "scripts" / "tool.py").write_text("#!/usr/bin/env python3\nprint(1)\n")
            self.assertEqual(find_untagged_comments(root), [])


class PublicFixtureTests(unittest.TestCase):
    def test_force_tracked_reference_fails_the_public_check(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            subprocess.run(["git", "init", "--template="], cwd=root, check=True)
            (root / ".gitignore").write_text("/reference/\n")
            (root / "reference").mkdir()
            sample = root / "reference" / "example"
            sample.write_text("local only")
            check_reference_boundary(root)
            subprocess.run(["git", "add", "-f", "--", "reference/example"], cwd=root, check=True)
            with self.assertRaisesRegex(ValueError, "tracked"):
                check_reference_boundary(root)

    def test_blind_snapshots_have_opposite_observable_results(self):
        with tempfile.TemporaryDirectory() as directory:
            for revision, expected in (("faulty", 1), ("fixed", 0)):
                with self.subTest(revision=revision):
                    target = Path(directory) / revision / "checkout"
                    subprocess.run(
                        [sys.executable, ROOT / "scripts/prepare_case.py", revision, target],
                        check=True,
                    )
                    files = subprocess.check_output(
                        ["git", "ls-files"], cwd=target, text=True
                    ).splitlines()
                    self.assertEqual(files, ["cache.py", "export.py"])
                    self.assertEqual(subprocess.check_output(["git", "status", "--porcelain"], cwd=target), b"")
                    result = subprocess.run(
                        [sys.executable, "-B", CASE / "oracle.py", target],
                        capture_output=True, text=True,
                    )
                    self.assertEqual(result.returncode, expected, result.stderr)
                    self.assertIn("expected=de:invoice", result.stdout)
                    self.assertIn(f"actual={'de' if revision == 'fixed' else 'en'}:invoice", result.stdout)

    def test_existing_destination_is_preserved(self):
        with tempfile.TemporaryDirectory() as directory:
            sentinel = Path(directory) / "keep.txt"
            sentinel.write_text("keep")
            result = subprocess.run(
                [sys.executable, ROOT / "scripts/prepare_case.py", "fixed", directory],
                capture_output=True, text=True,
            )
            self.assertNotEqual(result.returncode, 0)
            self.assertEqual(list(Path(directory).iterdir()), [sentinel])

    def test_destination_inside_plugin_repository_is_refused(self):
        for target in (ROOT, ROOT / "evals" / "cache-identity" / "scratch"):
            with self.subTest(target=str(target)):
                result = subprocess.run(
                    [sys.executable, ROOT / "scripts/prepare_case.py", "fixed", target],
                    capture_output=True, text=True,
                )
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("inside the plugin repository", result.stderr)
                self.assertFalse(target.joinpath("cache.py").exists())
