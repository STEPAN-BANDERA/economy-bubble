"""Downloads Craft of Exile's data files, for the crafting data builds (fetch_craft_data.py, fetch_craft_data_poe2.py) and
craft_of_exile_new_site.py. Both its sites write their data as "variable = {...};"."""
import json
import time
import urllib.request
from pathlib import Path

from text_files import read_utf8

CACHE = Path(__file__).resolve().parent.parent / ".cache" / "coe"
OLD_SITE = "https://www.craftofexile.com/"
UA = "Mozilla/5.0 (faustus-ledger crafting data build)"


def cached_file(url, cache_name):
    """A page or file as text, from .cache/coe/ when under six hours old."""
    CACHE.mkdir(parents=True, exist_ok=True)
    path = CACHE / cache_name
    if not path.exists() or time.time() - path.stat().st_mtime > 6 * 3600:
        req = urllib.request.Request(url, headers={"User-Agent": UA})
        with urllib.request.urlopen(req, timeout=120) as r:
            path.write_bytes(r.read())
    return read_utf8(path)


def parse_site_file(text):
    """The JSON in one of the data files."""
    return json.loads(text[text.index("=") + 1:].rstrip().rstrip(";"))


def fetch_site_file(site_path, cache_name):
    """One of the old site's data files as JSON."""
    return parse_site_file(cached_file(OLD_SITE + site_path, cache_name))
