/**
 * Proxy classification and selection.
 *
 * Region/protocol/tier are derived from the node itself rather than from a
 * table of one provider's naming habits, so regrouped subscriptions keep
 * working when that provider renames its nodes.
 */

const REGION_LABELS = {
	HK: '香港', TW: '台湾', MO: '澳门', JP: '日本', KR: '韩国', SG: '新加坡', MY: '马来西亚',
	TH: '泰国', VN: '越南', PH: '菲律宾', ID: '印尼', IN: '印度', AE: '阿联酋', TR: '土耳其',
	US: '美国', CA: '加拿大', MX: '墨西哥', BR: '巴西', AR: '阿根廷', GB: '英国', DE: '德国',
	FR: '法国', NL: '荷兰', SE: '瑞典', NO: '挪威', FI: '芬兰', DK: '丹麦', PL: '波兰',
	RU: '俄罗斯', UA: '乌克兰', IT: '意大利', ES: '西班牙', CH: '瑞士', AT: '奥地利',
	IE: '爱尔兰', BE: '比利时', CZ: '捷克', HU: '匈牙利', RO: '罗马尼亚', PT: '葡萄牙',
	AU: '澳大利亚', NZ: '新西兰', ZA: '南非', IL: '以色列', SA: '沙特', EG: '埃及',
	CL: '智利', CO: '哥伦比亚', PE: '秘鲁', LT: '立陶宛', LV: '拉脱维亚', EE: '爱沙尼亚'
};

const RI_A = 0x1f1e6;

function isRegionalIndicator(code) {
	return code >= RI_A && code <= RI_A + 25;
}

function flagCode(text) {
	const chars = Array.from(String(text));
	for (let i = 0; i < chars.length - 1; i += 1) {
		const first = chars[i].codePointAt(0);
		const second = chars[i + 1].codePointAt(0);
		if (isRegionalIndicator(first) && isRegionalIndicator(second)) {
			return String.fromCharCode(65 + first - RI_A) + String.fromCharCode(65 + second - RI_A);
		}
	}
	return '';
}

function labelled(code) {
	return REGION_LABELS[code] ? code + ' ' + REGION_LABELS[code] : code;
}

export function regionOf(proxy) {
	const name = String((proxy && proxy.name) || '');
	const fromFlag = flagCode(name);
	if (fromFlag) return { code: fromFlag, label: labelled(fromFlag) };
	// Fall back to an explicit 'HK-01' / 'US 01' style prefix.
	const match = name.match(/^\s*\[?([A-Z]{2})\]?[\s_-]/);
	if (match) return { code: match[1], label: labelled(match[1]) };
	return { code: 'ZZ', label: '其他' };
}

export function protocolOf(proxy) {
	return String((proxy && proxy.type) || 'unknown').toLowerCase();
}

export function tierOf(proxy) {
	const match = String((proxy && proxy.name) || '').match(/(\d+(?:\.\d+)?)\s*[xX]/);
	return match ? match[1] + 'X' : '';
}

export function classify(proxy) {
	return { region: regionOf(proxy), protocol: protocolOf(proxy), tier: tierOf(proxy) };
}

export function filterProxies(proxies, spec) {
	const options = spec || {};
	const include = options.include ? toRegExp(options.include) : null;
	const exclude = options.exclude ? toRegExp(options.exclude) : null;
	const kept = [];
	const removed = [];
	for (const proxy of proxies || []) {
		const name = String((proxy && proxy.name) || '');
		if (include && !include.test(name)) { removed.push(name); continue; }
		if (exclude && exclude.test(name)) { removed.push(name); continue; }
		kept.push(proxy);
	}
	return { kept: kept, removed: removed };
}

export function renameProxies(proxies, rules) {
	if (!Array.isArray(rules) || rules.length === 0 || !Array.isArray(proxies)) return proxies;
	return proxies.map(function (proxy) {
		let name = String((proxy && proxy.name) || '');
		for (const rule of rules) {
			if (!rule || !rule.match) continue;
			name = name.replace(toRegExp(rule.match, 'g'), rule.replace || '');
		}
		return name === (proxy && proxy.name) ? proxy : Object.assign({}, proxy, { name: name });
	});
}

// Structural dedupe: nodes that differ only by label are the same endpoint.
export function dedupeProxies(proxies) {
	const seen = new Set();
	const kept = [];
	for (const proxy of proxies || []) {
		const rest = Object.assign({}, proxy);
		delete rest.name;
		const key = JSON.stringify(rest);
		if (seen.has(key)) continue;
		seen.add(key);
		kept.push(proxy);
	}
	return kept;
}

export function toRegExp(source, flags) {
	if (source instanceof RegExp) return source;
	try {
		return new RegExp(String(source), flags || '');
	} catch (error) {
		return new RegExp(String(source).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), flags || '');
	}
}
