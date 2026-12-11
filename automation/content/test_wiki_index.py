import tempfile
import unittest
from pathlib import Path

from sync_wiki_index import Wiki, catalog_fields, link_currency_facts, list_locale, relic_classification
from wiki_index_details import base_info, compact_detail, effect_facts, level_80


class WikiIndexTests(unittest.TestCase):
    def test_named_stats_and_conditions_remain_distinct(self):
        facts = effect_facts("When an ally's HP percentage drops below 25%, they ignore 20% DEF.")
        self.assertEqual(facts["hpBelowPercent"], [25])
        self.assertEqual(facts["defIgnorePercent"], [20])
        self.assertNotIn("unconditionalStatPercent", facts)
        self.assertNotIn("critRate", facts)

    def test_set_bonus_records_independent_stat_and_preserves_tier(self):
        data = '{"two_set_effect":"攻击力提高12%。","four_set_effect":"装备者施放战技后，暴击率提高8%，最多叠加3层。"}'
        part = {"component_id": "reliquary_set_effect", "data": data}
        result = compact_detail(108, "zh", {"modules": [{"components": [part]}]})
        self.assertEqual(result["setBonuses"]["2"]["unconditionalStatPercent"], {"攻击力": 12})
        self.assertEqual(result["setBonuses"]["4"]["maxStacks"], [3])
        self.assertNotIn("unconditionalStatPercent", result["setBonuses"]["4"])

    def test_null_base_fields_and_explicit_thresholds(self):
        listing = {"list": [{"key": "羁绊类型", "value": None}, {"key": "羁绊分级", "value": ["3/4/5/7"]}]}
        self.assertEqual(base_info(listing), {"thresholds": [3, 4, 5, 7]})
        self.assertEqual(level_80({"list": [{"key": "Lv. 70", "combatList": None}]}), {})
        self.assertEqual(catalog_fields({"filter_key_67": ["2星方程"]})["stars"], 2)

    def test_incomplete_or_duplicate_pages_stop_refresh(self):
        class BrokenWiki:
            def page(self, menu, lang, number):
                return {"total": 2, "rows": [{"id": "5", "name": "A"}, {"id": "5", "name": "A"}]}
        with self.assertRaisesRegex(ValueError, "overlapping"):
            list_locale(BrokenWiki(), 104, "en")

    def test_cache_hits_and_force_refresh(self):
        with tempfile.TemporaryDirectory() as temp:
            cache = Path(temp)
            self.assertEqual(Wiki(cache).cached("a", lambda: 1), 1)
            self.assertEqual(Wiki(cache).cached("a", lambda: 2), 1)
            self.assertEqual(Wiki(cache, refresh=True).cached("a", lambda: 2), 2)
            self.assertEqual(Wiki(cache).cached("a", lambda: 3), 2)

    def test_inbound_bond_fact_carries_its_true_source(self):
        bond = {"id": "5230", "menuId": "168", "en": "Elation", "zh": "欢愉", "fields": {},
                "details": {"zh": {"members": [{"id": "5229", "menuId": "164", "name": "银狼LV. 999"}]}}}
        unit = {"id": "5229", "menuId": "164", "fields": {}}
        link_currency_facts([bond, unit])
        entry, = unit["fields"]["memberOfBonds"]
        self.assertEqual(entry["sourceField"], "members")
        self.assertIn("5230?lang=zh-cn", entry["source"])

    def test_planar_classification_needs_both_pieces_and_set_tiers(self):
        row = {"kind": "relic-set", "fields": {}, "sources": {"en": "test"}, "details": {
            "en": {"pieces": ["sphere", "rope"], "setBonuses": {"2": {}, "4": {}}}}}
        relic_classification(row)
        self.assertNotIn("relicType", row["fields"])
        del row["details"]["en"]["setBonuses"]["4"]
        relic_classification(row)
        self.assertEqual(row["fields"]["relicType"], "Planar Ornaments")
        self.assertEqual(row["fieldBasis"]["relicType"]["source"], "test")


if __name__ == "__main__":
    unittest.main()
