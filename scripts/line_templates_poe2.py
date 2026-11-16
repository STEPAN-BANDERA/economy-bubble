#!/usr/bin/env python3
"""What every line an item can carry means, worked out ahead for the page (public/data/builds/lines-poe2.json).

The one reader of PoE 2 stat text is scripts/mechanics_poe2.py, and it runs only when the data is built. A pasted Path of Building code
has rolls no data file knows, so each wording the game has is stored as a template ("#% increased attack speed") with the effects the
reader gives and how their values follow from its numbers. The page (public/linereader2.js) only looks a line up: it never reads English,
and a wording that isn't here stays unread.

An entry of a template:
    e      the effects, none for a line that is understood and changes nothing the engine counts. A value that depends on the line's numbers is {"v": [[factor, place, ...], ...]}: the sum of each factor times the
           numbers at those places, so [[1, 0]] is the first number and [[0.5, 0], [0.5, 1]] the middle of the first two
    at     {place: number}: the entry holds only when the line has this number there (it is part of the meaning: "per 100 maximum Life")
    local  "weapon", "armour" or "sceptre": on such an item the line changes the item itself (LOCAL_WEAPON, LOCAL_ARMOUR in build_poe2_builds.py)
    u      lines of a granted keystone the reader can't read
"""
import itertools
import re

from mechanics_poe2 import compact, read_text

# Keep in step with NUMBER_IN_LINE in public/linereader2.js. The sign belongs to the number: "-10% to Fire Resistance" is the template of "+10%".
NUMBER_IN_LINE = re.compile(r"[+-]?\d+(?:\.\d+)?")
OPPOSITES = {"increased": "reduced", "reduced": "increased", "more": "less", "less": "more"}
OPPOSITE_WORD = re.compile(r"\b(increased|reduced|more|less)\b")
# Two numbers for each place to work the formula out with, and a third that checks it. Whole, and small enough for "#% chance".
PROBES = [(7, 16, 23), (11, 19, 29), (13, 26, 37), (14, 31, 41)]
MOST_PLACES = len(PROBES)
TOLERANCE = 1e-6


def key_of(line):
    return NUMBER_IN_LINE.sub("#", line).lower()


def with_numbers(line, numbers):
    """The line with its numbers replaced; a number with a sign keeps one, as the reader wants it for some stats."""
    places = iter(numbers)

    def replaced(match):
        text = f"{next(places):g}"
        return "+" + text if match.group()[0] in "+-" and not text.startswith("-") else text
    return NUMBER_IN_LINE.sub(replaced, line)


def reading(line):
    effects, unread = read_text([line])
    return None if unread else [compact(found) for found in effects]


def shape_of(effects):
    """The effects without their values: what must stay the same for one formula to serve every roll."""
    return None if effects is None else [{**effect, "value": effect.get("value") is not None} for effect in effects]


def place_groups(count):
    """(), (0,), (1,), (0, 1), ...: the products of numbers a value can be made of."""
    return [group for size in range(count + 1) for group in itertools.combinations(range(count), size)]


def product_of(numbers, group):
    result = 1.0
    for place in group:
        result *= numbers[place]
    return result


def solved(rows, wanted):
    """The factors with rows * factors = wanted (Gauss-Jordan; the probes make the rows independent)."""
    size = len(rows)
    table = [list(row) + [value] for row, value in zip(rows, wanted)]
    for column in range(size):
        pivot = max(range(column, size), key=lambda index: abs(table[index][column]))
        table[column], table[pivot] = table[pivot], table[column]
        divisor = table[column][column]
        table[column] = [value / divisor for value in table[column]]
        for index in range(size):
            if index != column and table[index][column] != 0:
                factor = table[index][column]
                table[index] = [value - factor * own for value, own in zip(table[index], table[column])]
    return [row[size] for row in table]


