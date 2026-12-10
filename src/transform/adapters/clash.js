/**
 * Clash / mihomo adapter.
 *
 * Rules are strings; groups live in proxy-groups; MATCH is a rule so it is
 * lifted into ir.final and put back last on the way out.
 */

import { emptyIR, clone } from '../ir.js';
import { parseRule } from '../rule.js';

export function toIR(config) {
	const ir = emptyIR('clash');
	const source = config || {};
	const meta = clone(source);
	delete meta.proxies;
	delete meta['proxy-groups'];
	delete meta.rules;
	ir.meta = meta;

	ir.proxies = (source.proxies || []).map(function (proxy) {
		return { name: proxy.name, type: String(proxy.type || '').toLowerCase(), raw: proxy };
	});

	ir.groups = (source['proxy-groups'] || []).map(function (group) {
		return { name: group.name, type: group.type || 'select', members: (group.proxies || []).slice(), options: group };
	});

	for (const line of source.rules || []) {
		const rule = parseRule(line);
		if (rule.type === 'MATCH' || rule.type === 'FINAL') { ir.final = rule.target; continue; }
		if (rule.type === 'RAW') { ir.rules.push({ terms: [], target: rule.target || '', params: [], raw: rule.raw }); continue; }
		ir.rules.push({
			terms: [{ type: rule.type, value: rule.payload }],
			target: rule.target,
			params: rule.params || [],
			raw: line
		});
	}

	ir.ruleSetNames = new Set(Object.keys(source['rule-providers'] || {}));
	return ir;
}

export function fromIR(ir) {
	const config = clone(ir.meta);
	config.proxies = (ir.proxies || []).map(function (proxy) {
		return Object.assign({}, proxy.raw, { name: proxy.name });
	});
	config['proxy-groups'] = (ir.groups || []).map(function (group) {
		const base = Object.assign({}, group.options);
		base.name = group.name;
		base.type = group.type || 'select';
		base.proxies = group.members.slice();
		return base;
	});
	const rules = (ir.rules || []).map(function (rule) {
		if (rule.raw && (!rule.terms || rule.terms.length === 0)) return rule.raw;
		return ruleToClash(rule);
	}).filter(Boolean);
	if (ir.final) rules.push('MATCH,' + ir.final);
	config.rules = rules;
	return config;
}

export function ruleToClash(rule) {
	const term = (rule.terms || [])[0];
	if (!term) return rule.raw || '';
	const tail = (rule.params || []).filter(Boolean);
	return [term.type, term.value, rule.target].concat(tail).filter(function (part) { return part !== ''; }).join(',');
}

export const target = 'clash';
