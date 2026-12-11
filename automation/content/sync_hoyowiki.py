"""Refresh the small, reviewed HoYoWiki catalog used by this project's game advisor."""
import argparse
import html
import json
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.request import Request, urlopen


API = "https://sg-wiki-api.hoyolab.com/hoyowiki/wapi/entry_page?entry_page_id="
OUTPUT = Path(__file__).with_name("wiki.json")
MENUS = {"character": "104", "event": "160", "curio": "148", "equation": "154",
         "blessing": "155", "tutorial": "185"}
# Stable wiki entry ID plus the expected localized identity, distinct from a game character ID.
ENTRIES = {
    4997: ("character", "Silver Wolf LV.999", "银狼LV.999"), 4737: ("character", "Sparxie", "火花"),
    10192: ("character", "Pearl", "真珠"), 10393: ("character", "Aeon ★ Aha", "星神★阿哈"),
    9049: ("event", "Collab Product", "联名产品"), 9121: ("event", "Pineapple Bread", "菠萝面包"),
    10001: ("event", "Insights from the Universal Dancer", "寰宇舞者的启示"),
    10274: ("curio", "Unmelting Snow in Memory", "记忆中不化的雪"),
    9967: ("curio", "Rubert Empire Mechanical Cogwheel", "鲁珀特帝国机械齿轮"),
    10276: ("curio", "Antique Leather", "古老真皮"), 2702: ("curio", "Self-Consciousness Relaxation", "自我意识的舒张压"),
    9928: ("curio", "Sealing Wax of The Hunt", "巡猎火漆"), 9405: ("equation", "Comet Handler", "彗星调教师"),
    9520: ("blessing", "Long Day's Journey into Day", "《白日漫漫路迢迢》"),
    9485: ("blessing", "Arrows Leap Like Meteors", "激箭流星远"), 9575: ("blessing", "Serene Storm", "宁静风暴"),
    8455: ("tutorial", "Divergent Universe: Mask", "差分宇宙•面具"),
    8457: ("tutorial", "Divergent Universe: Random Waypoint and Fixed Waypoint", "差分宇宙•随机站点和固定站点"),
    8458: ("tutorial", "Divergent Universe: Shuffle", "差分宇宙•洗牌"),
    8459: ("tutorial", "Divergent Universe: Domain Level", "差分宇宙•区域等级"),
}


def fetch_page(entry_id, lang):
    request = Request(API + str(entry_id), headers={"x-rpc-language": lang, "x-rpc-wiki_app": "hsr",
                      "x-rpc-client_type": "4", "Referer": "https://wiki.hoyolab.com/"})
    with urlopen(request, timeout=20) as response:
        body = json.load(response)
    if body.get("retcode") != 0:
        raise ValueError(f"HoYoWiki {entry_id}/{lang}: {body.get('message')}")
    return body["data"]["page"]


def plain(text):
    return " ".join(html.unescape(re.sub(r"<[^>]*>", " ", text)).split())


def component(page, component_id):
    for module in page["modules"]:
        for item in module["components"]:
            if item["component_id"] == component_id and item["data"]:
                return json.loads(item["data"])
    raise ValueError(f"{page['id']}: missing {component_id}")


def require(text, pattern):
    match = re.search(pattern, text, re.I)
    if not match:
        raise ValueError(f"Review the current wiki text before updating field matched by {pattern}")
    return match


