/**
 * Surge adapter.
 *
 * Surge configs are INI text, not objects, so the adapter keeps the original
 * line structure and only replaces the three managed sections. Everything the
 * engine does not understand is preserved verbatim — a Surge config carries
 * hand-written settings that must survive a round-trip.
 */

import { emptyIR } from '../ir.js';

const MANAGED = new Set(['Proxy', 'Proxy Group', 'Rule']);
const GROUP_TYPES = new Set(['select', 'url-test', 'fallback', 'load-balance', 'smart']);

export function toIR(text) {
	const ir = emptyIR('surge');
	const lines = String(text || '').split('\n');
	const segments = [];
	let current = { kind: 'preamble', lines: [] };

	for (const line of lines) {
		const header = line.match(/^\s*\[([^\]]+)\]\s*$/);
		if (header) {
			segments.push(current);
			const name = header[1];
			current = { kind: MANAGED.has(name) ? name.toLowerCase().replace(' ', '-') : 'raw', name: name, lines: [] };
			continue;
		}
		current.lines.push(line);
	}
	segments.push(current);

	ir.meta.segments = segments;

	for (const segment of segments) {
		if (segment.kind === 'proxy') parseProxyLines(segment.lines, ir);
		if (segment.kind === 'proxy-group') parseGroupLines(segment.lines, ir);
		if (segment.kind === 'rule') parseRuleLines(segment.lines, ir);
	}

	// Surge rule sets are URLs, so there is no provider registry to validate
	// against; null tells the pipeline to skip the pruning step.
	ir.ruleSetNames = null;
	return ir;
}

function parseProxyLines(lines, ir) {
	for (const line of lines) {
		const parsed = splitAssignment(line);
		if (!parsed) continue;
		const { name, value } = parsed;
		if (name.toUpperCase() === 'DIRECT') continue;
		ir.proxies.push({ name: name, type: String(value.split(',')[0] || '').trim().toLowerCase(), raw: line });
	}
}

function parseGroupLines(lines, ir) {
	for (const line of lines) {
		const parsed = splitAssignment(line);
		if (!parsed) continue;
		const parts = parsed.value.split(',').map(function (part) { return part.trim(); }).filter(Boolean);
		const type = (parts.shift() || 'select').toLowerCase();
		const members = [];
		const options = {};
		for (const part of parts) {
			const eq = part.indexOf('=');
			if (eq > 0) {
				options[part.slice(0, eq).trim()] = part.slice(eq + 1).trim();
				continue;
			}
			members.push(part);
		}
		ir.groups.push({ name: parsed.name, type: GROUP_TYPES.has(type) ? type : 'select', members: members, options: options, raw: line });
	}
}

function parseRuleLines(lines, ir) {
	for (const line of lines) {
		const text = line.trim();
		if (!text || text.startsWith('#') || text.startsWith('//')) continue;
		const fields = text.split(',').map(function (part) { return part.trim(); });
		if (fields.length < 2) continue;
		const type = fields[0].toUpperCase();
		if (type === 'FINAL' || type === 'MATCH') { ir.final = fields[1]; continue; }
		ir.rules.push({
			terms: [{ type: type, value: fields[1] }],
			target: fields[2] || '',
			params: fields.slice(3),
			raw: text
		});
	}
}

function splitAssignment(line) {
	const text = String(line || '').trim();
	if (!text || text.startsWith('#') || text.startsWith('//')) return null;
	const match = text.match(/^(.+?)\s*=\s*(.+)$/);
	if (!match) return null;
	return { name: match[1].trim(), value: match[2].trim() };
}

export function fromIR(ir) {
	const segments = (ir.meta.segments || []).map(function (segment) {
		// Section headers are rebuilt from the stored name, so it must survive here.
		if (segment.kind === 'proxy') return { kind: segment.kind, name: segment.name, lines: emitProxies(ir.proxies) };
		if (segment.kind === 'proxy-group') return { kind: segment.kind, name: segment.name, lines: emitGroups(ir.groups) };
		if (segment.kind === 'rule') return { kind: segment.kind, name: segment.name, lines: emitRules(ir.rules, ir.final) };
		return segment;
	});

	const out = [];
	for (const segment of segments) {
		if (segment.kind === 'preamble') { out.push.apply(out, segment.lines); continue; }
		out.push('[' + segment.name + ']');
		out.push.apply(out, segment.lines);
	}
	return out.join('\n');
}

function emitProxies(proxies) {
	const lines = ['DIRECT = direct'];
	for (const proxy of proxies || []) {
		if (!proxy.raw) continue;
		// Rebuild the line rather than splicing at '=': a rename would otherwise
		// eat the separating space and produce 'NAME= value'.
		const equals = proxy.raw.indexOf('=');
		const tail = equals >= 0 ? proxy.raw.slice(equals + 1).trim() : proxy.type;
		lines.push(proxy.name + ' = ' + tail);
	}
	return lines;
}

function emitGroups(groups) {
	const lines = [];
	for (const group of groups || []) {
		const parts = [group.type || 'select'].concat(group.members || []);
		const options = group.options || {};
		if (options.url) parts.push('url=' + options.url);
		if (options.interval !== undefined) parts.push('interval=' + options.interval);
		lines.push(group.name + ' = ' + parts.join(', '));
	}
	return lines;
}

function emitRules(rules, final) {
	const lines = [];
	for (const rule of rules || []) {
		const term = (rule.terms || [])[0];
		if (!term) continue;
		lines.push([term.type, term.value, rule.target].concat(rule.params || []).filter(Boolean).join(','));
	}
	if (final) lines.push('FINAL,' + final);
	return lines;
}

export const target = 'surge';
