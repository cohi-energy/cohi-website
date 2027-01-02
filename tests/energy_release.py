"""Materialize the SF calculator in the Pages artifact only. Standard library."""

import hashlib
import json
import math
import os
import re
import time
from datetime import date
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]
MANIFEST = "assets/energy-release.json"
ASSET = "assets/energy-2025.json"
PAGE = "benchmarking/compare.html"
SCRIPT = "energy-comparison.js"
API = "https://app.cohi.energy/api/benchmarking/reference"
SITE = "https://cohi.energy/"
FEATURED = ("Multifamily", "Mixed residential", "Office")


def digest(item):
    data = json.dumps(item, sort_keys=True, separators=(",", ":"), allow_nan=False)
    return hashlib.sha256(data.encode()).hexdigest()


def fetch(url):
    with urlopen(url, timeout=10) as response:
        data = response.read(512001)
        if len(data) > 512000:
            raise ValueError("unexpected size")
        return data.decode()


def status():
    return json.loads(fetch(API))


def live(path):
    return fetch(SITE + path)


def summary(groups):
    result = {}
    for name, values in groups.items():
        row = [len(values)]
        for i in (1, 2, 3):
            index, fraction = divmod((len(values) - 1) * i, 4)
            left, right = map(lambda value: Decimal(str(value)), values[index : index + 2])
            point = (left * (4 - fraction) + right * fraction) / 4
            row.append(float(point.quantize(Decimal("0.1"), rounding=ROUND_HALF_UP)))
        result[name] = row
    return result


def replace(text, old, new, count=1):
    if text.count(old) != count:
        raise ValueError("unexpected comparison template")
    return text.replace(old, new)


def render(state):
    """Validate even the API response. Never interpolate source strings."""
    item = state["release"]
    version = digest(item)
    if (
        version != state["version"]
        or set(item) != {"year", "source", "loaded", "reports", "groups"}
        or item["year"] != 2025
        or type(item["reports"]) is not int
        or not 2359 <= item["reports"] <= 2607
    ):
        raise ValueError("invalid release")
    source = date.fromisoformat(item["source"])
    loaded = date.fromisoformat(item["loaded"])
    if (
        source > loaded
        or source.isoformat() != item["source"]
        or loaded.isoformat() != item["loaded"]
    ):
        raise ValueError("invalid dates")
    base = json.loads((ROOT / ASSET).read_bytes())
    groups = item["groups"]
    if not isinstance(groups, dict) or groups.keys() != base.keys():
        raise ValueError("unexpected group")
    groups = {name: groups[name] for name in base}
    for name, values in groups.items():
        if (
            not isinstance(values, list)
            or len(values) < 10
            or abs(len(values) - len(base[name])) * 20 > len(base[name])
            or not all(type(v) in (int, float) and 1 <= v <= 1000 for v in values)
            or values != sorted(values)
        ):
            raise ValueError("invalid readings")

    page = (ROOT / PAGE).read_text()
    script = (ROOT / SCRIPT).read_text()
    stats, initial = summary(groups), summary(base)
    for name in FEATURED:
        _, lo, mid, hi = stats[name]
        _, a, b, c = initial[name]
        if hi > 60:
            raise ValueError("chart overflow")
        # Anchor both edits to this group's row. Another group can legitimately
        # acquire the same coordinates and cells as an unprocessed row.
        rows = [row for row in re.findall(r"<tr\b.*?</tr>", page, re.S)
                if f"<strong>{name}</strong>" in row]
        if len(rows) != 1:
            raise ValueError("unexpected featured group")
        row = replace(rows[0], f"--q1:{a};--median:{b};--q3:{c}", f"--q1:{lo};--median:{mid};--q3:{hi}")
        row = replace(row, f"<td>{b}</td><td>{a} to {c}<", f"<td>{mid}</td><td>{lo} to {hi}<")
        page = replace(page, rows[0], row)

    values = groups["Multifamily"]
    below = sum(x < 35 for x in values)
    tied = values.count(35)
    rank = 50 * (2 * below + tied) / len(values)
    n = math.floor(rank + 0.5)
    if not 1 <= n <= 99:
        raise ValueError("example outside scale")
    suffix = "th" if 11 <= n <= 13 else {1: "st", 2: "nd", 3: "rd"}.get(n % 10, "th")
    page = replace(page, "61st percentile", f"{n}{suffix} percentile", 3)
    page = replace(page, "about 61%", f"about {n}%")
    page = replace(page, "--rank:60.56338028%", f"--rank:{rank:.8f}%")
    page = replace(page, "December 2026 reference", source.strftime("%B %Y reference"), 2)
    page = replace(
        page,
        "December 14, 2026, and loaded them on December 25, 2026",
        f"{source:%B} {source.day}, {source.year}, and loaded them on "
        f"{loaded:%B} {loaded.day}, {loaded.year}",
        2,
    )
    # Version the script by its rendered bytes too, so a code-only push busts cache.
    script = replace(script, "Dec 2026 reference", source.strftime("%b %Y reference"))
    script = replace(script, f"/{ASSET}?v=2026-12-14", f"/{ASSET}?v={version}")
    script_id = hashlib.sha256(script.encode()).hexdigest()[:12]
    page = replace(page, f"/{SCRIPT}?v=6", f"/{SCRIPT}?v={version}-{script_id}")
    audit = dict(
        version=version,
        release=item,
        summary=stats,
        example=dict(eui=35, below=below, tied=tied, percentile=rank),
    )
    return {
        PAGE: page,
        SCRIPT: script,
        ASSET: json.dumps(groups, separators=(",", ":")) + "\n",
        MANIFEST: json.dumps(audit, sort_keys=True, separators=(",", ":")) + "\n",
    }


def needs_deploy(state, visible, event):
    if (
        not state.get("pinned")
        and visible is not None
        and visible not in (state["active"], state["version"])
    ):
        raise ValueError("unrecognized live release")
    return event != "schedule" or visible != state["version"]


def bootstrap():
    # The website mirror can win the first deployment race against API CI.
    try:
        return status()
    except HTTPError as exc:
        if exc.code != 404 or live(ASSET) != (ROOT / ASSET).read_text():
            raise
        initial = dict(
            year=2025,
            source="2026-12-14",
            loaded="2026-12-25",
            reports=2483,
            groups=json.loads((ROOT / ASSET).read_bytes()),
        )
        return dict(release=initial, active=digest(initial), version=digest(initial))


def prepare():
    try:
        visible = json.loads(live(MANIFEST))["version"]
    except HTTPError as exc:
        if exc.code != 404:
            raise
        visible = None  # First deployment.
    state = bootstrap() if visible is None else status()
    output = render(state)
    if not needs_deploy(state, visible, os.environ["GITHUB_EVENT_NAME"]):
        return False
    for path, data in output.items():
        (ROOT / "_site" / path).write_text(data)
    return True


def main():
    for attempt in range(3):
        try:
            deploy = prepare()
            break
        except Exception:
            if attempt == 2:
                raise SystemExit(
                    "SF reference unavailable or invalid. Retaining previous Pages deployment."
                )
            time.sleep(15)
    with open(os.environ["GITHUB_OUTPUT"], "a") as stream:
        print("publish=" + str(deploy).lower(), file=stream)


if __name__ == "__main__":
    main()
