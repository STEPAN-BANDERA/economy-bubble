#!/usr/bin/env python3
"""Path of Building's own figures for build XML files: each file is loaded, calculated and saved again by Path of
Building Community run without its window (scripts/pob_headless.lua), so the saved copy carries PoB's PlayerStat
lines. The self test (scripts/self_test_builds.mjs) compares them with ours through scripts/compare_pob_codes.mjs.

    node scripts/run_python.mjs scripts/pob_headless.py <input folder> <output folder> [poe1|poe2]

poe2 runs Path of Building for PoE 2 (scripts/check_poe2_plans_with_pob.mjs); everything below holds for it with POB2_DIR
and %APPDATA%\\Path of Building Community (PoE2). POB_DEF_FILE names a copy of the window stand-ins to use instead of
fetching them.

Path of Building is a consultant (docs/build-maker.md, "Path of Building"): nothing it works out enters our data or
scores; it is only compared with.

Where Path of Building is found:
- POB_DIR: a folder with PoB's Lua sources (Launch.lua, Modules, Classes, Data): an installed PoB Community, or the
  src folder of a clone of https://github.com/PathOfBuildingCommunity/PathOfBuilding (MIT). On Windows the installed
  copy in %APPDATA%\\Path of Building Community is used without it.
- The Lua runtime: POB_LUAJIT, or a luajit on the PATH (Linux, macOS: install LuaJIT and the lua-utf8 module PoB
  needs). Without one, on Windows, the LuaJIT library the installed PoB ships (lua51.dll) is loaded directly.
- The window stand-ins (_SimpleGraphic.def.lua) come from PoB's repository at the installed version (its
  manifest.xml), fetched once into .cache/pob/headless/; a clone's src folder already has them.

The stand-ins' Inflate does nothing, so scripts/pob_headless.lua brings its own (zlib through LuaJIT's FFI) for the
timeless jewels' lookup tables. PoB keeps a decompressed copy of a table it has read (Data/TimelessJewelData/*.bin),
as it does when run with its window. PoB reads such a copy, whatever is in it, as long as it is newer than the
compressed table, so an empty one (left by an Inflate that gave nothing) would break that jewel in PoB's window too:
empty copies are removed after every run (remove_empty_jewel_caches; Elegant Hubris, 2026-12-11).
"""
import ctypes
import os
import re
import shutil
import subprocess
import sys
import urllib.request
from pathlib import Path

from text_files import read_utf8, use_utf8_console, write_utf8

ROOT = Path(__file__).resolve().parent.parent
DRIVER = ROOT / "scripts" / "pob_headless.lua"
HEADLESS_CACHE = ROOT / ".cache" / "pob" / "headless"
GAMES = {
    "poe1": {"variable": "POB_DIR", "installed": "Path of Building Community", "repository": "PathOfBuilding", "cache": ""},
    "poe2": {"variable": "POB2_DIR", "installed": "Path of Building Community (PoE2)", "repository": "PathOfBuilding-PoE2",
             "cache": "poe2-"},
}
DEFINITIONS_URL = "https://raw.githubusercontent.com/PathOfBuildingCommunity/{repository}/{tag}/src/_SimpleGraphic.def.lua"


def pob_folder(game="poe1"):
    """The folder with PoB's Lua sources, or None."""
    configured = os.environ.get(GAMES[game]["variable"])
    if configured:
        return Path(configured)
    if sys.platform == "win32" and os.environ.get("APPDATA"):
        installed = Path(os.environ["APPDATA"]) / GAMES[game]["installed"]
        if (installed / "Launch.lua").exists():
            return installed
    return None


def installed_version(folder):
    """The version an installed PoB names in its manifest.xml ("2.69.0"), or None for a clone."""
    manifest = folder / "manifest.xml"
    if not manifest.exists():
        return None
    found = re.search(r'<Version [^>]*number="([^"]+)"', read_utf8(manifest))
    return found.group(1) if found else None


def definitions_file(folder, game="poe1"):
    """PoB's _SimpleGraphic.def.lua: the one asked for, the clone's own, else the installed version's, fetched once."""
    configured = os.environ.get("POB_DEF_FILE")
    if configured:
        return Path(configured).resolve()
    own = folder / "_SimpleGraphic.def.lua"
    if own.exists():
        return own
    version = installed_version(folder)
    if version is None:
        raise RuntimeError(f"{folder} has no _SimpleGraphic.def.lua and no manifest.xml naming its version")
    cached = HEADLESS_CACHE / (GAMES[game]["cache"] + "v" + version) / "_SimpleGraphic.def.lua"
    if not cached.exists():
        cached.parent.mkdir(parents=True, exist_ok=True)
        with urllib.request.urlopen(definitions_url(game, version), timeout=60) as response:
            write_utf8(cached, response.read().decode("utf-8"))
    return cached


