"""Extract compact facts from published detail components. Never store story or effect prose."""

import html
import json
import re


def plain(value):
    return " ".join(html.unescape(re.sub(r"<[^>]*>", " ", str(value))).split())


def numeric(value):
    return float(value) if "." in value else int(value)


def references(values):
    result = []
    for value in values:
        raw = html.unescape(value.strip())
        if not (raw.startswith("$[") and raw.endswith("]$")):
            continue
        for item in json.loads(raw[1:-1]):
            if item.get("ep_id"):
                link = {"id": str(item["ep_id"]), "name": plain(item["name"])}
                if item.get("menuId"):
                    link["menuId"] = str(item["menuId"])
                if item.get("amount"):
                    link["amount"] = item["amount"]
                result.append(link)
    return result


RELATIONSHIPS = {
    "faction": "factions", "阵营": "factions", "recommended equipment": "recommendedEquipment",
    "推荐装备": "recommendedEquipment", "bond": "bonds", "羁绊": "bonds", "羁绊角色": "members",
    "羁绊装备": "bondEquipment", "适配角色": "recommendedCharacters", "合成公式": "ingredients",
    "关联条目": "related", "related entries": "related",
}


def base_info(component):
    result = {}
    for item in component.get("list") or []:
        key = plain(item.get("key", "")).lower()
        values = [v for v in (item.get("value") or []) if isinstance(v, str) and v.strip()]
        if not values:
            continue
        text = " ".join(plain(v) for v in values)
        if key in RELATIONSHIPS:
            relations = references(values)
            if relations:
                result[RELATIONSHIPS[key]] = relations
            elif not text.startswith("$") and len(text) < 140:
                result[RELATIONSHIPS[key]] = [s.strip() for s in re.split(r"[,、，]", text) if s.strip()]
        elif key in ("羁绊分级", "bond level") and re.fullmatch(r"\d+(\s*/\s*\d+)+", text):
            result["thresholds"] = [int(n) for n in re.findall(r"\d+", text)]
        elif key in ("出现位面", "planes") and (numbers := re.findall(r"\d+", text)):
            result["offeredPlanes"] = list(dict.fromkeys(map(int, numbers)))
        elif key in ("实装版本", "release version") and re.fullmatch(r"\d+\.\d+", text):
            result["introducedVersion"] = text
        elif key in ("费用", "cost") and text.isdigit():
            result["cost"] = int(text)
        else:
            for normalized, labels in {
                "position": ("站位", "position"), "role": ("定位", "role"),
                "bondType": ("羁绊类型", "bond type"), "tier": ("稀有度", "rarity"),
            }.items():
                if key in labels and len(text) < 80 and not text.startswith("$"):
                    result[normalized] = text
    return result


STATS = {
    "基础生命值": "hp", "基础攻击力": "atk", "基础防御力": "def", "基础速度": "spd",
    "base hp": "hp", "base atk": "atk", "base def": "def", "base spd": "spd",
}


def level_80(ascension):
    for level in reversed(ascension.get("list") or []):
        if not re.fullmatch(r"(?:lv\.?\s*|等级\s*)80", plain(level.get("key", "")), re.I):
            continue
        result = {}
        for row in level.get("combatList") or []:
            key = STATS.get(plain(row.get("key", "")).lower())
            values = [plain(v).replace(",", "") for v in row.get("values") or []]
            if key and values and re.fullmatch(r"\d+(?:\.\d+)?", values[0]):
                result[key] = numeric(values[0])
        if result:
            return result
    return {}


ABILITY = re.compile(r"^(Basic ATK|Skill|Ultimate|Talent|Technique|Memosprite Skill|Memosprite Talent|"
                     r"Bonus Ability|Elation Skill|普攻|战技|终结技|天赋|秘技|忆灵技|忆灵天赋|额外能力|欢愉技)\b", re.I)


def abilities(trace):
    result = []
    for point in (trace.get("points") or {}).values():
        text = plain(point.get("desc", ""))
        category = ABILITY.match(text)
        name = plain(point.get("title", ""))
        if category and name:
            result.append({"type": category[1], "name": name})
    return result


