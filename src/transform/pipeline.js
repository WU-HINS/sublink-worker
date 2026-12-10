/**
 * Transform pipeline.
 *
 * Everything below the adapters is target-agnostic: an adapter lifts a built
 * config into the IR, the stages edit the IR, a second adapter call emits the
 * config again. Rule surgery is therefore written once and works for every
 * client that has an adapter.
 */

import { toIR as clashToIR, fromIR as clashFromIR } from './adapters/clash.js';
import { toIR as singboxToIR, fromIR as singboxFromIR } from './adapters/singbox.js';
import { toIR as surgeToIR, fromIR as surgeFromIR } from './adapters/surge.js';
import { filterProxies, renameProxies, dedupeProxies } from './proxies.js';
import { buildGroups } from './groups.js';
import { applyRuleOps, parseSpecRules } from './rules.js';

const ADAPTERS = {
	clash: { toIR: clashToIR, fromIR: clashFromIR },
	singbox: { toIR: singboxToIR, fromIR: singboxFromIR },
	surge: { toIR: surgeToIR, fromIR: surgeFromIR }
};

const KNOWN_KEYS = new Set(['proxies', 'groups', 'rules', 'rule-providers']);
const BUILTIN_TARGETS = new Set(['DIRECT', 'REJECT', 'REJECT-DROP', 'PASS', 'COMPATIBLE']);

export function applyTransform(config, spec, target) {
	const warnings = [];
	const adapter = ADAPTERS[target || 'clash'];
	if (!adapter) return { config: config, warnings: ['unsupported target: ' + target] };
	if (!spec || typeof spec !== 'object') return { config: config, warnings: warnings };

	for (const key of Object.keys(spec)) {
		if (!KNOWN_KEYS.has(key)) warnings.push('unknown transform section ignored: ' + key);
	}

	const ir = adapter.toIR(config);
	applyProxyStage(ir, spec.proxies, warnings);
	// Providers are merged before rules so a spec may reference a rule-set it
	// defines itself without the reference being pruned as unknown.
	applyProviderStage(ir, spec['rule-providers'], target, warnings);
	applyGroupStage(ir, spec.groups, warnings);
	applyRuleStage(ir, spec.rules, spec.groups, warnings);
	validateReferences(ir, warnings);

	return { config: adapter.fromIR(ir), warnings: warnings };
}

function applyProxyStage(ir, spec, warnings) {
	if (!spec) return;
	if (spec.include || spec.exclude) {
		const result = filterProxies(ir.proxies, spec);
		ir.proxies = result.kept;
		if (result.removed.length) warnings.push('proxies filtered: ' + result.removed.length);
	}
	if (Array.isArray(spec.rename) && spec.rename.length) {
		ir.proxies = renameProxies(ir.proxies, spec.rename).map(function (proxy) {
			return Object.assign({}, proxy, { name: proxy.name });
		});
	}
	if (spec.dedupe) {
		const before = ir.proxies.length;
		ir.proxies = dedupeProxies(ir.proxies);
		if (before !== ir.proxies.length) warnings.push('duplicate proxies merged: ' + (before - ir.proxies.length));
	}
}

function applyGroupStage(ir, spec, warnings) {
	if (!spec) return;
	const existing = ir.groups || [];
	const generated = buildGroups(ir.proxies, spec, existing);
	ir.groups = spec.replace ? generated : mergeGroups(existing, generated, warnings);

	const seen = new Set();
	for (const group of ir.groups) {
		if (!group || !group.name) continue;
		if (seen.has(group.name)) warnings.push('duplicate group name: ' + group.name);
		seen.add(group.name);
	}
}

