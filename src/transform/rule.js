/**
 * Rule model: Clash rule strings <-> structured objects.
 *
 * Rewriting rules requires parsing them first; string surgery cannot tell a
 * target from an argument. The parser is lossless: anything it cannot classify
 * is kept verbatim as { type: 'RAW' } so a transform never silently drops a
 * rule the user still needs.
 */

// These rule types carry no payload: the second field is already the target.
const PAYLOADLESS = new Set(['MATCH', 'FINAL']);

export function parseRule(raw) {
	const text = typeof raw === 'string' ? raw.trim() : '';
	if (!text) return { type: 'RAW', raw: text };
	const fields = splitTopLevel(text);
	if (fields.length === 0) return { type: 'RAW', raw: text };

	const type = fields[0].toUpperCase();
	if (!/^[A-Z0-9-]+$/.test(type)) return { type: 'RAW', raw: text };

	if (PAYLOADLESS.has(type)) {
		return { type, payload: '', target: fields[1] || '', params: fields.slice(2), raw: text };
	}
	// Short rules (a bare 'DOMAIN,x') are legal in some clients but carry no
	// target; keep them so they still participate in ordering and dedupe.
	if (fields.length < 3) {
		return { type, payload: fields[1] || '', target: '', params: fields.slice(2), raw: text };
	}
	return {
		type,
		payload: fields[1] || '',
		target: fields[2] || '',
		params: fields.slice(3),
		raw: text
	};
}

export function formatRule(rule) {
	if (!rule) return '';
	if (rule.type === 'RAW') return rule.raw;
	const parts = rule.target
		? [rule.type, rule.payload, rule.target].concat(rule.params || [])
		: [rule.type, rule.payload];
	return parts.filter(function (part) { return part !== ''; }).join(',');
}

export function parseRules(list) {
	return (Array.isArray(list) ? list : []).map(parseRule);
}

export function formatRules(rules) {
	return (Array.isArray(rules) ? rules : []).map(formatRule).filter(Boolean);
}

/**
 * A matcher is { type?, value?, target?, raw? }. Every field except type is a
 * regular expression; type accepts one value or an array of values.
 */
export function matchRule(rule, matcher) {
	if (!matcher) return false;
	if (matcher.type !== undefined && matcher.type !== null) {
		const wanted = Array.isArray(matcher.type) ? matcher.type : [matcher.type];
		const hit = wanted.some(function (candidate) { return testPattern(candidate, rule.type); });
		if (!hit) return false;
	}
	if (matcher.value !== undefined && !testPattern(matcher.value, rule.payload)) return false;
	if (matcher.target !== undefined && !testPattern(matcher.target, rule.target)) return false;
	if (matcher.raw !== undefined && !testPattern(matcher.raw, rule.raw || formatRule(rule))) return false;
	return true;
}

function testPattern(pattern, subject) {
	if (pattern === undefined || pattern === null) return true;
	const text = String(subject === undefined || subject === null ? '' : subject);
	if (pattern instanceof RegExp) return pattern.test(text);
	const source = String(pattern);
	try {
		return new RegExp('^(?:' + source + ')$', 'i').test(text);
	} catch (error) {
		return source.toLowerCase() === text.toLowerCase();
	}
}

// Commas inside parentheses must not split a field; rule arguments and
// provider names are allowed to contain them.
function splitTopLevel(text) {
	const out = [];
	let depth = 0;
	let current = '';
	let quote = '';
	for (const ch of text) {
		if (quote) {
			if (ch === quote) quote = '';
			current += ch;
			continue;
		}
		if (ch === '"' || ch === "'") { quote = ch; current += ch; continue; }
		if (ch === '(') depth += 1;
		if (ch === ')') depth = Math.max(0, depth - 1);
		if (ch === ',' && depth === 0) { out.push(unquote(current.trim())); current = ''; continue; }
		current += ch;
	}
	if (current.trim() !== '') out.push(unquote(current.trim()));
	return out.filter(function (part) { return part !== ''; });
}

function unquote(value) {
	if (value.length < 2) return value;
	const first = value[0];
	const last = value[value.length - 1];
	if ((first === "'" && last === "'") || (first === '"' && last === '"')) return value.slice(1, -1);
	return value;
}