def effect_facts(text):
    text = plain(text)
    if not text:
        return {}
    result = {}
    # Each match encodes the relation explicitly. Unbound numbers are not effects.
    for key, pattern in {
        "maxStacks": r"(?:最多叠加\s*(\d+)\s*层|stack(?:s)? up to\s*(\d+)\s*time)",
        "fixedChancesPercent": r"(?:(\d+(?:\.\d+)?)%\s*(?:的)?固定概率|(\d+(?:\.\d+)?)%\s+fixed chance)",
        "baseChancesPercent": r"(?:(\d+(?:\.\d+)?)%\s*(?:的)?基础概率|(\d+(?:\.\d+)?)%\s+base chance)",
        "triggerAfterNodes": r"(?:([0-9]+)\s*个节点后|after\s+(\d+)\s+nodes?)",
    }.items():
        values = [numeric(next(v for v in m.groups() if v)) for m in re.finditer(pattern, text, re.I)]
        if values:
            result[key] = list(dict.fromkeys(values))
    for key, pattern in {"battleStart": r"进入战斗时|战斗开始时|at the start of (?:the )?(?:combat|battle)|upon entering battle",
                         "onAcquisition": r"获得该奇物时|获得该奇物后|upon obtaining this curio|when obtaining this curio",
                         "onDiscard": r"失去该奇物时|upon losing this curio|when losing this curio",
                         "onDomainEntry": r"每次进入.{0,5}区域|each time you enter a domain"}.items():
        if re.search(pattern, text, re.I):
            result[key] = True
    topics = {
        "skill-points": r"skill points?|战技点", "cosmic-fragments": r"cosmic fragments?|宇宙碎片",
        "critical-rate": r"crit rate|暴击率", "critical-damage": r"crit dmg|暴击伤害",
        "follow-up": r"follow-up attack|追加攻击", "break": r"weakness break|break effect|弱点击破|击破特攻",
        "damage-over-time": r"\bdot\b|damage over time|持续伤害", "shield": r"\bshields?\b|护盾",
        "healing": r"\bheal(?:ing|s)?\b|治疗", "energy": r"\benergy\b|能量",
        "speed": r"\bspd\b|速度", "coin": r"\bcoins?\b|金币", "curios": r"\bcurios?\b|奇物",
        "blessing": r"\bblessings?\b|祝福", "beacon": r"\bbeacons?\b|信标",
        "elation": r"\belation\b|欢愉", "punchline": r"\bpunchline\b|笑点", "attack": r"\batk\b|攻击力",
        "basic-attack": r"basic atk|普攻", "ultimate": r"\bultimate|终结技", "skill": r"\bskill\b|战技",
        "true-damage": r"true dmg|真实伤害", "damage-taken": r"dmg taken|受到的伤害",
        "debuff": r"\bdebuffs?\b|负面效果", "crowd-control": r"crowd control|控制类",
        "memosprite": r"\bmemosprites?\b|忆灵", "hp": r"\bhp\b|生命值", "shop": r"\bshop\b|商店",
        "domain": r"\bdomains?\b|区域", "dealt-damage": r"dmg dealt|deals? dmg|造成伤害",
    }
    mentioned = [tag for tag, pattern in topics.items() if re.search(pattern, text, re.I)]
    if mentioned:
        result["mentionedMechanics"] = mentioned
    # Terms and values co-occurring in an explicit modifier; do not treat conditional buffs as permanent.
    metric_words = {
        "critRate": ("暴击率", "CRIT Rate"), "critDmg": ("暴击伤害", "CRIT DMG"),
        "atk": ("攻击力", "ATK"), "spd": ("速度", "SPD"), "def": ("防御力", "DEF"),
        "maxHp": ("生命上限", "Max HP"), "breakEffect": ("击破特攻", "Break Effect"),
        "effectHitRate": ("效果命中", "Effect Hit Rate"), "effectRes": ("效果抵抗", "Effect RES"),
        "damage": ("造成的伤害", "DMG dealt"), "healing": ("治疗量", "Outgoing Healing"),
    }
    modifiers = []
    number_series = r"(\d+(?:\.\d+)?(?:\s*/\s*\d+(?:\.\d+)?)*)\s*([%％])"
    for metric, (zh, en) in metric_words.items():
        for pattern in (zh + r"\s*(提高|降低|增加|减少)\s*" + number_series,
                        en + r"\s*(increases? by|decreases? by|is increased by|is reduced by)\s*" + number_series):
            for match in re.finditer(pattern, text, re.I):
                direction = "down" if match[1].lower() in ("降低", "减少", "decreases by", "decrease by", "is reduced by") else "up"
                mod = {"metric": metric, "direction": direction, "percentValues": [numeric(n.strip()) for n in match[2].split("/")]}
                if mod not in modifiers:
                    modifiers.append(mod)
    if modifiers:
        result["conditionalityUnresolvedModifiers"] = modifiers
    term_names = re.findall(r'"([^"{}#]{2,42})"|【([^【】{}#]{2,24})】', text)
    named = list(dict.fromkeys(a or b for a, b in term_names))
    if named:
        result["namedMechanicsMentioned"] = named[:6]
    # Keep the amount with its subject; the trigger, actor, and scope still come from the page.
    quantitative = {
        "damageTakenUpPercent": r"increases DMG taken by (?:the )?(?:attack |enemy )?targets? by\s*(\d+(?:\.\d+)?)%",
        "damageDealtUpPercent": r"increases DMG dealt by\s*(\d+(?:\.\d+)?)%",
        "originalDamageRatioPercent": r"(\d+(?:\.\d+)?)% of the original (?:DMG|multiplier)",
        "hpBelowPercent": r"HP percentage (?:drops|falls) below\s*(\d+(?:\.\d+)?)%",
        "defIgnorePercent": r"ignore(?:s)?\s*(\d+(?:\.\d+)?)%\s*(?:of (?:the )?(?:target.s |enemy.s )?)?DEF",
        "shopPriceReductionPercent": r"reduces the prices? (?:for|of) shop items by\s*(\d+(?:\.\d+)?)%",
        "punchlineGain": r"gains?\s*(\d+)\s*Punchline",
        "stackApplication": r"appl(?:y|ies)\s*(\d+)\s*stack",
        "atkReductionPercent": r"reduces (?:characters?'?s? |the wearer.s |all allies. )?ATK by\s*(\d+(?:\.\d+)?)%",
        "hpCostMaxHpPercent": r"consume HP equal to\s*(\d+(?:\.\d+)?)% of (?:their|the character.s) Max HP",
        "gainPerDomainFragments": r"obtain\s*(\d+) Cosmic Fragments each time you enter a Domain",
        "fragmentLossThresholdAbove": r"Cosmic Fragments you possess exceeds\s*(\d+)",
    }
    for key, pattern in quantitative.items():
        values = list(dict.fromkeys(numeric(m[1]) for m in re.finditer(pattern, text, re.I)))
        if values:
            result[key] = values
    for key, pattern in {
        "minimumSpeedMentioned": r"(?:速度大于等于|速度达到|SPD reaches|SPD is at least)\s*(\d+)",
        "durationTurnsMentioned": r"(?:持续\s*(\d+)\s*回合|lasting (?:for )?(\d+) turn)",
    }.items():
        values = [int(next(v for v in m.groups() if v)) for m in re.finditer(pattern, text, re.I)]
        if values:
            result[key] = list(dict.fromkeys(values))
    return result