function mergeGroups(existing, generated, warnings) {
	const byName = new Set(existing.map(function (group) { return group.name; }));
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

function applyRuleStage(ir, spec, specGroups, warnings) {
	if (!spec) return;
	const aliases = (specGroups && specGroups.remap) || {};
	const fallback = resolveFallback(ir, spec, warnings);
	const valid = collectTargets(ir);
	const pick = function (candidate) { return valid.has(candidate) ? candidate : fallback; };

	const remap = function (target) {
		if (!target || valid.has(target)) return target;
		// A replaced group leaves rules pointing at a name that no longer exists.
		// Falling back blindly would send domestic traffic through the proxy, so
		// the old name is classified first: alias, then closest builtin, then fallback.
		if (aliases[target]) return pick(aliases[target]);
		if (/拦截|广告|block|reject|advert/i.test(target)) return pick('REJECT');
		if (/直连|direct|国内|local|私有|局域网|private|china|\bcn\b/i.test(target)) return pick('DIRECT');
		return fallback;
	};

	const lifted = liftFinal(spec);
	if (lifted) ir.final = lifted;

	ir.rules = applyRuleOps(ir.rules, {
		rewrite: spec.rewrite,
		drop: spec.drop,
		prepend: stripFinal(spec.prepend),
		append: stripFinal(spec.append),
		dedupe: spec.dedupe
	}, { warnings: warnings, remap: remap });

	if (spec.ensureMatch) {
		const target = typeof spec.ensureMatch === 'string' ? spec.ensureMatch : spec.ensureMatch.target;
		ir.final = valid.has(target) ? target : remap(target);
	}
	if (ir.final) {
		const mapped = remap(ir.final);
		if (mapped !== ir.final) warnings.push('final target remapped: ' + ir.final + ' -> ' + mapped);
		ir.final = mapped;
	}

	// Rules pointing at a rule-set provider that does not exist would be dead
	// weight on every request; drop them with a warning instead of emitting them.
	if (ir.ruleSetNames) {
		const before = ir.rules.length;
		ir.rules = ir.rules.filter(function (rule) {
			const missing = (rule.terms || []).some(function (term) {
				return term.type === 'RULE-SET' && !ir.ruleSetNames.has(term.value);
			});
			if (missing) warnings.push('rule dropped, unknown rule-set: ' + (rule.terms[0] || {}).value);
			return !missing;
		});
		if (before !== ir.rules.length) warnings.push('rules dropped for missing rule-set: ' + (before - ir.rules.length));
	}
}

function liftFinal(spec) {
	const candidates = [].concat(spec.prepend || [], spec.append || []);
	for (const line of candidates) {
		const match = String(line).match(/^\s*(?:MATCH|FINAL)\s*,\s*(.+)$/i);
		if (match) return match[1].trim();
	}
	return '';
}

function stripFinal(list) {
	return (Array.isArray(list) ? list : []).filter(function (line) {
		return !/^\s*(?:MATCH|FINAL)\s*,/i.test(String(line));
	});
}

function applyProviderStage(ir, spec, target, warnings) {
	if (!spec || typeof spec !== 'object') return;
	if (target !== 'clash') {
		warnings.push('rule-providers section is Clash-only, ignored for ' + target);
		return;
	}
	const providers = ir.meta['rule-providers'] || {};
	ir.meta['rule-providers'] = Object.assign({}, providers, spec);
	// A spec may reference the rule-sets it declares, so the names join the
	// known set before the rule stage prunes unknown references.
	if (!(ir.ruleSetNames instanceof Set)) ir.ruleSetNames = new Set();
	for (const name of Object.keys(spec)) ir.ruleSetNames.add(name);
	if (Object.keys(spec).length) warnings.push('rule-providers merged: ' + Object.keys(spec).length);
}

function collectTargets(ir) {
	const names = new Set(BUILTIN_TARGETS);
	for (const proxy of ir.proxies || []) if (proxy.name) names.add(proxy.name);
	for (const group of ir.groups || []) if (group.name) names.add(group.name);
	for (const special of ir.specials || []) if (special.tag) names.add(special.tag);
	return names;
}

function resolveFallback(ir, spec, warnings) {
	if (spec.fallback) return spec.fallback;
	const group = (ir.groups || []).find(function (entry) { return entry.type === 'select'; });
	if (group) return group.name;
	if ((ir.groups || []).length) return ir.groups[0].name;
	warnings.push('no proxy group available for fallback; falling back to DIRECT');
	return 'DIRECT';
}

function validateReferences(ir, warnings) {
	const valid = collectTargets(ir);
	for (const group of ir.groups || []) {
		const before = group.members.length;
		group.members = group.members.filter(function (member) {
			if (!member) return false;
			if (valid.has(member)) return true;
			warnings.push('dangling group member dropped: ' + group.name + ' -> ' + member);
			return false;
		});
		if (before !== group.members.length && group.members.length === 0) {
			warnings.push('group left empty: ' + group.name);
		}
	}

	const dangling = [];
	ir.rules = (ir.rules || []).filter(function (rule) {
		if (!rule.target || valid.has(rule.target) || (rule.terms || []).length === 0) return true;
		dangling.push(rule.target);
		return false;
	});
	if (dangling.length) warnings.push('rules with unknown target dropped: ' + dangling.length);
}
