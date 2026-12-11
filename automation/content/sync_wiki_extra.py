"""Index additional published HSR directories and structured farming facts from HoYoWiki."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from html.parser import HTMLParser
import json
import os
from pathlib import Path
import re

from sync_wiki_index import API, HERE, HOME, LANGUAGES, Wiki, filters, list_locale, localized_source, plain, write_json


CATEGORIES = {
    110: "inventory-item", 114: "regular-challenge", 138: "map-collection", 105: "npc",
    123: "battle-tutorial", 124: "adventure-tutorial", 125: "system-tutorial",
    186: "combat-basics", 187: "break-and-debuff", 188: "special-mechanism",
    136: "limited-event", 137: "permanent-event", 142: "trailblaze-mission",
    143: "companion-mission", 144: "adventure-mission", 134: "achievement-category",
    102: "path", 119: "aeon", 120: "faction", 121: "term",
}
ATTRS = {
    "backpack_items_purpose": "purposes", "npc_factions": "factions", "npc_location": "regions",
    "map_data_region": "regions", "general_challenges_type": "challengeTypes", "filter_key_26": "regions",
    "faction_type": "paths", "proper_noun_type": "termTypes",
}
MATERIAL = re.compile(r"trace materials?|ascension materials?|exp materials?|行迹材料|晋阶材料|经验材料", re.I)
STARS = dict(zip("一二三四五", range(1, 6)))


def fields(raw):
    result = {name: raw[key] for key, name in ATTRS.items() if raw.get(key)}
    for rarity in raw.get("backpack_items_rarity", []):
        match = re.search(r"[1-5一二三四五]", rarity)
        if match:
            value = match[0]
            result["stars"] = int(value) if value.isdigit() else STARS[value]
    return result


def source_labels(values):
    labels = []
    for value in values:
        if not isinstance(value, str):
            continue
        for part in re.split(r"<br\b[^>]*>|</p>|\n", value, flags=re.I):
            label = plain(part).strip(" •●")
            if label and len(label) <= 145 and not label.startswith(("$", "http")) and label not in labels:
                labels.append(label)
    return labels


class EntryLinks(HTMLParser):
    def __init__(self):
        super().__init__()
        self.links = []

    def handle_starttag(self, tag, attributes):
        attrs = dict(attributes)
        if tag != "custom-entry" or not str(attrs.get("epid", "")).isdigit() or not attrs.get("name"):
            return
        item = {"id": attrs["epid"], "name": plain(attrs["name"])}
        if attrs.get("menuid"):
            item["menuId"] = attrs["menuid"]
        if item not in self.links:
            self.links.append(item)


def farming_stages(html):
    stages = []
    for table in re.findall(r"<table\b[^>]*>.*?</table>", html, re.I | re.S):
        titles = re.findall(r"<h3\b[^>]*>(.*?)</h3>", table, re.I | re.S)
        parts = re.split(r"May Encounter\s*:", table, flags=re.I)
        if len(titles) != 1 or len(parts) != 2:
            continue
        groups = re.split(r"May Obtain\s*:", parts[1], flags=re.I)
        if len(groups) != 2:
            continue
        stage = {"name": plain(titles[0])}
        for key, markup in zip(("possibleEnemies", "possibleDrops"), groups):
            parser = EntryLinks()
            parser.feed(markup)
            if parser.links:
                stage[key] = parser.links
        if stage.get("possibleDrops"):
            stages.append(stage)
    return stages


def detail(wiki, menu, entry_id, lang):
    def load():
        try:
            page = wiki.fetch(f"entry_page?entry_page_id={entry_id}", lang).get("page") or {}
        except ValueError as error:
            if str(error).lower().endswith(": not found"):
                return None
            raise
        if not page.get("name"):
            return None
        if str(page.get("id")) != entry_id or str(page.get("menu_id")) != str(menu):
            raise ValueError(f"Unexpected detail identity: {menu}/{entry_id}/{lang}")
        facts = {}
        for module in page.get("modules", []):
            for part in module.get("components", []):
                kind, raw = part.get("component_id"), part.get("data")
                if not raw or kind not in ("baseInfo", "gallery_character", "customize"):
                    continue
                data = json.loads(raw)
                if kind == "baseInfo" and menu == 110:
                    for item in data.get("list", []):
                        key = plain(item.get("key", "")).strip("：: ").lower()
                        if key in ("source", "sources", "source(s)", "how to obtain", "obtained from", "获取方式", "获取途径", "来源"):
                            labels = source_labels(item.get("value", []))
                            if labels:
                                facts["acquisitionSources"] = labels
                elif kind == "gallery_character" and menu == 138:
                    zones = [plain(item.get("key", "")) for item in data.get("list", [])]
                    zones = [zone for zone in zones if zone and len(zone) <= 80 and
                             zone.lower() not in ("key", "legend", "标志指引", "图例")]
                    if zones:
                        facts["zones"] = list(dict.fromkeys(zones))
                elif kind == "customize" and lang == "en" and menu == 114 and entry_id in ("584", "585"):
                    stages = farming_stages(data.get("data", ""))
                    if stages:
                        facts.setdefault("stages", []).extend(stages)
        return {"name": page["name"].strip(), "filters": filters(page), "details": facts}
    revision = 2 if menu == 138 else 1
    return wiki.cached(f"extra-detail/{revision}/{menu}/{entry_id}/{lang}", load)


def build(wiki, target, workers, as_of):
    directory = {lang: wiki.menus(lang) for lang in LANGUAGES}
    entries, menus = [], []
    with ThreadPoolExecutor(workers) as pool:
        jobs = {(menu, lang): pool.submit(list_locale, wiki, menu, lang) for menu in CATEGORIES for lang in LANGUAGES}
        detail_jobs = []
        for menu, kind in CATEGORIES.items():
            names = {lang: directory[lang][str(menu)] for lang in LANGUAGES}
            listings = {lang: jobs[menu, lang].result() for lang in LANGUAGES}
            ids = sorted(set().union(*(set(rows) for rows in listings.values())), key=int)
            menus.append({"id": str(menu), "name": names, "kind": kind, "family": "game",
                          "totals": {lang: len(rows) for lang, rows in listings.items()}, "union": len(ids)})
            for entry_id in ids:
                row = {"id": entry_id, "menuId": str(menu), "family": "game", "kind": kind, "en": None, "zh": None,
                       "listed": [], "filters": {}, "fields": {}, "details": {}, "sources": dict.fromkeys(LANGUAGES)}
                for lang, listing in listings.items():
                    if entry_id in listing:
                        item = listing[entry_id]
                        row[lang], row["filters"][lang] = item["name"], item["filters"]
                        row["sources"][lang] = localized_source(entry_id, lang)
                        row["listed"].append(lang)
                purposes = [p for f in row["filters"].values() for p in f.get("backpack_items_purpose", [])]
                material = menu == 110 and any(MATERIAL.search(p) for p in purposes)
                for lang in LANGUAGES:
                    if material or menu in (114, 138) or lang not in row["listed"]:
                        detail_jobs.append((row, lang, pool.submit(detail, wiki, menu, entry_id, lang)))
                entries.append(row)
        print(f"{len(entries)} rows across {len(menus)} published menus; checking {len(detail_jobs)} detail pages.", flush=True)
        for row, lang, job in detail_jobs:
            item = job.result()
            if not item:
                continue
            if row[lang] and row[lang] != item["name"]:
                raise ValueError(f"Entry {row['id']}/{lang} changed during sync")
            row[lang] = item["name"]
            row["sources"][lang] = localized_source(row["id"], lang)
            if item["filters"]:
                row["filters"][lang] = item["filters"]
            if item["details"]:
                row["details"][lang] = item["details"]
    for row in entries:
        row["fields"] = fields(row["filters"].get("en", {}))
        row["fieldsZh"] = fields(row["filters"].get("zh", {}))
    for menu in menus:
        subset = [row for row in entries if row["menuId"] == menu["id"]]
        menu["bilingual"] = sum(bool(row["en"] and row["zh"]) for row in subset)
        menu["withDetailFields"] = sum(bool(row["details"]) for row in subset)
    write_json(target, {"schemaVersion": 1, "asOf": as_of, "source": HOME+"/home",
                        "directoryApi": API+"get_entry_page_list", "menus": menus, "entries": entries})
    print(f"Wrote {target}: {len(entries)} records.", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--workers", type=int, choices=range(1,7), default=4)
    parser.add_argument("--cache", type=Path, default=Path(os.environ.get("LOCALAPPDATA") or Path.home())/"StarRailVision/wiki-index")
    parser.add_argument("--output", type=Path, default=HERE/"wiki-extra.json")
    args = parser.parse_args()
    today = date.today().isoformat()
    build(Wiki(args.cache/today), args.output, args.workers, today)
