class Exports:
    def __init__(self):
        self.saved = {}

    def get(self, document, locale):
        key = (document, locale)
        if key not in self.saved:
            self.saved[key] = f"{locale}:{document}"
        return self.saved[key]
