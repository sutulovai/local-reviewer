from cache import Exports


def download(exports: Exports, document: str, locale: str) -> str:
    return exports.get(document, locale)