def compact_detail(menu, lang, page):
    result = {}
    for module in page.get("modules") or []:
        for component in module.get("components") or []:
            cid = component.get("component_id")
            if cid not in {"baseInfo", "ascension", "trace", "equipment_skill", "reliquary_set_effect", "set", "textual_research"}:
                continue
            if not component.get("data"):
                continue
            data = json.loads(component["data"])
            if cid == "baseInfo":
                result.update(base_info(data))
            elif cid == "ascension" and (stats := level_80(data)):
                result["baseStatsAt80"] = stats
            elif cid == "trace" and (skills := abilities(data)):
                result["abilities"] = skills
            elif cid == "equipment_skill" and (name := plain(data.get("skill_name", ""))):
                result["skillName"] = name
                if facts := effect_facts(data.get("skill_desc", "")):
                    result["skillMechanics"] = facts
            elif cid == "set":
                pieces = [plain(row.get("title", "")) for row in data.get("list") or [] if row.get("title")]
                if pieces:
                    result["pieces"] = pieces
            elif cid == "reliquary_set_effect":
                tiers = {}
                for count, field in ((2, "two_set_effect"), (4, "four_set_effect")):
                    if desc := plain(data.get(field, "")):
                        tiers[str(count)] = effect_facts(desc)
                        # Restrict to a standalone numerical stat gain. Conditional clauses are not base stats.
                        match = re.match(r"^(攻击力|击破特攻|速度|效果命中|暴击率|暴击伤害|生命上限|防御力)提高\s*(\d+(?:\.\d+)?)%[。.]",
                                         desc)
                        if match:
                            tiers[str(count)]["unconditionalStatPercent"] = {match[1]: numeric(match[2])}
                        else:
                            english = re.match(r"^Increases (?:the )?(?:wearer's )?(SPD|ATK|DEF|CRIT Rate|CRIT DMG|Break Effect|Max HP|Effect RES|Effect Hit Rate) by (\d+(?:\.\d+)?)%[.]", desc, re.I)
                            if english:
                                tiers[str(count)]["unconditionalStatPercent"] = {english[1]: numeric(english[2])}
                if tiers:
                    result["setBonuses"] = tiers
            elif cid == "textual_research" and menu in (128, 155):
                for row in data.get("list") or []:
                    if plain(row.get("title", "")).casefold() in ("enhanced effect", "强化效果", "升级效果"):
                        if facts := effect_facts(row.get("desc", "")):
                            result["enhancedMechanics"] = facts
    if menu in (127, 128, 146, 148, 154, 155, 164, 165, 166, 167, 168):
        if facts := effect_facts(page.get("desc", "")):
            result["mechanics"] = facts
    return result
