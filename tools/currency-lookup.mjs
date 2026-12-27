// Offline companion for a checkout paired with an older plugin. No suite
// extraction, account access, journal writes, browser or game session.
import {createCurrencyIndex,currencyIndexFile} from '../automation/currency-index.mjs';
import {dataHome} from '../plugins/star-rail/lib/settings.mjs';

import {currencyCategories,currencyPage} from '../plugins/star-rail/lib/currency-library.mjs';
const usage='用法　node tools/currency-lookup.mjs 4.8 standard 策略/买断制 角色/灵砂 消耗品/员工投影仪';

async function readPage([version,runMode,...names]){
  if(version!=='4.8' || runMode!=='standard' || !names.length || names.length>100)throw Error('usage');
  const file=currencyIndexFile(undefined,dataHome(),version);
  const query=createCurrencyIndex(file,version);
  return currencyPage(query,names);
}

try{
  console.log(JSON.stringify(await readPage(process.argv.slice(2))));
}catch(error){
  console.error(['usage','invalid-index-query'].includes(error.message)
    ? usage+'\n分类　'+currencyCategories.join('、')
    :'无法读取本机货币战争资料，请核对插件 home、版本与资料文件。');
  process.exitCode=1;
}
