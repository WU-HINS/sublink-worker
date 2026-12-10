export { applyTransform } from './pipeline.js';
export { parseRule, formatRule, parseRules, formatRules } from './rule.js';
export { classify, regionOf, protocolOf, tierOf, filterProxies, dedupeProxies } from './proxies.js';
export { buildGroups } from './groups.js';
export { applyRuleOps, matchRule } from './rules.js';
export { toIR as clashToIR, fromIR as clashFromIR } from './adapters/clash.js';
export { toIR as singboxToIR, fromIR as singboxFromIR } from './adapters/singbox.js';
export { toIR as surgeToIR, fromIR as surgeFromIR } from './adapters/surge.js';
