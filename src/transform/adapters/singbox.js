/**
 * sing-box adapter.
 *
 * Outbounds carry proxies and groups in one array, rules are objects with AND
 * semantics, and the catch-all is route.final. Clash's DIRECT / REJECT are
 * mapped onto the config's own direct / block outbound tags, because sing-box
 * has no reserved names.
 */

import { emptyIR, clone, SINGBOX_FIELDS, NEUTRAL_TO_SINGBOX } from '../ir.js';

const GROUP_TYPES = { selector: 'select', urltest: 'url-test', fallback: 'fallback' };
const GROUP_EMIT = { select: 'selector', 'url-test': 'urltest', fallback: 'urltest' };
const SPECIAL_TYPES = new Set(['selector', 'urltest', 'direct', 'block', 'dns']);

export function toIR(config) {
	const ir = emptyIR('singbox');
	const source = clone(config || {});
	const outbounds = source.outbounds || [];
	const route = source.route || {};

	const meta = clone(source);
	delete meta.outbounds;
	meta.route = clone(route);
	delete meta.route.rules;
	delete meta.route.final;
	ir.meta = meta;

	ir.proxies = outbounds
		.filter(function (outbound) { return outbound && outbound.server !== undefined; })
		.map(function (outbound) { return { name: outbound.tag, type: String(outbound.type || '').toLowerCase(), raw: outbound }; });

	ir.groups = outbounds
		.filter(function (outbound) { return outbound && GROUP_TYPES[outbound.type]; })
		.map(function (outbound) {
			return {
				name: outbound.tag,
				type: GROUP_TYPES[outbound.type],
				members: (outbound.outbounds || []).slice(),
				options: outbound
			};
		});

	for (const rule of route.rules || []) {
		ir.rules.push(fromSingboxRule(rule));
	}

	// Groups live in ir.groups; only non-group specials (direct/block/dns) are
	// kept aside, otherwise a replaced group set would be re-appended verbatim
	// and every tag would appear twice.
	ir.specials = outbounds.filter(function (outbound) {
		return outbound && SPECIAL_TYPES.has(outbound.type) && !GROUP_TYPES[outbound.type];
	});

	ir.final = route.final || '';
	ir.ruleSetNames = new Set((route.rule_set || []).map(function (set) { return set.tag; }));
	return ir;
}

export function fromIR(ir) {
	const config = clone(ir.meta);
	config.route = config.route || {};
	const outbounds = [];

	for (const proxy of ir.proxies || []) {
		outbounds.push(Object.assign({}, proxy.raw, { tag: proxy.name }));
	}
	for (const group of ir.groups || []) {
		const base = Object.assign({}, group.options);
		base.tag = group.name;
		base.type = GROUP_EMIT[group.type] || 'selector';
		base.outbounds = group.members.slice();
		if (base.type === 'selector' && base.interval !== undefined) delete base.interval;
		// Clash wants seconds as a number, sing-box wants a duration string;
		// handing sing-box a number makes it refuse to start.
		if (base.interval !== undefined) base.interval = toDuration(base.interval);
		outbounds.push(base);
	}
	// Special outbounds (direct/block/dns) must survive: rules may still target them.
	for (const outbound of ir.specials || []) {
		outbounds.push(Object.assign({}, outbound));
	}
	// A duplicate tag makes sing-box refuse to start, so the last writer wins
	// and the collision is reported instead of being emitted.
	const seen = new Set();
	config.outbounds = outbounds.filter(function (outbound) {
		if (!outbound || !outbound.tag) return false;
		if (seen.has(outbound.tag)) return false;
		seen.add(outbound.tag);
		return true;
	});

	config.route.rules = (ir.rules || []).map(toSingboxRule).filter(Boolean);
	if (ir.final) config.route.final = ir.final;
	return config;
}

export function fromSingboxRule(rule) {
	const terms = [];
	let keys = 0;
	for (const key of Object.keys(rule || {})) {
		const neutral = SINGBOX_FIELDS[key];
		if (!neutral) continue;
		keys += 1;
		const value = rule[key];
		const list = Array.isArray(value) ? value : [value];
		for (const item of list) terms.push({ type: neutral, value: String(item) });
	}
	return {
		terms: terms,
		target: rule.outbound || '',
		params: [],
		and: keys > 1,
		raw: JSON.stringify(rule)
	};
}

export function toSingboxRule(rule) {
	if (!rule.terms || rule.terms.length === 0) return null;
	const entry = {};
	for (const term of rule.terms) {
		const field = NEUTRAL_TO_SINGBOX[term.type];
		if (!field) continue;
		if (!entry[field]) entry[field] = [];
		entry[field].push(term.value);
	}
	if (Object.keys(entry).length === 0) return null;
	if (rule.target) entry.outbound = rule.target;
	return entry;
}

export function resolveBuiltinTag(config, wanted) {
	const key = String(wanted || '').toUpperCase();
	const outbounds = (config && config.outbounds) || [];
	const wantedType = key === 'DIRECT' ? 'direct' : key === 'REJECT' ? 'block' : null;
	if (!wantedType) return wanted;
	const hit = outbounds.find(function (outbound) { return outbound && outbound.type === wantedType; });
	return hit ? hit.tag : wanted;
}

function toDuration(value) {
	if (typeof value === 'string') return value;
	if (!Number.isFinite(value)) return undefined;
	return value + 's';
}

export const target = 'singbox';
