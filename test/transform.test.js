import { describe, it, expect } from 'vitest';
import { applyTransform, parseRule, formatRule, clashToIR, clashFromIR, singboxToIR, singboxFromIR, surgeToIR, surgeFromIR } from '../src/transform/index.js';

const clashFixture = () => ({
	port: 7890,
	proxies: [
		{ name: '🇭🇰 香港 01', type: 'vless', server: 'a.example', port: 443 },
		{ name: '🇭🇰 香港 02', type: 'vless', server: 'b.example', port: 443 },
		{ name: '🇺🇸 美国 01', type: 'hysteria2', server: 'c.example', port: 443 },
		{ name: '剩余流量：99 GB', type: 'hysteria2', server: 'junk.example', port: 443 }
	],
	'proxy-groups': [
		{ name: '🚀 节点选择', type: 'select', proxies: ['🇭🇰 香港 01', '🇺🇸 美国 01'] },
		{ name: '🔒 国内服务', type: 'select', proxies: ['DIRECT'] },
		{ name: '🐟 漏网之鱼', type: 'select', proxies: ['🚀 节点选择'] }
	],
	rules: [
		'DOMAIN-SUFFIX,keep.example,🚀 节点选择',
		'DOMAIN-SUFFIX,old.example,🔒 国内服务',
		'GEOIP,CN,🔒 国内服务',
		'GEOIP,CN,🔒 国内服务',
		'MATCH,🐟 漏网之鱼'
	]
});

const singboxFixture = () => ({
	log: { level: 'info' },
	outbounds: [
		{ type: 'vless', tag: '🇭🇰 香港 01', server: 'a.example', server_port: 443 },
		{ type: 'hysteria2', tag: '🇺🇸 美国 01', server: 'c.example', server_port: 443 },
		{ type: 'selector', tag: '🚀 节点选择', outbounds: ['🇭🇰 香港 01', '🇺🇸 美国 01'] },
		{ type: 'urltest', tag: '⚡ 自动选择', outbounds: ['🇭🇰 香港 01'], interval: '5m' },
		{ type: 'direct', tag: 'DIRECT' },
		{ type: 'block', tag: 'REJECT' }
	],
	route: {
		final: '🚀 节点选择',
		rule_set: [{ tag: 'cn', type: 'remote', format: 'binary', url: 'https://example/rules/cn.srs' }],
		rules: [
			{ rule_set: ['cn'], outbound: '🚀 节点选择' },
			{ protocol: 'dns' }
		]
	}
});

describe('rule model', () => {
	it('round-trips a plain rule', () => {
		const parsed = parseRule('DOMAIN-SUFFIX,a.example,GROUP');
		expect(parsed.type).toBe('DOMAIN-SUFFIX');
		expect(parsed.payload).toBe('a.example');
		expect(parsed.target).toBe('GROUP');
		expect(formatRule(parsed)).toBe('DOMAIN-SUFFIX,a.example,GROUP');
	});

	it('treats MATCH as payload-less', () => {
		const parsed = parseRule('MATCH,🐟 漏网之鱼');
		expect(parsed.payload).toBe('');
		expect(parsed.target).toBe('🐟 漏网之鱼');
	});

	it('keeps ip rule options', () => {
		const parsed = parseRule('IP-CIDR,10.0.0.0/8,DIRECT,no-resolve');
		expect(parsed.params).toEqual(['no-resolve']);
		expect(formatRule(parsed)).toBe('IP-CIDR,10.0.0.0/8,DIRECT,no-resolve');
	});
});

describe('clash adapter', () => {
	it('lifts MATCH into final and restores it last', () => {
		const ir = clashToIR(clashFixture());
		expect(ir.final).toBe('🐟 漏网之鱼');
		expect(ir.rules.some((rule) => rule.target === '🐟 漏网之鱼')).toBe(false);
		const config = clashFromIR(ir);
		expect(config.rules[config.rules.length - 1]).toBe('MATCH,🐟 漏网之鱼');
	});
});

