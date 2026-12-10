/**
 * Rule operations on the neutral model.
 *
 * A rule is { terms: [{type, value}], target, params }. MATCH is not a rule;
 * the pipeline carries it as ir.final so each adapter can place it correctly
 * (Clash: last rule, sing-box: route.final).
 */

export function applyRuleOps(rules, spec, context) {
	const ops = spec || {};
	const ctx = context || {};
	const warnings = ctx.warnings || [];
	let list = (rules || []).map(copyRule);

	for (const entry of ops.rewrite || []) {
		const matcher = entry.match || entry;
		const set = entry.set || {};
		const target = entry.target !== undefined ? entry.target : set.target;
		const params = entry.params !== undefined ? entry.params : set.params;
		list = list.map(function (rule) {
			if (!matchRule(rule, matcher)) return rule;
			return Object.assign({}, rule, {
				target: target === undefined ? rule.target : target,
				params: params === undefined ? rule.params : params
			});
		});
	}

	for (const matcher of ops.drop || []) {
		list = list.filter(function (rule) { return !matchRule(rule, matcher); });
	}

	if (typeof ctx.remap === 'function') {
		list = list.map(function (rule) {
			if (!rule.target) return rule;
			const mapped = ctx.remap(rule.target);
			if (mapped === rule.target) return rule;
			warnings.push('rule target remapped: ' + rule.target + ' -> ' + mapped + ' (' + summarize(rule) + ')');
			return Object.assign({}, rule, { target: mapped });
		});
	}

	let merged = list.concat(parseSpecRules(ops.append || []));
	merged = parseSpecRules(ops.prepend || []).concat(merged);

	// Off by default: this engine edits someone else's rule list, and removing
	// lines that were not asked about is exactly the surprise we want to avoid.
	if (ops.dedupe === true) merged = dedupe(merged);
	return merged;
}

// Spec rules are authored in the Clash dialect and converted by the adapter,
// so one transform spec works for every target.
export function parseSpecRules(list) {
	return (Array.isArray(list) ? list : []).map(function (line) {
		const fields = String(line).split(',').map(function (part) { return part.trim(); }).filter(Boolean);
		if (fields.length < 2) return null;
		const type = fields[0].toUpperCase();
		if (type === 'MATCH' || type === 'FINAL') return { terms: [], target: fields[1], params: [], raw: String(line) };
		const params = type.indexOf('IP-CIDR') === 0 || type === 'GEOIP' ? fields.slice(3) : [];
		return {
			terms: [{ type: type, value: fields[1] }],
			target: fields[2] || '',
			params: params,
			raw: String(line)
		};
	}).filter(Boolean);
}

export function matchRule(rule, matcher) {
	if (!matcher) return false;
	const terms = rule.terms || [];
	const typeHit = matcher.type === undefined || terms.some(function (term) { return pattern(matcher.type, term.type); });
	if (!typeHit) return false;
	const valueHit = matcher.value === undefined || terms.some(function (term) { return pattern(matcher.value, term.value); });
	if (!valueHit) return false;
	if (matcher.target !== undefined && !pattern(matcher.target, rule.target)) return false;
	if (matcher.raw !== undefined && !pattern(matcher.raw, rule.raw || summarize(rule))) return false;
	return true;
}

function pattern(expected, actual) {
	if (expected === undefined || expected === null) return true;
	const text = String(actual === undefined || actual === null ? '' : actual);
	if (expected instanceof RegExp) return expected.test(text);
	try {
		return new RegExp('^(?:' + String(expected) + ')$', 'i').test(text);
	} catch (error) {
		return String(expected).toLowerCase() === text.toLowerCase();
	}
}

function copyRule(rule) {
	return {
		terms: (rule.terms || []).map(function (term) { return { type: term.type, value: term.value }; }),
		target: rule.target,
		params: (rule.params || []).slice(),
		raw: rule.raw,
		and: rule.and
	};
}

function dedupe(rules) {
	const seen = new Set();
	const out = [];
	for (const rule of rules) {
		const key = JSON.stringify([rule.terms, rule.target, rule.params]);
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(rule);
	}
	return out;
}

function summarize(rule) {
	return (rule.terms || []).map(function (term) { return term.type + ':' + term.value; }).join(' & ') || rule.raw || '';
}
