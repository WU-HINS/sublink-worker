/**
 * Intermediate representation shared by every target.
 *
 * The point of an IR is that rule surgery is written once: a rule is a list of
 * typed terms plus a target, and each adapter owns the dialect (Clash strings,
 * sing-box objects). MATCH is not a rule here; it is `final`, because sing-box
 * models it as route.final rather than as a rule object.
 */

export const CLASH_TO_NEUTRAL = {
	DOMAIN: 'DOMAIN',
	'DOMAIN-SUFFIX': 'DOMAIN-SUFFIX',
	'DOMAIN-KEYWORD': 'DOMAIN-KEYWORD',
	'DOMAIN-REGEX': 'DOMAIN-REGEX',
	GEOSITE: 'GEOSITE',
	GEOIP: 'GEOIP',
	'IP-CIDR': 'IP-CIDR',
	'IP-CIDR6': 'IP-CIDR',
	'SRC-IP-CIDR': 'SRC-IP-CIDR',
	RULE_SET: 'RULE-SET',
	'RULE-SET': 'RULE-SET',
	'PROCESS-NAME': 'PROCESS-NAME',
	'DST-PORT': 'DST-PORT',
	PROTOCOL: 'PROTOCOL',
	NETWORK: 'NETWORK'
};

// sing-box field name <-> neutral term type.
export const SINGBOX_FIELDS = {
	domain: 'DOMAIN',
	domain_suffix: 'DOMAIN-SUFFIX',
	domain_keyword: 'DOMAIN-KEYWORD',
	domain_regex: 'DOMAIN-REGEX',
	geosite: 'GEOSITE',
	geoip: 'GEOIP',
	ip_cidr: 'IP-CIDR',
	source_ip_cidr: 'SRC-IP-CIDR',
	rule_set: 'RULE-SET',
	process_name: 'PROCESS-NAME',
	port: 'DST-PORT',
	protocol: 'PROTOCOL',
	network: 'NETWORK'
};

export const NEUTRAL_TO_SINGBOX = invert(SINGBOX_FIELDS);

function invert(map) {
	const out = {};
	for (const key of Object.keys(map)) out[map[key]] = key;
	return out;
}

export function emptyIR(target) {
	return {
		target: target,
		meta: {},
		proxies: [],
		groups: [],
		rules: [],
		final: '',
		ruleSetNames: new Set()
	};
}

export function termsOf(list) {
	return (Array.isArray(list) ? list : []).map(function (term) {
		return { type: term.type, value: String(term.value === undefined || term.value === null ? '' : term.value) };
	});
}

export function describeRule(rule) {
	const head = (rule.terms || []).map(function (term) { return term.type + ':' + term.value; }).join(' & ');
	return head + ' -> ' + rule.target;
}

export function clone(value) {
	return JSON.parse(JSON.stringify(value === undefined ? null : value));
}
