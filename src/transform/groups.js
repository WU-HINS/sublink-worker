/**
 * Multi-dimensional regrouping, target-agnostic.
 *
 * A dimension is a function from proxy to label (region / protocol / tier).
 * Leaf groups are the product of the configured dimensions; parent groups are
 * authored templates whose members reference those leaves.
 *
 * Output groups carry { name, type, members, options } so an adapter can
 * serialize them without knowing which client produced them.
 */

import { classify } from './proxies.js';

const BUILTIN_TARGETS = new Set(['DIRECT', 'REJECT', 'REJECT-DROP', 'PASS', 'COMPATIBLE']);
const AXIS_INDEX = { region: 0, protocol: 1, tier: 2 };

export function buildGroups(proxies, spec, existing) {
	const options = spec || {};
	const dimensions = normalizeDimensions(options.dimensions);
	const leaves = dimensions.length ? buildLeaves(proxies, dimensions, options) : [];
	const leafNames = leaves.map(function (leaf) { return leaf.name; });
	const publicLeaves = leaves.map(function (leaf) {
		return { name: leaf.name, type: leaf.type, members: leaf.members.slice(), options: {} };
	});
	const allNames = (proxies || []).map(function (proxy) { return proxy.name; });

	const templateGroups = (options.templates || []).map(function (template) {
		const members = resolveMembers(template.members, {
			all: allNames,
			leaves: leafNames,
			byAxis: {
				region: namesByAxis(leaves, 'region'),
				protocol: namesByAxis(leaves, 'protocol'),
				tier: namesByAxis(leaves, 'tier')
			},
			existing: (existing || []).map(function (group) { return group.name; })
		});
		const type = template.type || 'select';
		const groupOptions = {};
		if (type === 'url-test' || type === 'fallback' || type === 'load-balance') {
			groupOptions.url = template.url || 'http://www.gstatic.com/generate_204';
			groupOptions.interval = Number.isFinite(template.interval) ? template.interval : 300;
			if (Number.isFinite(template.tolerance)) groupOptions.tolerance = template.tolerance;
		}
		if (Array.isArray(template.use) && template.use.length) groupOptions.use = template.use;
		return { name: template.name, type: type, members: members, options: groupOptions };
	});

	return uniquifyGroups(templateGroups.concat(publicLeaves));
}

function normalizeDimensions(dimensions) {
	if (!Array.isArray(dimensions)) return [];
	const allowed = new Set(['region', 'protocol', 'tier']);
	const out = [];
	for (const dimension of dimensions) {
		const key = String(dimension || '').toLowerCase();
		if (allowed.has(key) && out.indexOf(key) === -1) out.push(key);
	}
	return out;
}

function buildLeaves(proxies, dimensions, options) {
	const leafSpec = options.leaf || {};
	const fallbackTemplate = dimensions.map(function (dimension) { return '{' + dimension + '}'; }).join(leafSpec.separator || ' · ');
	const template = leafSpec.name || fallbackTemplate;
	const type = leafSpec.type || 'select';
	const buckets = new Map();

	for (const proxy of proxies || []) {
		const meta = classify(proxy);
		const values = dimensions.map(function (dimension) {
			if (dimension === 'region') return meta.region.label;
			if (dimension === 'protocol') return meta.protocol;
			return meta.tier || '无倍率';
		});
		const name = template.replace(/\{(region|protocol|tier)\}/g, function (_, key) {
			if (key === 'region') return meta.region.label;
			if (key === 'protocol') return meta.protocol;
			return meta.tier || '无倍率';
		});
		const key = values.join('|') + '::' + name;
		if (!buckets.has(key)) buckets.set(key, { name: name, type: type, members: [], order: values });
		buckets.get(key).members.push(proxy.name);
	}

	return [...buckets.values()]
		.filter(function (bucket) { return bucket.members.length > 0; })
		.sort(function (left, right) {
			const byOrder = String(left.order[0]).localeCompare(String(right.order[0]), 'zh-Hans-CN');
			return byOrder !== 0 ? byOrder : left.name.localeCompare(right.name);
		});
}

function resolveMembers(members, context) {
	if (!Array.isArray(members)) return [];
	const out = [];
	for (const member of members) {
		const text = String(member === undefined || member === null ? '' : member);
		if (text === '<all>') { out.push.apply(out, context.all); continue; }
		if (text === '<leaf>' || text === '<leaves>') { out.push.apply(out, context.leaves); continue; }
		if (text === '<existing>') { out.push.apply(out, context.existing); continue; }
		const leaf = text.match(/^<(region|protocol|tier):(.+)>$/);
		if (leaf) {
			const bucket = context.byAxis[leaf[1]];
			const needle = leaf[2].trim();
			for (const entry of bucket.entries()) {
				if (String(entry[0]).indexOf(needle) !== -1) out.push.apply(out, entry[1]);
			}
			continue;
		}
		out.push(text);
	}
	return [...new Set(out)];
}

function namesByAxis(leaves, axis) {
	const map = new Map();
	const index = AXIS_INDEX[axis];
	for (const leaf of leaves) {
		const label = leaf.order[index] || '';
		if (!map.has(label)) map.set(label, []);
		map.get(label).push(leaf.name);
	}
	return map;
}

function uniquifyGroups(groups) {
	const seen = new Set(BUILTIN_TARGETS);
	const out = [];
	for (const group of groups) {
		if (!group || !group.name) continue;
		let name = String(group.name);
		if (seen.has(name)) {
			let suffix = 2;
			while (seen.has(name + ' ' + suffix)) suffix += 1;
			name = name + ' ' + suffix;
		}
		seen.add(name);
		const members = group.members.filter(function (member) { return member && member !== name; });
		out.push({ name: name, type: group.type, members: [...new Set(members)], options: group.options || {} });
	}
	return out;
}

export { BUILTIN_TARGETS };
