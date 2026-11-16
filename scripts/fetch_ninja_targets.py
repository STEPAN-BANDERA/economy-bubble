#!/usr/bin/env python3
"""Build public/data/craft/targets-poe1.json: rare items worn by the most
played PoE 1 builds on poe.ninja, with every modifier matched to the craft data.

    python3 scripts/fetch_ninja_targets.py [archetypes=8] [items_per_archetype=4] [--ruthless]

--ruthless reads the softcore Ruthless league instead and writes targets-poe1-ruthless.json
(the Crafting (Ruthless) tab's builds).

Run scripts/fetch_craft_data.py first (it writes the per-base mod files used
for matching).

poe.ninja endpoints (public, used by its own site):
- /poe1/api/data/index-state          leagues and the current build snapshot version
- /poe1/api/data/build-index-state    the top class + skill pairs per league
- /poe1/api/builds/<ver>/search       protobuf; we only read the name/account columns
- /poe1/api/builds/<ver>/character    JSON; the character's items

Player and account names are used only to fetch the items and are not saved.
"""
import json
import re
import sys
import time
import urllib.parse
from pathlib import Path

from definitions import TARGETS_LABEL_OF_NINJA_SLOT
from ninja_builds import get, search_names
from text_files import read_utf8, use_utf8_console, write_utf8

ROOT = Path(__file__).resolve().parent.parent
CRAFT = ROOT / "public" / "data" / "craft"


# ---- matching item text to modifiers ----
NUM = r"([+-]?\d+(?:\.\d+)?)"


# The game's keyword links (the pop-up on a term): "[ItemRarity|Item Rarity]" shows as "Item Rarity".
LINK_WITH_LABEL = re.compile(r"\[[^\[\]|]*\|([^\[\]]*)\]")
LINK_PLAIN = re.compile(r"\[([^\[\]|]*)\]")
# The game words item rarity and quantity as "+30% to Item Rarity" since 3.30; Craft of Exile's modifier list
# still says "30% increased Rarity of Items found". The game's line is put back in the list's words so it matches.
ITEM_FIND_NEW_WORDING = re.compile(r"^([+-]?)(\d+(?:\.\d+)?)% to Item (Rarity|Quantity)(.*)$", re.I)
ITEM_FIND_NEW_SCOPED_WORDING = re.compile(r"^([+-]?)(\d+(?:\.\d+)?)% to (Rarity|Quantity) of (.*)$", re.I)


def displayed_words(line):
    without_labelled_links = LINK_WITH_LABEL.sub(r"\1", line)
    return LINK_PLAIN.sub(r"\1", without_labelled_links)


def direction_of(sign):
    if sign == "-":
        return "reduced"
    return "increased"


def craft_data_wording(line):
    """The game's line in the words of Craft of Exile's modifier list (same numbers)."""
    shown = displayed_words(line)
    plain_match = ITEM_FIND_NEW_WORDING.match(shown)
    if plain_match is not None:
        sign, number, stat, rest = plain_match.groups()
        return f"{number}% {direction_of(sign)} {stat} of Items found{rest}"
    scoped_match = ITEM_FIND_NEW_SCOPED_WORDING.match(shown)
    if scoped_match is not None:
        sign, number, stat, rest = scoped_match.groups()
        return f"{number}% {direction_of(sign)} {stat} of {rest}"
    return shown


def template_re(text):
    parts = [re.escape(p) for p in text.split("#")]
    return re.compile("^" + NUM.join(parts).replace(r"\+" + NUM, r"\+?" + NUM) + "$", re.I)


def ranges(values):
    out = []
    for v in values:
        out.append((v[0], v[1]) if isinstance(v, list) else (v, v))
    return out


def pick_tier(tiers, nums):
    """(index, distance): the highest tier whose ranges hold the numbers
    (distance 0), else the closest one."""
    best, best_d = 0, None
    for i, t in enumerate(tiers):
        rs = ranges(t[2])
        if len(rs) != len(nums):
            continue
        d = sum(0 if lo <= abs(n) <= hi or lo <= n <= hi else min(abs(n - lo), abs(n - hi)) for n, (lo, hi) in zip(nums, rs))
        if best_d is None or d < best_d or (d == best_d and d == 0):
            best, best_d = i, d
    return best, (best_d if best_d is not None else 1e9)


