"""Build a bilingual, provenance-preserving index of selected public HoYoWiki menus."""

import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date
from hashlib import sha256
import html
import json
import math
import os
from pathlib import Path
import re
import tempfile
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen


HERE = Path(__file__).resolve().parent
HOME = "https://wiki.hoyolab.com/pc/hsr"
API = "https://sg-wiki-api.hoyolab.com/hoyowiki/wapi/"
LANGUAGES = {"en": "en-us", "zh": "zh-cn"}
MENUS = {
    104: ("game", "character"), 107: ("game", "light-cone"), 108: ("game", "relic-set"),
    112: ("game", "enemy"), 146: ("divergent", "weighted-curio"), 148: ("divergent", "curio"),
    151: ("divergent", "museum"), 154: ("divergent", "equation"), 155: ("divergent", "blessing"),
    160: ("divergent", "event"), 184: ("divergent", "operational-record"),
    164: ("currency", "currency-character"), 165: ("currency", "currency-equipment"),
    166: ("currency", "investment"), 167: ("currency", "investment-environment"), 168: ("currency", "bond"),
    190: ("currency", "voyage-companion"), 191: ("currency", "affix"), 192: ("currency", "plot-armor"),
    182: ("currency", "tutorial"), 185: ("simulated", "tutorial"),
    127: ("simulated", "curio"), 128: ("simulated", "blessing"), 139: ("simulated", "dice-face"),
    156: ("simulated", "scepter"), 157: ("simulated", "component"), 159: ("simulated", "event"),
    183: ("simulated", "trailblaze-secret"),
}
FILTERS = {
    "character_paths": "path", "character_rarity": "stars", "character_combat_type": "combatType",
    "character_factions": "factions", "filter_key_23": "compatiblePaths", "filter_key_24": "compatibleElements",
    "filter_key_74": "recordType", "filter_key_36": "specialBonds", "filter_key_32": "equipmentType",
    "filter_key_33": "bondType", "filter_key_59": "mechanicTags", "filter_key_28": "mechanicTags",
    "equipment_paths": "path", "equipment_rarity": "stars", "equipment_skill_type": "skillTags",
    "equipment_source": "sources", "relic_set": "setSizes", "filter_key_46": "relicType",
    "relic_skill_type": "skillTags", "relic_source": "sources", "enemy_details_strength": "enemyClass",
    "enemy_details_weakness": "weaknesses", "filter_key_29": "factions", "filter_key_64": "curioType",
    "filter_key_65": "expansions", "filter_key_66": "exhibitType", "filter_key_67": "equationType",
    "filter_key_68": "expansions", "filter_key_69": "path", "filter_key_70": "expansions",
    "filter_key_71": "expansions", "filter_key_72": "path", "filter_key_73": "expansions",
    "filter_key_77": "stars", "filter_key_31": "cost", "filter_key_34": "factionBonds",
    "filter_key_35": "combatBonds", "filter_key_45": "tier", "filter_key_56": "expansions",
    "filter_key_57": "blessingType", "filter_key_58": "diceType", "filter_key_60": "skillTags",
    "filter_key_61": "expansions", "filter_key_62": "answer", "filter_key_76": "stars",
}


