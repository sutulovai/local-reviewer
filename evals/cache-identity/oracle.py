import sys
from pathlib import Path


def check(checkout):
    sys.path.insert(0, str(checkout.resolve()))
    from export import Exports, download

    exports = Exports()
    first = download(exports, "invoice", "en")
    actual = download(exports, "invoice", "de")
    print(f"first={first} expected=de:invoice actual={actual}")
    return first == "en:invoice" and actual == "de:invoice"


if __name__ == "__main__":
    raise SystemExit(0 if check(Path(sys.argv[1])) else 1)