def formula_of(values, samples, groups):
    """A plain number, {"v": terms}, or None when no such formula gives every sample's value."""
    fitted = len(groups)
    rows = [[product_of(numbers, group) for group in groups] for numbers in samples]
    factors = solved(rows[:fitted], values[:fitted])
    for row, value in zip(rows, values):
        if abs(sum(factor * part for factor, part in zip(factors, row)) - value) > TOLERANCE * max(1.0, abs(value)):
            return None
    terms = [[round(factor, 9), *group] for factor, group in zip(factors, groups) if abs(factor) > 1e-9]
    if all(len(term) == 1 for term in terms):
        return values[0]
    return {"v": terms}


def free_places(line, numbers, shape):
    """Which numbers may roll: those whose change leaves the effects' shape as it is."""
    free = []
    for place in range(min(len(numbers), MOST_PLACES)):
        changed = [reading(with_numbers(line, numbers[:place] + [probe] + numbers[place + 1:])) for probe in PROBES[place]]
        if all(shape_of(effects) == shape for effects in changed):
            free.append(place)
    return free


def formulas(line, numbers, free, own):
    """The effects with a formula for each value, or None when the values follow no formula in the free numbers."""
    groups = place_groups(len(free))
    choices = list(itertools.product(*[(0, 1)] * len(free))) + [(2,) * len(free)]
    samples, readings = [], []
    for choice in choices:
        filled = list(numbers)
        for place, which in zip(free, choice):
            filled[place] = float(PROBES[place][which])
        samples.append([filled[place] for place in free])
        readings.append(reading(with_numbers(line, filled)))
    samples.append([numbers[place] for place in free])
    readings.append(own)
    if any(shape_of(effects) != shape_of(own) for effects in readings):
        return None
    result = []
    for position, effect in enumerate(own):
        if effect.get("value") is None:
            result.append(effect)
            continue
        value = formula_of([float(effects[position]["value"]) for effects in readings], samples, groups)
        if value is None:
            return None
        if isinstance(value, dict):
            value = {"v": [[term[0], *[free[place] for place in term[1:]]] for term in value["v"]]}
        result.append({**effect, "value": value})
    return result


def template_entry(line):
    """The entry of the line's template, or None when the reader can't read the line."""
    own = reading(line)
    if own is None:
        return None
    numbers = [float(text) for text in NUMBER_IN_LINE.findall(line)]
    free = free_places(line, numbers, shape_of(own))
    effects = formulas(line, numbers, free, own)
    if effects is None:
        free, effects = [], own
    entry = {"e": effects}
    fixed = {str(place): numbers[place] for place in range(len(numbers)) if place not in free}
    if fixed:
        entry["at"] = {place: int(value) if value.is_integer() else value for place, value in fixed.items()}
    return entry


def with_opposites(lines):
    """Every line, and each again with "reduced" for "increased": a range that crosses zero has only one of them in the texts."""
    for line in lines:
        yield line
        words = set(OPPOSITE_WORD.findall(line))
        if len(words) == 1:
            yield OPPOSITE_WORD.sub(lambda match: OPPOSITES[match.group()], line)


def line_templates(lines, local_side):
    """{template: [entries]} of the lines the reader reads. local_side(line) says whether it changes a weapon or armour piece."""
    templates = {}
    seen = set()
    for line in with_opposites(sorted(set(lines))):
        key = key_of(line)
        entries = templates.get(key, [])
        # The game spells some lines two ways ("increased Effect"), and the reader may count only one: that one speaks for both.
        if line in seen or any("at" not in entry and entry["e"] for entry in entries):
            continue
        seen.add(line)
        entry = template_entry(line)
        if entry is None or entry in entries:
            continue
        side = local_side(line)
        if side:
            entry["local"] = side
        # An entry for any numbers comes last: those that name theirs are asked first.
        templates[key] = [*(other for other in entries if "at" in other or "at" in entry), entry]
    for entries in templates.values():
        entries.sort(key=lambda entry: -len(entry.get("at", {})))
    return templates