def scaled(tiers, pct):
    """Tiers with values raised by an experimented base's magnitude bonus (as the page shows them)."""
    f = 1 + pct / 100
    by = lambda v: [by(x) for x in v] if isinstance(v, list) else (int(v * f) if isinstance(v, int) else v * f)
    return [[t[0], t[1], [by(v) for v in t[2]]] for t in tiers]


class Matcher:
    def __init__(self, base_id, exp=None):
        self.mods = json.loads(read_utf8(CRAFT / f"base-{base_id}.json"))["mods"]
        # Experimented bases (Helical Ring, ...) show bigger numbers: match against scaled tiers.
        mag = (exp or {}).get("mag") or {}
        if mag:
            self.mods = [[*m[:6], scaled(m[6], mag[m[2]]), *m[7:]] if m[2] in mag else m for m in self.mods]
        self.res = [(m, template_re(m[1])) for m in self.mods]
        self.used = set()

    def match(self, line, sources, affix=None):
        line = ", ".join(craft_data_wording(part) for part in line.split(", "))
        hits = []
        for m, rx in self.res:
            if m[3] not in sources or m[0] in self.used or (affix and m[2] != affix):
                continue
            mm = rx.match(line)
            if mm:
                nums = [float(x) for x in mm.groups()]
                tier, dist = pick_tier(m[6], nums)
                # A number outside every tier means another mod with the same text fits better.
                hits.append((dist > 0, sources.index(m[3]), dist, m, tier))
        if not hits:
            return None
        hits.sort(key=lambda h: h[:3])
        m, tier = hits[0][3], hits[0][4]
        self.used.add(m[0])  # an item can't have the same mod twice
        return {"id": m[0], "tier": tier, "affix": m[2], "src": m[3]}

    def exact(self, line, sources):
        """True when a single (non-hybrid) mod explains the line with in-range numbers."""
        line = craft_data_wording(line)
        for m, rx in self.res:
            if m[3] in sources and ", " not in m[1]:
                mm = rx.match(line)
                if mm and pick_tier(m[6], [float(x) for x in mm.groups()])[1] == 0:
                    return True
        return False

    def match_lines(self, lines, sources):
        """Match a list of item lines. A hybrid mod shows as two lines, not
        always next to each other; pair them when no single mod explains one
        of the two lines."""
        used, out = set(), []
        for i, a in enumerate(lines):
            if i in used or self.exact(a, sources):
                continue
            for j, b in enumerate(lines):
                if j == i or j in used:
                    continue
                for text in (a + ", " + b, b + ", " + a):
                    r = self.match(text, sources)
                    if r and not pick_tier(next(m for m in self.mods if m[0] == r["id"])[6],
                                           [float(x) for x in re.findall(NUM, text)])[1] == 0:
                        self.used.discard(r["id"])
                        r = None
                    if r and pick_tier(next(m for m in self.mods if m[0] == r["id"])[6],
                                       [float(x) for x in re.findall(NUM, text)])[1] == 0:
                        used.update((i, j))
                        out.append({"text": a + "\n" + b, **r})
                        break
                if i in used:
                    break
        for i, line in enumerate(lines):
            if i not in used:
                one = self.match(line, sources)
                out.append({"text": line, **(one or {"id": None})})
        return out