def write_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = None
    try:
        with tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=path.parent, delete=False) as file:
            tmp = Path(file.name)
            json.dump(data, file, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
            file.write("\n")
        tmp.replace(path)
    finally:
        if tmp is not None:
            tmp.unlink(missing_ok=True)


def plain(value):
    return " ".join(html.unescape(re.sub(r"<[^>]*>", " ", str(value))).split())


def filters(row):
    return {key: info["values"] for key, info in row.get("filter_values", {}).items() if info.get("values")}


def stable(row):
    return {"id": str(row["entry_page_id"]), "name": row["name"].strip(), "filters": filters(row)}


def localized_source(entry_id, lang):
    return f"{HOME}/entry/{entry_id}?lang={LANGUAGES[lang]}"


class Wiki:
    def __init__(self, cache, refresh=False):
        self.cache = cache
        self.refresh = refresh

    def fetch(self, endpoint, lang, body=None):
        headers = {"x-rpc-language": LANGUAGES[lang], "x-rpc-wiki_app": "hsr",
                   "x-rpc-client_type": "4", "Referer": HOME + "/home", "Content-Type": "application/json"}
        req = Request(API + endpoint, headers=headers, data=json.dumps(body).encode() if body else None)
        for attempt in range(4):
            try:
                with urlopen(req, timeout=25) as response:
                    result = json.load(response)
                if result["retcode"] != 0:
                    raise ValueError(f"{endpoint}/{lang}: {result['message']}")
                return result["data"]
            except (HTTPError, URLError, TimeoutError) as exc:
                if isinstance(exc, HTTPError) and exc.code not in (408, 429, 500, 502, 503, 504):
                    raise
                if attempt == 3:
                    raise
                retry = exc.headers.get("Retry-After", "") if isinstance(exc, HTTPError) else ""
                time.sleep(int(retry) if retry.isdigit() else 2 ** attempt)

    def cached(self, key, loader):
        digest = sha256(key.encode()).hexdigest()
        path = self.cache / digest[:2] / (digest + ".json")
        if not self.refresh and path.is_file():
            return json.loads(path.read_text(encoding="utf-8"))
        value = loader()
        write_json(path, value)
        return value

    def menus(self, lang):
        def load():
            def flatten(nodes):
                for node in nodes:
                    yield str(node["id"]), node["name"]
                    yield from flatten(node.get("sub_menus") or [])
            return dict(flatten(self.fetch("get_menus", lang)["menus"]))
        return self.cached("menu/" + lang, load)

    def page(self, menu, lang, page):
        def load():
            batch = self.fetch("get_entry_page_list", lang, {"menu_id": str(menu), "page_num": page, "page_size": 50})
            return {"total": int(batch["total"]), "rows": [stable(row) for row in batch["list"]]}
        return self.cached(f"list/{menu}/{lang}/{page}", load)

    def detail(self, menu, entry_id, lang):
        def load():
            data = self.fetch(f"entry_page?entry_page_id={entry_id}", lang)
            page = data.get("page") or {}
            if not page.get("name"):
                return None
            if str(page.get("id")) != entry_id or str(page.get("menu_id")) != str(menu):
                raise ValueError(f"Unexpected identity in detail {menu}/{entry_id}/{lang}")
            from wiki_index_details import compact_detail
            return {"name": page["name"].strip(), "filters": filters(page), "fields": compact_detail(menu, lang, page)}
        return self.cached(f"detail/3/{menu}/{entry_id}/{lang}", load)


def list_locale(wiki, menu, lang):
    head = wiki.page(menu, lang, 1)
    total, rows = head["total"], list(head["rows"])
    for page_number in range(2, math.ceil(total / 50) + 1):
        batch = wiki.page(menu, lang, page_number)
        if batch["total"] != total:
            raise ValueError(f"Official total moved while paging {menu}/{lang}")
        rows.extend(batch["rows"])
    by_id = {row["id"]: row for row in rows}
    if len(rows) != total or len(by_id) != total:
        raise ValueError(f"Incomplete or overlapping official pages {menu}/{lang}: {len(by_id)}/{total}")
    return by_id


def number(value):
    match = re.search(r"\d+", value)
    return int(match[0]) if match else None


def catalog_fields(local_filters):
    result = {}
    for key, values in local_filters.items():
        name = FILTERS.get(key)
        if not name:
            continue
        if name == "setSizes":
            vals = [number(v) for v in values]
            if all(v is not None for v in vals):
                result[name] = vals
        elif name in ("stars", "cost"):
            nums = [number(v) for v in values]
            if len(nums) == 1 and nums[0] is not None:
                result[name] = nums[0]
        elif name in ("path", "combatType", "relicType", "tier", "enemyClass", "curioType", "equationType") and len(values) == 1:
            result[name] = values[0]
        else:
            result[name] = values
    for key in ("equationType", "curioType"):
        if isinstance(result.get(key), str) and re.match(r"\d+(?:[- ]Star|星)", result[key], re.I):
            result.setdefault("stars", number(result[key]))
    return result


def add_linked_currency(wiki, pool, entries):
    """Follow explicit wiki entry references for CW records outside the paginated menus."""
    target_menus = {"164", "165", "166", "167", "168"}
    known = {(row["menuId"], row["id"]) for row in entries}
    frontier = [row for row in entries if row["menuId"] in target_menus]
    while frontier:
        found = {}
        for row in frontier:
            for lang, detail in row.get("details", {}).items():
                for field in ("recommendedEquipment", "bonds", "members", "bondEquipment", "recommendedCharacters", "ingredients", "related"):
                    for item in detail.get(field, []):
                        if not isinstance(item, dict) or item.get("menuId") not in target_menus:
                            continue
                        key = (item["menuId"], item["id"])
                        if key not in known:
                            proof = {"menuId": row["menuId"], "id": row["id"], "lang": lang, "field": field}
                            paths = found.setdefault(key, [])
                            if proof not in paths:
                                paths.append(proof)
        frontier = []
        jobs = {(key, lang): pool.submit(wiki.detail, int(key[0]), key[1], lang) for key in found for lang in LANGUAGES}
        for (menu, entry_id), links in found.items():
            known.add((menu, entry_id))
            family, kind = MENUS[int(menu)]
            row = {"id": entry_id, "menuId": menu, "kind": kind, "family": family, "en": None, "zh": None,
                   "listed": [], "linkedFrom": links, "sources": {"en": None, "zh": None},
                   "filters": {}, "fields": {}, "details": {}}
            for lang in LANGUAGES:
                detail = jobs[((menu, entry_id), lang)].result()
                if detail:
                    row[lang] = detail["name"]
                    row["sources"][lang] = localized_source(entry_id, lang)
                    row["filters"][lang] = detail["filters"]
                    if detail["fields"]:
                        row["details"][lang] = detail["fields"]
            if row["en"] or row["zh"]:
                frontier.append(row)
                entries.append(row)
        if frontier:
            print(f"Read {len(frontier)} further explicitly linked Currency Wars entries.", flush=True)


def link_currency_facts(entries):
    target_by_key = {(row["menuId"], row["id"]): row for row in entries}
    inverse = {
        ("168", "members", "164"): "memberOfBonds",
        ("168", "bondEquipment", "165"): "associatedBonds",
        ("164", "bonds", "168"): "membersMentionedByCharacters",
        ("164", "recommendedEquipment", "165"): "recommendedFor",
        ("165", "recommendedCharacters", "164"): "equipmentRecommendsCharacter",
        ("165", "ingredients", "165"): "buildsInto",
    }
    for source in entries:
        for lang, detail in source.get("details", {}).items():
            for (menu, field, target_menu), target_field in inverse.items():
                if source["menuId"] != menu:
                    continue
                for link in detail.get(field, []):
                    if not isinstance(link, dict) or link.get("menuId") != target_menu:
                        continue
                    target = target_by_key.get((target_menu, link["id"]))
                    if target:
                        proof = {"id": source["id"], "menuId": menu, "en": source["en"], "zh": source["zh"],
                                 "source": localized_source(source["id"], lang), "sourceField": field}
                        related = target["fields"].setdefault(target_field, [])
                        if proof not in related:
                            related.append(proof)


def relic_classification(row):
    if row["kind"] != "relic-set":
        return
    labels = {2: ("Planar Ornaments", "位面饰品"), 4: ("Cavern Relics", "隧洞遗器")}
    for lang, facts in row.get("details", {}).items():
        count = len(facts.get("pieces", []))
        tiers = set(facts.get("setBonuses", {}))
        if (count == 2 and tiers == {"2"}) or (count == 4 and tiers == {"2", "4"}):
            english, chinese = labels[count]
            if row["fields"].get("relicType", english) != english or row.get("fieldsZh", {}).get("relicType", chinese) != chinese:
                return
            if "relicType" not in row["fields"]:
                row["fields"]["relicType"] = english
                row["fieldBasis"] = {"relicType": {"method": "matched-set-piece-count-and-bonus-tiers",
                                      "pieceCount": count, "bonusTiers": sorted(tiers), "source": row["sources"][lang]}}
            row.setdefault("fieldsZh", {}).setdefault("relicType", chinese)
            return


def build(wiki, output, workers, detail_mode, as_of):
    official_menus = {lang: wiki.menus(lang) for lang in LANGUAGES}
    entries = []
    menus = []
    detail_requests = []
    with ThreadPoolExecutor(max_workers=workers) as pool:
        directory_jobs = {(menu, lang): pool.submit(list_locale, wiki, menu, lang) for menu in MENUS for lang in LANGUAGES}
        for menu, (family, kind) in MENUS.items():
            names = {lang: official_menus[lang][str(menu)] for lang in LANGUAGES}
            lists = {lang: directory_jobs[menu, lang].result() for lang in LANGUAGES}
            ids = sorted(set().union(*(rows.keys() for rows in lists.values())), key=int)
            menu_record = {"id": str(menu), "kind": kind, "family": family, "name": names,
                           "totals": {lang: len(rows) for lang, rows in lists.items()}, "union": len(ids)}
            menus.append(menu_record)
            for entry_id in ids:
                entry = {"id": entry_id, "menuId": str(menu), "kind": kind, "family": family, "en": None, "zh": None,
                         "listed": [], "sources": {"en": None, "zh": None}, "filters": {}, "fields": {}, "details": {}}
                for lang, locale_rows in lists.items():
                    listing = locale_rows.get(entry_id)
                    if listing:
                        entry[lang] = listing["name"]
                        entry["listed"].append(lang)
                        entry["sources"][lang] = localized_source(entry_id, lang)
                        entry["filters"][lang] = listing["filters"]
                    active = listing and any("Arcadian Chronicles" in v or "乐园漫记" in v
                        for values in listing["filters"].values() for v in values)
                    active_detail = detail_mode == "active" and menu in (148, 154, 155) and active and (
                        lang == ("en" if entry_id in lists["en"] else "zh"))
                    gameplay_detail = detail_mode == "gameplay" and (
                        menu in (104, 107, 108) or menu in (127, 128, 146, 148, 154, 155) and
                        lang == ("en" if entry_id in lists["en"] else "zh"))
                    if active_detail or gameplay_detail or detail_mode == "all" or detail_mode in ("core", "active", "gameplay") and (not listing or
                       (menu in (104, 107, 108, 164, 165, 166, 167, 168) and
                        lang == ("zh" if entry_id in lists["zh"] else "en"))):
                        detail_requests.append((entry, menu, lang))
                entries.append(entry)
        print(f"Read {len(entries)} menu/ID pairs across {len(menus)} official menus; {len(detail_requests)} detail checks.", flush=True)
        def get_detail(job):
            entry, menu, lang = job
            return entry, lang, wiki.detail(menu, entry["id"], lang)
        futures = [pool.submit(get_detail, job) for job in detail_requests]
        for completed, future in enumerate(as_completed(futures), 1):
            entry, lang, detail = future.result()
            if detail:
                if entry[lang] and entry[lang] != detail["name"]:
                    raise ValueError(f"Name mismatch for {entry['id']}/{lang}")
                entry[lang] = detail["name"]
                entry["sources"][lang] = localized_source(entry["id"], lang)
                if detail["filters"]:
                    entry["filters"][lang] = detail["filters"]
                if detail["fields"]:
                    entry["details"][lang] = detail["fields"]
            if completed % 200 == 0:
                print(f"Validated {completed}/{len(futures)} detail responses.", flush=True)
        if detail_mode != "index":
            add_linked_currency(wiki, pool, entries)
    for entry in entries:
        entry["fields"] = catalog_fields(entry["filters"].get("en", {}))
        zh_fields = catalog_fields(entry["filters"].get("zh", {}))
        if zh_fields:
            entry["fieldsZh"] = zh_fields
            for field in ("cost", "stars", "setSizes"):
                if field in zh_fields and field not in entry["fields"]:
                    entry["fields"][field] = zh_fields[field]
        if not entry["details"]:
            del entry["details"]
        relic_classification(entry)
    link_currency_facts(entries)
    for menu in menus:
        group = [row for row in entries if row["menuId"] == menu["id"]]
        menu["named"] = {lang: sum(bool(row[lang]) for row in group) for lang in LANGUAGES}
        menu["bilingual"] = sum(bool(row["zh"] and row["en"]) for row in group)
        menu["withDetailFields"] = sum(bool(row.get("details")) for row in group)
        menu["linkedOnly"] = sum(not row["listed"] for row in group)
    document = {"schemaVersion": 1, "asOf": as_of, "source": HOME + "/home", "directoryApi": API + "get_entry_page_list",
                "detailMode": detail_mode, "menus": menus, "entries": entries}
    write_json(output, document)
    print(f"Wrote {output.name}: {len(entries)} records, {len(set(r['id'] for r in entries))} unique IDs, "
          f"{sum(m['bilingual'] for m in menus)} bilingual.", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=HERE / "wiki-index.json")
    parser.add_argument("--workers", type=int, choices=range(1, 7), default=4)
    parser.add_argument("--details", choices=("index", "core", "active", "gameplay", "all"), default="gameplay")
    parser.add_argument("--cache", type=Path, default=Path(os.environ.get("LOCALAPPDATA") or Path.home()) / "StarRailVision/wiki-index")
    parser.add_argument("--refresh", action="store_true", help="Recheck today's directory and selected detail records online")
    options = parser.parse_args()
    today = date.today().isoformat()
    build(Wiki(options.cache / today, refresh=options.refresh), options.output, options.workers, options.details, today)
