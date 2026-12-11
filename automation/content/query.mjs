import { parseArgs } from 'node:util';

const usage = `node automation/content/query.mjs 名称 [玩法] [版本]
node automation/content/query.mjs --overview
node automation/content/query.mjs --search [关键词] [--family 类别] [--kind 类型] [--field 属性=值] [--limit 数量] [--offset 起始]
node automation/content/query.mjs --get 名称或ID [--family 类别] [--kind 类型]
以上查询均可添加 --local，合并本机 .local/catalog/ 下的同版本记录。`;

try {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    overview:{type:'boolean'}, search:{type:'boolean'}, get:{type:'boolean'}, help:{type:'boolean'}, local:{type:'boolean'},
    family:{type:'string'}, kind:{type:'string'}, field:{type:'string',multiple:true},
    limit:{type:'string'}, offset:{type:'string'},
  }});
  if (values.local) process.env.STAR_RAIL_CATALOG_LOCAL = '1';
  const { lookupContent } = await import('./catalog.mjs');
  const [name, mode = 'arcadian_chronicles', version = '4.7'] = positionals;
  const commands = [values.overview,values.search,values.get].filter(Boolean).length;
  const hasFilters = ['family','kind','field','limit','offset'].some(k => values[k] !== undefined);
  if (values.help) console.log(usage);
  else if (commands > 1 || (commands && positionals.length > 1) || (!commands && (!name || hasFilters || positionals.length > 3)) ||
    (values.overview && (name || hasFilters)) || (values.get && (!name || values.field || values.limit || values.offset))) {
    throw Error(usage);
  } else {
    let result;
    if (!commands) result = lookupContent(name, { mode, version });
    if (commands || (!result && positionals.length === 1)) {
      const { contentOverview, contentDetails, searchContent } = await import('./search.mjs');
      if (values.overview) result = contentOverview();
      else if (values.search) {
        const fields = Object.create(null);
        for (const pair of values.field ?? []) {
          const i = pair.indexOf('=');
          if (i <= 0 || i === pair.length-1) throw Error('属性筛选请使用 --field 属性=值');
          fields[pair.slice(0,i)] = pair.slice(i+1);
        }
        result = searchContent(name, { family: values.family, kind: values.kind, fields,
          limit: Number(values.limit ?? 15), offset: Number(values.offset ?? 0) });
      } else {
        const matches = contentDetails(name, values);
        result = matches.length === 1 ? matches[0] : matches.length ? matches : null;
      }
    }
    console.log(JSON.stringify(result,null,2));
    if (result === null) process.exitCode = 1;
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