def read_item(it, index):
    x = it["itemData"]
    if x.get("frameType") != 2:  # rares only
        return None
    base = index["bitems"].get(x.get("baseType"))
    if base is None:
        return None
    exp = (index.get("experimented") or {}).get(x.get("baseType"))
    infl = [k for k, v in (x.get("influences") or {}).items() if v and k in index["influences"]]
    if exp and exp.get("allInfl"):
        infl = list(index["influences"])
    m = Matcher(base, exp)
    explicit_src = ["base"] + infl + ["essence", "veiled", "fossil", "beast"]
    mods = []
    for line in x.get("fracturedMods") or []:
        r = m.match(line, explicit_src)
        mods.append({"text": line, **(r or {"id": None}), "fractured": 1})
    mods += m.match_lines(x.get("explicitMods") or [], explicit_src)
    for line in x.get("craftedMods") or []:
        r = m.match(line, ["bench", "veiled"])
        mods.append({"text": line, **(r or {"id": None}), "crafted": 1})
    eldritch = []
    if x.get("searing") or x.get("tangled"):
        for line in x.get("implicitMods") or []:
            r = m.match(line, ["base"])
            if r and r["affix"] in ("r", "b"):
                eldritch.append({"text": line, **r})
    # Some texts exist as both a prefix and a suffix (Rarity, for one). If a side
    # holds more mods than it can, move an ambiguous one to the other side.
    half = index["groups"][str(index["bases"][str(base)]["group"])]["maxAffix"] // 2
    cap = {"p": half + (exp or {}).get("p", 0), "s": half + (exp or {}).get("s", 0)}
    def rebalance():
        for side, other in (("p", "s"), ("s", "p")):
            while sum(d.get("affix") == side for d in mods) > cap[side] and sum(d.get("affix") == other for d in mods) < cap[other]:
                moved = False
                for d in mods:
                    if d.get("affix") != side or d.get("crafted"):
                        continue
                    alt = m.match(d["text"].replace("\n", ", "), [src for src in explicit_src], affix=other)
                    if alt:
                        m.used.discard(d["id"])
                        d.update(alt)
                        moved = True
                        break
                if not moved:
                    break
    over = lambda: [s for s in "ps" if sum(d.get("affix") == s for d in mods) > cap[s]]
    rebalance()
    # Still too many on a side: two lines that each match a mod on their own can be one hybrid
    # ("33% increased Armour and Evasion" + "15% increased Stun and Block Recovery" is one prefix).
    # Join two of them into a hybrid whose numbers are in range, one from the crowded side.
    while over():
        sides, merged = over(), False
        # (Two bench crafts can be one hybrid craft too: "+# to maximum Life, #% increased Energy Shield".)
        singles = [d for d in mods if d.get("id") and not d.get("fractured") and "\n" not in d["text"]]
        for a in singles:
            if a.get("affix") not in sides:
                continue
            for b in singles:
                if b is a or bool(b.get("crafted")) != bool(a.get("crafted")):
                    continue
                m.used.discard(a["id"]); m.used.discard(b["id"])
                for text in (a["text"] + ", " + b["text"], b["text"] + ", " + a["text"]):
                    r = m.match(text, ["bench"] if a.get("crafted") else explicit_src)
                    if r and ", " in next(x for x in m.mods if x[0] == r["id"])[1] and \
                            pick_tier(next(x for x in m.mods if x[0] == r["id"])[6], [float(v) for v in re.findall(NUM, text)])[1] == 0:
                        mods[mods.index(a)] = {"text": a["text"] + "\n" + b["text"], **r, **({"crafted": 1} if a.get("crafted") else {})}
                        mods.remove(b)
                        merged = True
                        break
                    if r:
                        m.used.discard(r["id"])
                if merged:
                    break
                m.used.update((a["id"], b["id"]))
            if merged:
                break
        if not merged:
            break
        rebalance()
    if over():
        # Most often the game summed one stat from two mods into a single line (a %ES mod and the
        # %ES half of a hybrid show as "130% increased Energy Shield"), which can't be split back.
        # Better no suggestion than an impossible one: the slot is taken from the next character.
        print(f"  skip {x.get('name')} ({x.get('baseType')}): mods don't fit its affix slots", file=sys.stderr)
        return None
    matched = [d for d in mods if d.get("id")]
    if len(matched) < 3:
        return None
    return {
        "slot": TARGETS_LABEL_OF_NINJA_SLOT.get(it.get("itemSlot") and x.get("inventoryId"), x.get("inventoryId")),
        "name": x.get("name") or x.get("baseType"), "baseType": x.get("baseType"), "base": base,
        "ilvl": x.get("ilvl"), "influences": infl, "mods": mods, "eldritch": eldritch,
        "corrupted": bool(x.get("corrupted")), "mirrored": bool(x.get("duplicated")),
    }


