/**
 * Public surface of the transform engine.
 *
 * Everything below is pure: input config in, new config out. No client
 * builder state is imported, so the same engine can serve Clash today and
 * another target once an adapter exists.
 */

export { applyTransform } from './pipeline.js';
export { parseRule, formatRule, parseRules, formatRules, matchRule } from './rule.js';
export { classify, regionOf, protocolOf, tierOf, filterProxies, dedupeProxies } from './proxies.js';
export { buildGroups } from './groups.js';
export { applyRuleOps } from './rules.js';
