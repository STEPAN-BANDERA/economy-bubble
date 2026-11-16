"""Reading tables from Grinding Gear Games' game files with pathofexile-dat (the same pipeline as
scripts/fetch_exchange_items.py), for the Build maker's data scripts and the Expedition runes (PoE 2).

    tables = export_tables("poe1-skills", [{"name": "ActiveSkills", "columns": [...]}, ...])

Each export lives in its own folder under .cache/dat. An export of the current patch is reused; when GGG's patch
server can't be reached, the last export is used (skill rules and passives change only with patches).
"""
import json
import os
import subprocess
from pathlib import Path

from fetch_exchange_items import CDN_FIX, POE2_REAL_MAJOR, current_patch, dat_cli_path
from text_files import read_utf8, write_utf8

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / ".cache" / "dat"


def table_file(work, name):
    return work / "tables" / "English" / f"{name}.json"


def cached_patch(work, tables):
    config = work / "config.json"
    if not config.exists():
        return None
    saved = json.loads(read_utf8(config))
    if saved.get("tables") != tables:
        return None  # asked for other tables or columns than last time
    for table in tables:
        if not table_file(work, table["name"]).exists():
            return None
    return saved.get("patch")


def read_tables(work, tables):
    read = {}
    for table in tables:
        read[table["name"]] = json.loads(read_utf8(table_file(work, table["name"])))
    return read


def export_tables(work_name, tables, game="poe1"):
    """(patch, {table name: rows}) for the game's current patch."""
    work = CACHE / work_name
    previous_patch = cached_patch(work, tables)
    try:
        patch = current_patch(game)
    except OSError as error:
        if previous_patch is None:
            raise
        print(f"  patch server unreachable ({error}); using the game files of patch {previous_patch}")
        return previous_patch, read_tables(work, tables)
    if patch == previous_patch:
        return patch, read_tables(work, tables)
    work.mkdir(parents=True, exist_ok=True)
    write_utf8(work / "config.json", json.dumps({"patch": patch, "translations": ["English"], "tables": tables}, indent=1))
    environment = dict(os.environ)
    environment["NODE_OPTIONS"] = f"--import {CDN_FIX.as_uri()}"
    # dat_preload.mjs needs PoE 2's real major version; current_patch() has just read it. PoE 1 ignores it.
    environment["POE2_REAL_MAJOR"] = POE2_REAL_MAJOR[0]
    cli = dat_cli_path()
    if not cli.exists():
        raise RuntimeError(f"{cli} is missing; run npm install first")
    subprocess.run([str(cli)], cwd=work, check=True, env=environment)
    return patch, read_tables(work, tables)


# ---------- whole files ----------
# Some game files are read whole: a table whose columns the schema doesn't name, or the stat description files.
# pathofexile-dat saves "Data/AlternateTreeVersions.datc64" as files/Data@AlternateTreeVersions.datc64.

def exported_file(work, game_path):
    return work / "files" / game_path.replace("/", "@")


def cached_files_patch(work, game_paths):
    config = work / "config.json"
    if not config.exists():
        return None
    saved = json.loads(read_utf8(config))
    if saved.get("files") != game_paths:
        return None
    for game_path in game_paths:
        if not exported_file(work, game_path).exists():
            return None
    return saved.get("patch")


def read_files(work, game_paths):
    return {game_path: exported_file(work, game_path).read_bytes() for game_path in game_paths}


def export_files(work_name, game_paths):
    """(patch, {game path: bytes}) for PoE 1's current patch, cached like export_tables."""
    work = CACHE / work_name
    previous_patch = cached_files_patch(work, game_paths)
    try:
        patch = current_patch("poe1")
    except OSError as error:
        if previous_patch is None:
            raise
        print(f"  patch server unreachable ({error}); using the game files of patch {previous_patch}")
        return previous_patch, read_files(work, game_paths)
    if patch == previous_patch:
        return patch, read_files(work, game_paths)
    work.mkdir(parents=True, exist_ok=True)
    write_utf8(work / "config.json", json.dumps({"patch": patch, "files": game_paths}, indent=1))
    environment = dict(os.environ)
    environment["NODE_OPTIONS"] = f"--import {CDN_FIX.as_uri()}"
    cli = dat_cli_path()
    if not cli.exists():
        raise RuntimeError(f"{cli} is missing; run npm install first")
    subprocess.run([str(cli)], cwd=work, check=True, env=environment)
    return patch, read_files(work, game_paths)
