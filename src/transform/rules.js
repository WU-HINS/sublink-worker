/**
 * Rule operations: rewrite, drop, prepend, append, dedupe, remap, MATCH pinning.
 *
 * Order matters and is fixed on purpose:
 *   rewrite -> drop -> remap -> prepend/append -> dedupe -> pin MATCH
 * Remapping happens before the user's own rules are added so an appended rule
 * may legally point at a group that only exists after regrouping.
 */

import { parseRules, formatRules, matchRule } from './rule.js';

export function applyRuleOps(existing, spec, context) {
	const ops = spec || {};
	const ctx = context || {};
	const warnings = ctx.warnings || [];
	let rules = parseRules(existing || []);

	for (const entry of ops.rewrite || []) {
		const matcher = entry.match || entry;
		const set = entry.set || {};
		const target = entry.target !== undefined ? entry.target : set.target;
		const params = entry.params !== undefined ? entry.params : set.params;
		rules = rules.map(function (rule) {
			if (!matchRule(rule, matcher)) return rule;
			return Object.assign({}, rule, {
				target: target === undefined ? rule.target : target,
				params: params === undefined ? rule.params : params
			});
		});
	}

	for (const matcher of ops.drop || []) {
		rules = rules.filter(function (rule) { return !matchRule(rule, matcher); });
	}

	if (typeof ctx.remap === 'function') {
		rules = rules.map(function (rule) {
			if (!rule.target) return rule;
			const mapped = ctx.remap(rule.target);
			if (mapped === rule.target) return rule;
			warnings.push('rule target remapped: ' + rule.target + ' -> ' + mapped + ' (' + rule.type + ',' + rule.payload + ')');
			return Object.assign({}, rule, { target: mapped });
		});
	}

	let merged = rules.concat(parseRules(ops.append || []));
	merged = parseRules(ops.prepend || []).concat(merged);

	let formatted = formatRules(merged);
	if (ops.dedupe !== false) formatted = dedupe(formatted);

	if (ops.ensureMatch) {
		const target = typeof ops.ensureMatch === 'string' ? ops.ensureMatch : ops.ensureMatch.target;
		formatted = formatted.filter(function (line) { return !/^(MATCH|FINAL)\b/i.test(String(line)); });
		formatted.push('MATCH,' + target);
	}

	return formatted;
}

function dedupe(lines) {
	const seen = new Set();
	const out = [];
	for (const line of lines) {
		const key = String(line).trim().toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(line);
	}
	return out;
}