def definitions_url(game, version):
    return DEFINITIONS_URL.format(repository=GAMES[game]["repository"], tag="v" + version)


def lua_path(path):
    """A path as a Lua long string, with forward slashes (Lua's io takes them on Windows too)."""
    return "[==[" + str(path).replace("\\", "/") + "]==]"


def bootstrap(definitions, list_file):
    library_suffix = "dll" if sys.platform == "win32" else "so"
    return "\n".join([
        "package.path = './?.lua;./lua/?.lua;./lua/?/init.lua;' .. package.path",
        f"package.cpath = './?.{library_suffix};' .. package.cpath",
        f"POB_DEF_FILE = {lua_path(definitions)}",
        f"POB_LIST = {lua_path(list_file)}",
        f"dofile({lua_path(DRIVER)})",
    ])


def run_with_luajit(luajit, folder, code):
    finished = subprocess.run([luajit, "-e", code], cwd=folder, capture_output=True, text=True, encoding="utf-8",
                              errors="replace")
    if finished.returncode != 0:
        raise RuntimeError("Path of Building failed: " + finished.stderr.strip()[-2000:])


def run_with_library(folder, code):
    """Windows without a luajit: the LuaJIT library the installed PoB ships, through ctypes."""
    library_file = folder / "lua51.dll"
    if not library_file.exists():
        raise RuntimeError(f"no luajit on the PATH and no {library_file}; set POB_LUAJIT")
    os.add_dll_directory(str(folder))
    previous = os.getcwd()
    os.chdir(folder)
    try:
        lua = ctypes.CDLL(str(library_file))
        lua.luaL_newstate.restype = ctypes.c_void_p
        lua.luaL_openlibs.argtypes = [ctypes.c_void_p]
        lua.luaL_loadstring.argtypes = [ctypes.c_void_p, ctypes.c_char_p]
        lua.lua_pcall.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_int, ctypes.c_int]
        lua.lua_tolstring.restype = ctypes.c_char_p
        lua.lua_tolstring.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_void_p]
        state = lua.luaL_newstate()
        lua.luaL_openlibs(state)
        if lua.luaL_loadstring(state, code.encode("utf-8")) != 0 or lua.lua_pcall(state, 0, 0, 0) != 0:
            message = lua.lua_tolstring(state, -1, None) or b"(no message)"
            raise RuntimeError("Path of Building failed: " + message.decode("utf-8", "replace"))
    finally:
        os.chdir(previous)


def calculate(input_folder, output_folder, game="poe1"):
    """Every .xml in input_folder calculated by PoB into output_folder (same names). Returns the count, or raises
    when PoB can't be run here."""
    folder = pob_folder(game)
    if folder is None:
        raise RuntimeError("Path of Building wasn't found: set " + GAMES[game]["variable"] + " to its Lua sources (see this script's notes)")
    output_folder.mkdir(parents=True, exist_ok=True)
    pairs = []
    for input_file in sorted(input_folder.glob("*.xml")):
        output_file = output_folder / input_file.name
        pairs.append(str(input_file.resolve()).replace("\\", "/") + "\t" + str(output_file.resolve()).replace("\\", "/"))
    # Beside the output folder, not in it: the folder holds only the calculated builds.
    list_file = output_folder.parent / (output_folder.name + "-inputs.txt")
    write_utf8(list_file, "\n".join(pairs) + "\n")
    code = bootstrap(definitions_file(folder, game), list_file.resolve())
    luajit = os.environ.get("POB_LUAJIT") or shutil.which("luajit")
    try:
        if luajit:
            run_with_luajit(luajit, folder, code)
        else:
            run_with_library(folder, code)
    finally:
        remove_empty_jewel_caches(folder)
    return len(pairs)


def remove_empty_jewel_caches(folder):
    """Deletes empty decompressed timeless jewel tables in PoB's folder, so PoB decompresses them again."""
    cache_folder = Path(folder) / "Data" / "TimelessJewelData"
    if not cache_folder.is_dir():
        return
    for cache_file in cache_folder.glob("*.bin"):
        if cache_file.stat().st_size == 0:
            cache_file.unlink()
            print(f"Removed an empty jewel table copy: {cache_file.name}")


def main():
    use_utf8_console()
    game = sys.argv[3] if len(sys.argv) == 4 else "poe1"
    if len(sys.argv) not in (3, 4) or game not in GAMES:
        print(__doc__)
        sys.exit(2)
    try:
        count = calculate(Path(sys.argv[1]), Path(sys.argv[2]), game)
    except RuntimeError as error:
        print(error)
        sys.exit(3)
    print(f"Path of Building calculated {count} builds -> {sys.argv[2]}")


if __name__ == "__main__":
    main()