describe('sing-box adapter', () => {
	it('maps groups and keeps special outbounds exactly once', () => {
		const ir = singboxToIR(singboxFixture());
		expect(ir.groups.map((group) => group.type)).toEqual(['select', 'url-test']);
		const config = singboxFromIR(ir);
		const tags = config.outbounds.map((outbound) => outbound.tag);
		expect(new Set(tags).size).toBe(tags.length);
		expect(tags).toContain('DIRECT');
		expect(tags).toContain('REJECT');
	});

	it('emits urltest interval as a duration string', () => {
		const ir = singboxToIR(singboxFixture());
		ir.groups.push({ name: '⚡ 新自动', type: 'url-test', members: ['🇭🇰 香港 01'], options: { interval: 300, url: 'http://x' } });
		const config = singboxFromIR(ir);
		const group = config.outbounds.find((outbound) => outbound.tag === '⚡ 新自动');
		expect(group.interval).toBe('300s');
	});

	it('drops rules that reference a missing rule-set', () => {
		const { config, warnings } = applyTransform(singboxFixture(), { rules: { prepend: ['RULE-SET,missing,🚀 节点选择'] } }, 'singbox');
		expect(config.route.rules.some((rule) => JSON.stringify(rule).includes('missing'))).toBe(false);
		expect(warnings.some((warning) => warning.includes('unknown rule-set'))).toBe(true);
	});
});

describe('transform pipeline (clash)', () => {
	it('filters, regroups and remaps without dangling references', () => {
		const spec = {
			proxies: { exclude: '剩余流量', dedupe: true },
			groups: {
				replace: true,
				dimensions: ['region', 'protocol'],
				leaf: { name: '{region} · {protocol}' },
				templates: [
					{ name: '🚀 节点选择', type: 'select', members: ['<leaf>'] },
					{ name: '🐟 漏网之鱼', type: 'select', members: ['🚀 节点选择'] }
				],
				fallback: '🚀 节点选择'
			},
			rules: { ensureMatch: '🐟 漏网之鱼' }
		};
		const { config, warnings } = applyTransform(clashFixture(), spec, 'clash');

		expect(config.proxies).toHaveLength(3);
		expect(config['proxy-groups'].some((group) => group.name === '🔒 国内服务')).toBe(false);
		expect(config.rules).toContain('DOMAIN-SUFFIX,old.example,DIRECT');
		expect(config.rules[config.rules.length - 1]).toBe('MATCH,🐟 漏网之鱼');
		expect(warnings.length).toBeGreaterThan(0);
	});

	it('honours an explicit alias over the heuristic', () => {
		const spec = {
			groups: { replace: true, dimensions: [], templates: [{ name: '🚀 节点选择', type: 'select', members: ['<all>'] }], fallback: '🚀 节点选择', remap: { '🔒 国内服务': 'REJECT' } },
			rules: { ensureMatch: '🚀 节点选择' }
		};
		const { config } = applyTransform(clashFixture(), spec, 'clash');
		expect(config.rules).toContain('DOMAIN-SUFFIX,old.example,REJECT');
	});
});

describe('transform pipeline (sing-box)', () => {
	it('rewrites outbound tags and moves MATCH into route.final', () => {
		const spec = {
			groups: { replace: true, dimensions: ['region'], leaf: { name: '{region}' }, templates: [{ name: 'PROXY', type: 'select', members: ['<leaf>'] }], fallback: 'PROXY' },
			rules: { rewrite: [{ match: { type: 'RULE-SET', value: '^cn$' }, target: 'DIRECT' }], ensureMatch: 'PROXY' }
		};
		const { config } = applyTransform(singboxFixture(), spec, 'singbox');
		expect(config.route.final).toBe('PROXY');
		expect(config.route.rules.some((rule) => rule.rule_set && rule.outbound === 'DIRECT')).toBe(true);
		expect(config.outbounds.some((outbound) => outbound.tag === 'PROXY')).toBe(true);
	});
});

