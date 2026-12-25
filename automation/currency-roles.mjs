import records from './content/local-records.mjs';
import { createCurrencyPlacementCheck } from './currency-placement.mjs';

export const checkCurrencyPlacement = createCurrencyPlacementCheck(records);
