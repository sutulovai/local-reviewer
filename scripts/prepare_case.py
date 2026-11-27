import argparse
import os
import shutil
import subprocess
from pathlib import Path


CASE = Path(__file__).resolve().parents[1] / "evals" / "cache-identity"


def prepare(revision, destination):
    destination.mkdir(parents=True, exist_ok=False)
    shutil.copyfile(CASE / "export.py", destination / "export.py")
    shutil.copyfile(CASE / revision / "cache.py", destination / "cache.py")
    env = {key: value for key, value in os.environ.items() if not key.startswith("GIT_")}
    env.update(GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1")
    for args in (
        ["init", "--template=", "-b", "main"],
        ["add", "--", "cache.py", "export.py"],
        ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
         "commit", "-m", "Add document export"],
    ):
        subprocess.run(["git", *args], cwd=destination, env=env, check=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Prepare one isolated export review checkout.")
    parser.add_argument("revision", choices=["faulty", "fixed"])
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    prepare(args.revision, args.destination)
