"""Audit a generated HoYoWiki index offline and print per-menu publication/coverage counts."""

import argparse
from collections import Counter
import json
from pathlib import Path
from sync_wiki_index import HERE, LANGUAGES, MENUS, localized_source


def verify(doc):
    if doc["schemaVersion"] != 1:
        raise ValueError("Unsupported index version")
    rows = doc["entries"]
    pairs = {(r["menuId"], r["id"]) for r in rows}
    assert len(pairs) == len(rows), "Duplicate menu and ID pairs"
    assert {int(m["id"]) for m in doc["menus"]} == set(MENUS), "Missing official menu"
    menu_ids = {m["id"] for m in doc["menus"]}
    for row in rows:
        menu = row["menuId"]
        assert menu in menu_ids and row["id"].isdigit()
        assert (row["family"], row["kind"]) == MENUS[int(menu)]
        assert (row["en"] or row["zh"]) and (row["listed"] or row.get("linkedFrom")), row["id"]
        for lang in LANGUAGES:
            assert bool(row[lang]) == bool(row["sources"][lang])
            if row[lang]:
                assert row["sources"][lang] == localized_source(row["id"], lang)
        for source in row.get("linkedFrom", []):
            assert (source["menuId"], source["id"]) in pairs
        assert "gameVersion" not in row, "Directory date does not establish game-version validity"
    for menu in doc["menus"]:
        group = [r for r in rows if r["menuId"] == menu["id"]]
        assert len(group) == menu["union"] + menu["linkedOnly"], menu["id"]
        assert all(sum(lang in r["listed"] for r in group) == menu["totals"][lang] for lang in LANGUAGES)
        assert menu["bilingual"] == sum(bool(r["en"] and r["zh"]) for r in group)
        assert menu["withDetailFields"] == sum(bool(r.get("details")) for r in group)
        print(f"{menu['id']:>3} {menu['kind']:<24} listed EN/ZH {menu['totals']['en']:>3}/{menu['totals']['zh']:<3} "
              f"union {menu['union']:>3} linked {menu['linkedOnly']:>3} bilingual {menu['bilingual']:>3} detail facts {menu['withDetailFields']:>3}")
    if doc["detailMode"] in ("core", "active", "gameplay", "all"):
        characters = [r for r in rows if r["kind"] == "character"]
        assert any(d.get("baseStatsAt80") and d.get("abilities") for r in characters for d in r.get("details", {}).values())
        sets = [r for r in rows if r["kind"] == "relic-set"]
        assert any(d.get("pieces") and d.get("setBonuses") for r in sets for d in r.get("details", {}).values())
        assert any(d.get("thresholds") for r in rows if r["kind"] == "bond" for d in r.get("details", {}).values())
    if doc["detailMode"] in ("active", "gameplay", "all"):
        for kind in ("blessing", "equation", "curio"):
            assert any(d.get("mechanics") for r in rows if r["family"] == "divergent" and r["kind"] == kind
                       for d in r.get("details", {}).values()), kind
    fields = Counter(key for r in rows for key in {k for detail in r.get("details", {}).values() for k in detail})
    print(f"{len(rows)} distinct menu/ID pairs, {len({r['id'] for r in rows})} distinct page IDs. Detail fields per record:")
    print(json.dumps(dict(sorted(fields.items())), sort_keys=True))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("path", type=Path, default=HERE / "wiki-index.json", nargs="?")
    verify(json.loads(parser.parse_args().path.read_text(encoding="utf-8")))