def build_snapshot_for(index_state, league_url):
    """The league's build snapshot from index-state, or None when index-state doesn't list it."""
    # 2026-11-23: index-state lost "snapshotVersions" (poe.ninja's builds search moved to a protected path its own
    # site uses, which this script doesn't follow). fetch_build_meta.py checks for the same thing.
    if "snapshotVersions" not in index_state:
        return None
    for snapshot in index_state["snapshotVersions"]:
        if snapshot["url"] == league_url and snapshot["type"] == "exp":
            return snapshot
    return None


def main():
    ruthless = "--ruthless" in sys.argv
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    want = int(args[0]) if len(args) > 0 else 8
    per = int(args[1]) if len(args) > 1 else 4
    index = json.loads(read_utf8(CRAFT / "index-poe1.json"))

    state = get("data/index-state")
    builds = get("data/build-index-state")
    # The current challenge league (listed first), or its Ruthless version (GGG's, not a private one).
    league = next(l for l in builds["leagueBuilds"] if not l["hardcore"] and l["status"] == 0
                  and l["leagueName"].startswith("Ruthless ") == ruthless and "(PL" not in l["leagueName"])
    snap = build_snapshot_for(state, league["leagueUrl"])
    if snap is None:
        # Not an error for craft:build: the last target file stays, so the Crafting tab keeps its old suggestions,
        # and the steps after this one (the Ruthless targets) still run.
        output_name = "targets-poe1-ruthless.json" if ruthless else "targets-poe1.json"
        print(f"{league['leagueName']}: poe.ninja's data/index-state lists no build snapshot for it (snapshotVersions "
              f"is gone since 2026-11-23); {output_name} was left as it is.", file=sys.stderr)
        return
    print(f"{league['leagueName']}: {league['total']} characters, snapshot {snap['version']}")

    archetypes = []
    for stat in league["statistics"][:want]:
        q = urllib.parse.urlencode({"overview": snap["snapshotName"], "type": "exp",
                                    "class": stat["class"], "skills": stat["skill"]})
        chars = search_names(get(f"builds/{snap['version']}/search?{q}", raw=True))
        items, seen_slots, used = [], set(), 0
        for account, char in chars[:12]:
            if len(items) >= per:
                break
            q2 = urllib.parse.urlencode({"account": account, "name": char,
                                         "overview": snap["snapshotName"], "type": "exp"})
            try:
                c = get(f"builds/{snap['version']}/character?{q2}")
            except Exception as e:
                print("  skip character:", e, file=sys.stderr)
                continue
            used += 1
            got = sorted(filter(None, (read_item(it, index) for it in c.get("items", []))),
                         key=lambda r: -sum(1 for d in r["mods"] if d.get("id") and not d.get("crafted")))
            for r in got:
                if r["slot"] in seen_slots or len(items) >= per:
                    continue
                seen_slots.add(r["slot"])
                r["from"] = f"Character {used} ({c.get('class')}, level {c.get('level')})"
                items.append(r)
        print(f"  {stat['class']} / {stat['skill']}: {len(items)} items from {used} characters")
        archetypes.append({"class": stat["class"], "skill": stat["skill"],
                           "share": round(stat["percentage"], 2), "items": items})

    out = {"league": league["leagueName"], "snapshot": snap["version"], "built": time.strftime("%Y-%m-%d"),
           "source": "poe.ninja builds", "archetypes": archetypes}
    write_utf8(CRAFT / ("targets-poe1-ruthless.json" if ruthless else "targets-poe1.json"), json.dumps(out, separators=(",", ":"), ensure_ascii=False))


if __name__ == "__main__":
    use_utf8_console()
    main()