const surgeFixture = () => [
	'#!MANAGED-CONFIG https://example/sub interval=43200',
	'',
	'[General]',
	'loglevel = notify',
	'',
	'[Proxy]',
	'DIRECT = direct',
	'🇭🇰 HK1 = hysteria2, 1.2.3.4, 443, password=p, sni=www.bing.com',
	'🇺🇸 US1 = hysteria2, 5.6.7.8, 443, password=p, sni=www.bing.com',
	'',
	'[Proxy Group]',
	'🚀 节点选择 = select, 🇭🇰 HK1, 🇺🇸 US1',
	'🔒 国内服务 = select, DIRECT',
	'🐟 漏网之鱼 = select, 🚀 节点选择',
	'',
	'[Rule]',
	'DOMAIN-SUFFIX,old.example,🔒 国内服务',
	'GEOIP,CN,🔒 国内服务',
	'FINAL,🐟 漏网之鱼'
	].join('\n');

describe('surge adapter', () => {
	it('round-trips sections and keeps FINAL last', () => {
		const ir = surgeToIR(surgeFixture());
		expect(ir.proxies).toHaveLength(2);
		expect(ir.final).toBe('🐟 漏网之鱼');
		const text = surgeFromIR(ir);
		expect(text).toContain('[General]');
		expect(text).toContain('loglevel = notify');
		expect(text.trim().endsWith('FINAL,🐟 漏网之鱼')).toBe(true);
		expect(text).toContain('🇭🇰 HK1 = hysteria2, 1.2.3.4, 443');
	});

	it('regroups and remaps inside the same spec', () => {
		const spec = {
			proxies: { dedupe: true },
			groups: { replace: true, dimensions: ['region'], leaf: { name: '{region}' }, templates: [{ name: 'PROXY', type: 'select', members: ['<leaf>'] }], fallback: 'PROXY' },
			rules: { prepend: ['DOMAIN-SUFFIX,corp.example,DIRECT'], ensureMatch: 'PROXY' }
		};
		const { config, warnings } = applyTransform(surgeFixture(), spec, 'surge');
		expect(config).toContain('PROXY = select');
		expect(config).toContain('DOMAIN-SUFFIX,corp.example,DIRECT');
		expect(config).toContain('GEOIP,CN,DIRECT');
		expect(config.trim().endsWith('FINAL,PROXY')).toBe(true);
		expect(warnings.length).toBeGreaterThan(0);
	});
});

describe('rule providers', () => {
	it('keeps rules that reference a rule-set declared in the same spec', () => {
		const { config } = applyTransform(clashFixture(), {
			'rule-providers': { corp: { type: 'http', behavior: 'domain', format: 'yaml', url: 'https://example/ruleset/corp.yaml', path: './rules/corp.yaml', interval: 86400 } },
			rules: { prepend: ['RULE-SET,corp,DIRECT'] }
		}, 'clash');
		expect(config.rules[0]).toBe('RULE-SET,corp,DIRECT');
		expect(config['rule-providers'].corp.url).toBe('https://example/ruleset/corp.yaml');
	});
});

describe('append-only semantics', () => {
	it('keeps duplicated rules and unrelated targets when nothing asks otherwise', () => {
		const rules = [
			'GEOIP,CN,🔒 国内服务',
			'GEOIP,CN,🔒 国内服务',
			'MATCH,🐟 漏网之鱼'
		];
		const { config } = applyTransform({ ...clashFixture(), rules }, { rules: { prepend: ['DOMAIN-SUFFIX,hinswu.top,DIRECT'] } }, 'clash');
		expect(config.rules[0]).toBe('DOMAIN-SUFFIX,hinswu.top,DIRECT');
		expect(config.rules.filter((line) => line === 'GEOIP,CN,🔒 国内服务')).toHaveLength(2);
		expect(config.rules.slice(1)).toEqual(rules);
	});
});
