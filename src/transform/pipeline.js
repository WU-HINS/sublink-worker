/**
 * Transform pipeline: the single entry point shared by every client builder.
 *
 * Stages run in a fixed order (proxies -> groups -> rules -> providers) because
 * each stage consumes the previous one's output: rules can only be remapped
 * once the final group set is known.
 */

import { filterProxies, renameProxies, dedupeProxies } from './proxies.js';
import { buildGroups } from './groups.js';
import { applyRuleOps } from './rules.js';
import { parseRule } from './rule.js';

const KNOWN_KEYS = new Set(['proxies', 'groups', 'rules', 'rule-providers']);
const BUILTIN_TARGETS = new Set(['DIRECT', 'REJECT', 'REJECT-DROP', 'PASS', 'COMPATIBLE']);

export function applyTransform(config, spec) {
	const warnings = [];
	if (!spec || typeof spec !== 'object') return { config: config, warnings: warnings };

	for (const key of Object.keys(spec)) {
		if (!KNOWN_KEYS.has(key)) warnings.push('unknown transform section ignored: ' + key);
	}

	const next = clone(config);
	next.proxies = Array.isArray(next.proxies) ? next.proxies.slice() : [];
	next['proxy-groups'] = Array.isArray(next['proxy-groups']) ? next['proxy-groups'].slice() : [];

	applyProxyStage(next, spec.proxies, warnings);
	applyGroupStage(next, spec.groups, warnings);
	applyRuleStage(next, spec.rules, spec.groups, warnings);
	applyProviderStage(next, spec['rule-providers'], warnings);
	validateReferences(next, warnings);

	return { config: next, warnings: warnings };
}

function applyProxyStage(config, spec, warnings) {
	if (!spec) return;
	if (spec.include || spec.exclude) {
		const result = filterProxies(config.proxies, spec);
		config.proxies = result.kept;
		if (result.removed.length) warnings.push('proxies filtered: ' + result.removed.length);
	}
	if (Array.isArray(spec.rename) && spec.rename.length) {
		config.proxies = renameProxies(config.proxies, spec.rename);
	}
	if (spec.dedupe) {
		const before = config.proxies.length;
		config.proxies = dedupeProxies(config.proxies);
		if (before !== config.proxies.length) warnings.push('duplicate proxies merged: ' + (before - config.proxies.length));
	}
}

function applyGroupStage(config, spec, warnings) {
	if (!spec) return;
	const existing = config['proxy-groups'] || [];
	const generated = buildGroups(config.proxies, spec, existing);
	config['proxy-groups'] = spec.replace ? generated : mergeGroups(existing, generated, warnings);

	const seenNames = new Set();
	for (const group of config['proxy-groups']) {
		if (!group || !group.name) continue;
		if (seenNames.has(group.name)) warnings.push('duplicate group name: ' + group.name);
		seenNames.add(group.name);
	}
}

function mergeGroups(existing, generated, warnings) {
	const byName = new Map();
	for (const group of existing) {
		if (group && group.name) byName.set(group.name, group);
	}
	const out = existing.slice();
	for (const group of generated) {
		if (byName.has(group.name)) {
			warnings.push('group already exists, kept original: ' + group.name);
			continue;
		}
		out.push(group);
	}
	return out;
}

function applyRuleStage(config, spec, specGroups, warnings) {
	if (!spec) return;
	const valid = collectTargets(config);
	const fallback = resolveFallback(config, spec, warnings);
	const aliases = (specGroups && specGroups.remap) || {};
	const pick = function (candidate) { return valid.has(candidate) ? candidate : fallback; };
	const remap = function (target) {
		if (!target || valid.has(target)) return target;
		// A replaced group leaves rules pointing at a name that no longer exists.
		// Blindly falling back to the main proxy group would send domestic traffic
		// through the proxy, so the old name is classified first: an explicit
		// alias wins, then the closest semantic builtin, then the fallback.
		if (aliases[target]) return pick(aliases[target]);
		if (/拦截|广告|block|reject|advert/i.test(target)) return pick('REJECT');
		if (/直连|direct|国内|local|私有|局域网|private|china|\bcn\b/i.test(target)) return pick('DIRECT');
		return fallback;
	};
	config.rules = applyRuleOps(config.rules || [], spec, { warnings: warnings, remap: remap });
}

function applyProviderStage(config, spec, warnings) {
	if (!spec || typeof spec !== 'object') return;
	const providers = config['rule-providers'] || {};
	config['rule-providers'] = Object.assign({}, providers, spec);
	if (Object.keys(spec).length) warnings.push('rule-providers merged: ' + Object.keys(spec).length);
}

function collectTargets(config) {
	const names = new Set(BUILTIN_TARGETS);
	for (const proxy of config.proxies || []) if (proxy && proxy.name) names.add(proxy.name);
	for (const group of config['proxy-groups'] || []) if (group && group.name) names.add(group.name);
	return names;
}

function resolveFallback(config, spec, warnings) {
	if (spec.fallback) return spec.fallback;
	const groups = config['proxy-groups'] || [];
	const firstSelect = groups.find(function (group) { return group && group.type === 'select'; });
	if (firstSelect) return firstSelect.name;
	if (groups.length && groups[0].name) return groups[0].name;
	warnings.push('no proxy group available for fallback; rules will point at DIRECT');
	return 'DIRECT';
}

function validateReferences(config, warnings) {
	const valid = collectTargets(config);
	for (const group of config['proxy-groups'] || []) {
		if (!group || !Array.isArray(group.proxies)) continue;
		const before = group.proxies.length;
		group.proxies = group.proxies.filter(function (member) {
			if (!member) return false;
			if (valid.has(member)) return true;
			warnings.push('dangling group member dropped: ' + group.name + ' -> ' + member);
			return false;
		});
		if (group.proxies.length !== before && group.proxies.length === 0) {
			warnings.push('group left empty: ' + group.name);
		}
	}

	const dangling = [];
	const kept = [];
	for (const line of config.rules || []) {
		const rule = parseRule(line);
		if (!rule.target || valid.has(rule.target) || rule.type === 'RAW') { kept.push(line); continue; }
		dangling.push(line);
	}
	if (dangling.length) {
		warnings.push('rules with unknown target dropped: ' + dangling.length);
		config.rules = kept;
	}
}

function clone(value) {
	return JSON.parse(JSON.stringify(value || {}));
}
