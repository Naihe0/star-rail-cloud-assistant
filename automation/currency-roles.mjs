import records from './content/local-records.mjs';
import { createCurrencyPlacementCheck } from './currency-placement.mjs';

const catalog = createCurrencyPlacementCheck(records);
// Verified in both the 4.8 standard character detail and shop. Resolve
// aliases through the catalog first and keep explicit in-run detail first.
const verified48 = createCurrencyPlacementCheck({
  version:'4.8',
  records:records.records.filter(r=>r.kind==='lineup-character' && r.zh==='灵砂')
    .map(r=>({...r,fields:{...r.fields,positions:['front','back']}}))
});

export function checkCurrencyPlacement(input) {
  const result=catalog(input);
  if(result.source==='catalog' && result.name==='灵砂' && input.version==='4.8' &&
      input.runMode==='standard')return verified48(input);
  return result;
}