def mechanics(entry_id, page):
    desc = plain(page["desc"])
    if entry_id == 10274:
        m = require(desc, r"obtaining this Curio, lose (\d+) Cosmic Fragments\. Upon losing this Curio, obtain (\d+)")
        return {"obtainCost": int(m[1]), "discardGain": int(m[2])}
    if entry_id == 9967:
        m = require(desc, r"obtain (\d+) Cosmic Fragments each time you enter a Domain.*exceeds (\d+).*all Cosmic Fragments you possess will be lost")
        return {"fragmentsPerDomain": int(m[1]), "destructionAbove": int(m[2]), "fragmentLoss": "all"}
    if entry_id == 10276:
        m = require(desc, r"lose (\d+) random Curio\(s\) of 1- to 2-star rarity.*obtain (\d+) random Curio\(s\) of 1- to 2-star rarity")
        return {"affectedItems": "curios", "loseOnAcquisition": int(m[1]), "gainOnDiscard": int(m[2])}
    if entry_id == 2702:
        m = require(desc, r"auto-battle that cannot be turned off.*DMG dealt by all allies increases by (\d+)%.+Max HP increases by (\d+)%")
        return {"lockedAutoBattle": True, "teamDamagePercent": int(m[1]), "teamMaxHpPercent": int(m[2])}
    if entry_id == 4997:
        points = component(page, "trace")["points"].values()
        abilities = [point for point in points if re.search(r"\bTechnique\b", plain(point["desc"])[:30])]
        if len(abilities) != 1:
            raise ValueError("Silver Wolf LV.999: technique identity changed")
        text = plain(abilities[0]["desc"])
        require(text, r"Use again to dismiss.*does not consume Technique Points")
        cost = require(text, r"attack Normal Enemies, consuming (\d+) Technique Point to instantly defeat them")
        return {"techniqueName": plain(abilities[0]["title"]), "toggleSummon": True,
                "summonInputCost": 0, "normalEnemyDefeatCost": int(cost[1])}
    if entry_id in (8455, 8457, 8458, 8459):
        captions = " ".join(plain(x["imgDesc"]) for x in component(page, "gallery_character")["list"])
        if entry_id == 8455:
            require(captions, r"Each Mask has a unique way to obtain Wishpower")
            require(captions, r"When the Mask levels up, you'll gain a miracle")
            cycle = require(captions, r"when the Mask reaches a level that is a multiple of (\d+), you can select a more powerful Grand Miracle")
            return {"wishpowerDependsOnMask": True, "gainMiracleOnLevelUp": True, "grandMiracleEveryLevels": int(cycle[1])}
        if entry_id == 8459:
            require(captions, r"Most Domains can be leveled up.*after leveling up a Domain, its contents will be enhanced")
            return {"mostDomainsCanLevelUp": True, "levelUpEnhancesContents": True}
        if entry_id == 8457:
            require(captions, r"Boss, Conversion, and Respite Domains.*fixed Domain")
            return {"fixedDestinations": ["boss", "conversion", "respite"]}
        require(captions, r"all displayed Domains will be placed in the Discard Pile")
        require(captions, r"Draw Pile runs out.*returning all Domains from the Discard Pile")
        return {"discardAllOfferedAfterChoosing": True, "refillFromDiscardsWhenEmpty": True}
    return {}


def read_entry(entry_id):
    kind, expected, expected_zh = ENTRIES[entry_id]
    en = fetch_page(entry_id, "en-us")
    zh = fetch_page(entry_id, "zh-cn")
    for page in (en, zh):
        if str(page["id"]) != str(entry_id) or str(page["menu_id"]) != MENUS[kind]:
            raise ValueError(f"{entry_id}: mismatching wiki identity or category")
    if en["name"].strip() != expected or zh["name"].strip() != expected_zh:
        raise ValueError(f"{entry_id}: review localized names")
    filters = {key: value["values"] for key, value in en["filter_values"].items()}
    all_values = [v for group in filters.values() for v in group]
    fields = mechanics(entry_id, en)
    scopes = [v.removeprefix("Divergent Universe: ") for v in all_values if v.startswith("Divergent Universe: ")]
    if scopes:
        fields["expansions"] = sorted(scopes)
    if kind == "character":
        for field, key in (("path", "character_paths"), ("combatType", "character_combat_type")):
            value, = filters[key]
            fields[field] = value
        fields["stars"] = int(require(filters["character_rarity"][0], r"^(\d)-Star$")[1])
    if kind == "blessing":
        path, = filters["filter_key_69"]
        fields["path"] = path
    if kind in ("blessing", "curio", "equation"):
        levels = [re.match(r"^(\d)-Star\b", v) for v in all_values]
        if stars := next((int(m[1]) for m in levels if m), None):
            fields["stars"] = stars
    return {"id": str(entry_id), "kind": kind, "en": expected, "zh": zh["name"].strip(), "fields": fields}


def refresh(output, game_version):
    if output.exists():
        previous = json.loads(output.read_text(encoding="utf-8"))
        if previous.get("gameVersion", game_version) != game_version:
            raise ValueError("Use a new output path to preserve the snapshot for the earlier game version.")
    # A refresh either validates every selected record or leaves the old snapshot intact.
    with ThreadPoolExecutor(max_workers=3) as pool:
        entries = list(pool.map(read_entry, ENTRIES))
    payload = {"asOf": date.today().isoformat(), "gameVersion": game_version, "entries": entries}
    temporary = None
    try:
        with NamedTemporaryFile("w", encoding="utf-8", dir=output.parent, delete=False) as handle:
            temporary = Path(handle.name)
            json.dump(payload, handle, ensure_ascii=False, indent=2)
            handle.write("\n")
        temporary.replace(output)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)
    print(f"{len(entries)} verified HoYoWiki entries -> {output}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=OUTPUT)
    parser.add_argument("--game-version", required=True, help="Game version verified in the client")
    args = parser.parse_args()
    if not re.fullmatch(r"\d+\.\d+", args.game_version):
        parser.error("--game-version expects major.minor")
    refresh(args.output, args.game_version)
