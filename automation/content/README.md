# 星铁玩法资料库

资料库可离线查询。随项目提供的 2026-12-08 快照包含 48 个目录、5,431 个独立 HoYoWiki 条目、5,425 个双语名称及 1,932 个带结构化详情的条目。版本 4.7 的共享规则覆盖差分宇宙和货币战争。目录采集日期、游戏版本和当前赛季分别核对。[HoYoWiki](https://wiki.hoyolab.com/pc/hsr/home)

4.7「入画奇航」的共享图鉴 `currency_index_voyage` 收录 189 项，包括 60 个角色条目、23 种羁绊、57 件装备、6 种消耗品、21 项投资、6 个投资环境和 16 种主角光环。包含可以查看的预览。`currency_standard_voyage` 与 `currency_overclock_voyage` 分别保存标准和超频博弈的当局规则。按名称、类别、版本和赛季匹配，共享字段由当前模式补充和修正。用户核实的新增公共事实保存到本机插件目录，供后续比较复用。参见[首次检查和增量收录](../README.md#货币战争图鉴与增量收录)。

局内记录涵盖商店角色、羁绊、投资策略、投资环境、装备、主角光环与阵容攻略。商店记录可用于查费用和羁绊，角色职责与站位仅在读到技能页时填写。同名投资和装备通过 `kind` 区分。局内攻略反映一套推荐阵容，每局先查看当前攻略和实际技能。标准博弈的经济与效果独立核实。

## 从项目根目录查询

| 目标 | 命令 |
| --- | --- |
| 查看实际覆盖范围 | `node automation/content/query.mjs --overview` |
| 按中文名搜索角色 | `node automation/content/query.mjs --search 银狼 --family game --kind character` |
| 筛选位面饰品 | `node automation/content/query.mjs --search --kind relic-set --field "relicType=Planar Ornaments" --limit 10` |
| 查看副本掉落条目 ID | `node automation/content/query.mjs --get 585` |
| 查找可导航的蓝色游乐机 | `node automation/content/query.mjs --get "Play Super Dreamy Slots"` |
| 查共享图鉴的羁绊 | `node automation/content/query.mjs 少女乐队 currency_index_voyage 4.7` |
| 核对特定模式的羁绊档位 | `node automation/content/query.mjs Counter currency_overclock_voyage 4.7` |
| 合并本机截图证据及实际报价 | `node automation/content/query.mjs --local --get "Play Super Dreamy Slots"` |

`--search` 返回总数和一页结果，支持 `--limit`、`--offset`、`--family`、`--kind` 和可重复的 `--field 属性=值`。属性支持点分路径，如 `stages.possibleDrops.id=141`。通过 `--get` 获取精确匹配。Agent 也可调用 `searchContent`、`contentDetails`、`contentOverview`；需要版本约束时调用 `lookupContent(name, { mode, version, kind })`。[检索模块](search.mjs) · [版本查询](catalog.mjs)

## 来源和证据

- 两份 Wiki 索引收录条目 ID、名称、属性、数值、关联和来源链接，`details.en/zh` 按语言保留可核实的字段。正文、角色立绘、音频和 Wiki 页面缓存留在数据源或本机。游戏名称、角色名和机制名称沿用游戏官方标识。[主索引](wiki-index.json) · [副本与材料索引](wiki-extra.json)
- 精选 Wiki 条目与共享规则通过 ID 和游戏版本关联。`fieldSources` 指向官方页面或共享规则的 JSON 记录。局内卡面与 Wiki 有出入时，`differences` 保留两种读数。`--overview` 的 `localOnly` 统计官方索引以外的独立模式条目。当前选择、角色状态、资源余额和档位领取情况以当次画面为准。[精选条目](wiki.json) · [共享规则](gameplay-rules.json)
- 使用 `--local` 后，个人观察按玩法和版本合并，`captures` 和 `fieldSources` 可定位本机凭证。使用模块时，在启动 Node 前设置 `STAR_RAIL_CATALOG_LOCAL=1` 可以启用同一层。默认读取项目的 `.local/catalog/*.json`；通过 `STAR_RAIL_CATALOG_DIR` 可选择其他个人资料目录。

个人观察文件使用下列结构。自定义实体应填写 `kind`、`en` 以及可选的 `zh` 和 `aliases`。同版本中已收录的实体可以直接复用玩法和 ID。`evidence` 填写相对当天凭证目录的文件名，查询器先匹配 `.local/receipts/<日期>/` 中的文件，早期记录可从 `凭证/<日期>/` 继续读取。

```json
{
  "version": "4.7",
  "asOf": "2000-01-01",
  "records": [
    {
      "mode": "arcadian_chronicles",
      "id": "wealth-blue-machine",
      "fields": { "exampleQuotedCost": 10 },
      "evidence": ["example.jpg"]
    }
  ]
}
```

## 刷新官方资料

使用 Python 3.10 或以上版本，在项目根目录执行。两份索引都支持显式选择缓存目录和输出路径。主索引默认使用 `--details gameplay`，只补名称和分类时可用 `--details index`。精选条目的游戏版本需要手动与客户端核对。[采集与核验说明](WIKI_INDEX.md)

```powershell
python automation/content/sync_wiki_index.py --details gameplay
python automation/content/sync_wiki_extra.py
python automation/content/sync_hoyowiki.py --game-version 4.7
python automation/content/verify_wiki_index.py
node --test automation/content-search.test.mjs automation/game-content.test.mjs automation/game-choices.test.mjs
```
