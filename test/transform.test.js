import { describe, it, expect } from 'vitest';
import { applyTransform, parseRule, formatRule, matchRule, applyRuleOps } from '../src/transform/index.js';

const fixture = () => ({
	'port': 7890,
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
		expect(formatRule(parsed)).toBe('MATCH,🐟 漏网之鱼');
	});

	it('keeps ip rules with options', () => {
		const parsed = parseRule('IP-CIDR,10.0.0.0/8,DIRECT,no-resolve');
		expect(parsed.params).toEqual(['no-resolve']);
		expect(formatRule(parsed)).toBe('IP-CIDR,10.0.0.0/8,DIRECT,no-resolve');
	});

	it('matches on type and value', () => {
		const rule = parseRule('DOMAIN-SUFFIX,a.example,DIRECT');
		expect(matchRule(rule, { type: 'DOMAIN-SUFFIX', value: 'a\\.example' })).toBe(true);
		expect(matchRule(rule, { type: 'GEOIP' })).toBe(false);
	});
});

describe('rule operations', () => {
	it('applies rewrite, drop, prepend and MATCH pinning in order', () => {
		const rules = applyRuleOps(fixture().rules, {
			rewrite: [{ match: { type: 'GEOIP' }, target: 'DIRECT' }],
			drop: [{ type: 'DOMAIN-SUFFIX', value: 'keep\\.example' }],
			prepend: ['DOMAIN-SUFFIX,corp.example,DIRECT'],
			append: ['IP-CIDR,10.0.0.0/8,DIRECT,no-resolve'],
			ensureMatch: '🐟 漏网之鱼'
		}, { warnings: [] });

		expect(rules[0]).toBe('DOMAIN-SUFFIX,corp.example,DIRECT');
		expect(rules).toContain('GEOIP,CN,DIRECT');
		expect(rules.filter((line) => line === 'GEOIP,CN,DIRECT')).toHaveLength(1);
		expect(rules.some((line) => line.includes('keep.example'))).toBe(false);
		expect(rules[rules.length - 1]).toBe('MATCH,🐟 漏网之鱼');
	});
});

describe('transform pipeline', () => {
	it('filters, regroups and remaps targets without dangling references', () => {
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
		const { config, warnings } = applyTransform(fixture(), spec);

		expect(config.proxies).toHaveLength(3);
		expect(config['proxy-groups'].some((group) => group.name === '🔒 国内服务')).toBe(false);
		expect(config.rules).toContain('DOMAIN-SUFFIX,old.example,DIRECT');
		expect(config.rules[config.rules.length - 1]).toBe('MATCH,🐟 漏网之鱼');
		expect(warnings.length).toBeGreaterThan(0);

		const names = new Set([
			...config.proxies.map((proxy) => proxy.name),
			...config['proxy-groups'].map((group) => group.name),
			'DIRECT', 'REJECT'
		]);
		for (const group of config['proxy-groups']) {
			for (const member of group.proxies) expect(names.has(member)).toBe(true);
		}
	});

	it('honours an explicit alias map over the heuristic', () => {
		const spec = {
			groups: { replace: true, dimensions: [], templates: [{ name: '🚀 节点选择', type: 'select', members: ['<all>'] }], fallback: '🚀 节点选择', remap: { '🔒 国内服务': 'REJECT' } },
			rules: { ensureMatch: '🚀 节点选择' }
		};
		const { config } = applyTransform(fixture(), spec);
		expect(config.rules).toContain('DOMAIN-SUFFIX,old.example,REJECT');
	});
});
