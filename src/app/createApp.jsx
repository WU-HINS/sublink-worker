/** @jsxRuntime automatic */
/** @jsxImportSource hono/jsx */
import { Hono } from 'hono';
import { Layout } from '../components/Layout.jsx';
import { Navbar } from '../components/Navbar.jsx';
import { Form } from '../components/Form.jsx';
import { Footer } from '../components/Footer.jsx';
import { UpdateChecker } from '../components/UpdateChecker.jsx';
import { SingboxConfigBuilder } from '../builders/SingboxConfigBuilder.js';
import { ClashConfigBuilder } from '../builders/ClashConfigBuilder.js';
import { SurgeConfigBuilder } from '../builders/SurgeConfigBuilder.js';
import { createTranslator, resolveLanguage } from '../i18n/index.js';
import yaml from 'js-yaml';
import { encodeBase64, tryDecodeSubscriptionLines } from '../utils.js';
import { applyTransform } from '../transform/index.js';
import { fetchSubscriptionWithFormat } from '../parsers/subscription/httpSubscriptionFetcher.js';
import { APP_NAME, APP_SUBTITLE } from '../constants.js';
import { ShortLinkService } from '../services/shortLinkService.js';
import { ConfigStorageService } from '../services/configStorageService.js';
import { ServiceError, MissingDependencyError, InvalidPayloadError } from '../services/errors.js';
import { normalizeRuntime } from '../runtime/runtimeConfig.js';
import { PREDEFINED_RULE_SETS, SING_BOX_CONFIG, SING_BOX_CONFIG_V1_11, generateSubconverterConfig } from '../config/index.js';

const DEFAULT_USER_AGENT = 'curl/7.74.0';

export function createApp(bindings = {}) {
    const runtime = normalizeRuntime(bindings);
    const services = {
        shortLinks: runtime.kv ? new ShortLinkService(runtime.kv, { shortLinkTtlSeconds: runtime.config.shortLinkTtlSeconds }) : null,
        configStorage: runtime.kv ? new ConfigStorageService(runtime.kv, { configTtlSeconds: runtime.config.configTtlSeconds }) : null
    };

    const app = new Hono();

    app.use('*', async (c, next) => {
        const acceptLanguage = getRequestHeader(c.req, 'Accept-Language');
        const lang = c.req.query('lang') || acceptLanguage?.split(',')[0] || 'zh-CN';
        c.set('lang', lang);
        c.set('t', createTranslator(lang));
        await next();
    });

    app.get('/', (c) => {
        const t = c.get('t');
        const lang = resolveLanguage(c.get('lang'));
        const subtitle = APP_SUBTITLE[lang] || APP_SUBTITLE['zh-CN'];

        return c.html(
            <Layout title={t('pageTitle')} description={t('pageDescription')} keywords={t('pageKeywords')}>
                <div class="flex flex-col min-h-screen">
                    <Navbar />
                    <main class="flex-1">
                        <div class="container mx-auto px-4 py-8 pt-24">
                            <div class="max-w-4xl mx-auto">
                                <div class="text-center mb-12 pt-8">
                                    <h1 class="text-4xl md:text-5xl font-bold text-gray-900 dark:text-white mb-4 tracking-tight">
                                        {APP_NAME}
                                    </h1>
                                    <p class="text-lg text-gray-600 dark:text-gray-400 max-w-2xl mx-auto">
                                        {subtitle}
                                    </p>
                                </div>
                                <Form t={t} lang={lang} />
                            </div>
                        </div>
                    </main>
                    <Footer />
                    <UpdateChecker />
                </div>
            </Layout>
        );
    });

    app.get('/singbox', async (c) => {
        try {
            const config = c.req.query('config');
            if (!config) {
                return c.text('Missing config parameter', 400);
            }

            const selectedRules = parseSelectedRules(c.req.query('selectedRules'));
            const customRules = parseJsonArray(c.req.query('customRules'));
            const ua = c.req.query('ua') || getRequestHeader(c.req, 'User-Agent') || DEFAULT_USER_AGENT;
            const groupByCountry = parseBooleanFlag(c.req.query('group_by_country'));
            const includeAutoSelect = c.req.query('include_auto_select') !== 'false';
            const enableClashUI = parseBooleanFlag(c.req.query('enable_clash_ui'));
            const externalController = c.req.query('external_controller');
            const externalUiDownloadUrl = c.req.query('external_ui_download_url');
            const configId = c.req.query('configId');
            const lang = c.get('lang');

            const transformSpec = await resolveTransformSpec(c, services);
            const requestedSingboxVersion = c.req.query('singbox_version') || c.req.query('sb_version') || c.req.query('sb_ver');
            const requestUserAgent = getRequestHeader(c.req, 'User-Agent');
            const singboxConfigVersion = resolveSingboxConfigVersion(requestedSingboxVersion, requestUserAgent);

            let baseConfig = singboxConfigVersion === '1.11' ? SING_BOX_CONFIG_V1_11 : SING_BOX_CONFIG;
            if (configId?.startsWith('singbox_')) {
                const storage = requireConfigStorage(services.configStorage);
                const storedConfig = await storage.getConfigById(configId);
                if (storedConfig) {
                    baseConfig = storedConfig;
                }
            }

            const builder = new SingboxConfigBuilder(
                config,
                selectedRules,
                customRules,
                baseConfig,
                lang,
                ua,
                groupByCountry,
                enableClashUI,
                externalController,
                externalUiDownloadUrl,
                singboxConfigVersion,
                includeAutoSelect
            );
            builder.transformSpec = transformSpec;
            await builder.build();
            const userinfo = builder.getSubscriptionUserinfo();
            if (userinfo) {
                c.header('subscription-userinfo', userinfo);
            }
            if (builder.transformWarnings && builder.transformWarnings.length) {
                c.header('x-transform-warnings', String(builder.transformWarnings.length));
            }
            return c.json(builder.config);
        } catch (error) {
            return handleError(c, error, runtime.logger);
        }
    });

    app.get('/clash', async (c) => {
        try {
            const config = c.req.query('config');
            if (!config) {
                return c.text('Missing config parameter', 400);
            }

            const selectedRules = parseSelectedRules(c.req.query('selectedRules'));
            const customRules = parseJsonArray(c.req.query('customRules'));
            const ua = c.req.query('ua') || getRequestHeader(c.req, 'User-Agent') || DEFAULT_USER_AGENT;
            const groupByCountry = parseBooleanFlag(c.req.query('group_by_country'));
            const includeAutoSelect = c.req.query('include_auto_select') !== 'false';
            const enableClashUI = parseBooleanFlag(c.req.query('enable_clash_ui'));
            const externalController = c.req.query('external_controller');
            const externalUiDownloadUrl = c.req.query('external_ui_download_url');
            const configId = c.req.query('configId');
            const lang = c.get('lang');

            let baseConfig;
            if (configId?.startsWith('clash_')) {
                const storage = requireConfigStorage(services.configStorage);
                baseConfig = await storage.getConfigById(configId);
            }

            // Raw mode keeps the upstream config exactly as the provider ships
            // it - its own groups and its own rule list - and runs the transform
            // on top. Rebuilding from nodes is a different product: it drops the
            // provider's own routing rules and returns a generated rule set.
            if (parseBooleanFlag(c.req.query('raw'))) {
                // Resolved here rather than reusing the later const: the raw branch
                // returns before that declaration would be initialised.
                return renderRawClash(c, config, await resolveTransformSpec(c, services));
            }

            const builder = new ClashConfigBuilder(
                config,
                selectedRules,
                customRules,
                baseConfig,
                lang,
                ua,
                groupByCountry,
                enableClashUI,
                externalController,
                externalUiDownloadUrl,
                includeAutoSelect
            );
            const transformSpec = await resolveTransformSpec(c, services);
            builder.transformSpec = transformSpec;
            await builder.build();
            const userinfo = builder.getSubscriptionUserinfo();
            const headers = { 'Content-Type': 'text/yaml; charset=utf-8' };
            if (userinfo) {
                headers['subscription-userinfo'] = userinfo;
            }
            if (builder.transformWarnings && builder.transformWarnings.length) {
                headers['x-transform-warnings'] = String(builder.transformWarnings.length);
            }
            const rendered = builder.formatConfig();
            // Preview returns the shape of the result instead of the result: the
            // editor needs counts, not a 20 KB config it would have to re-parse.
            if (parseBooleanFlag(c.req.query('preview'))) {
                const built = builder.config || {};
                return c.json({
                    proxies: (built.proxies || []).length,
                    groups: (built['proxy-groups'] || []).length,
                    rules: (built.rules || []).length,
                    warnings: builder.transformWarnings || []
                });
            }
            return c.text(rendered, 200, headers);
        } catch (error) {
            return handleError(c, error, runtime.logger);
        }
    });

    app.get('/surge', async (c) => {
        try {
            const config = c.req.query('config');
            if (!config) {
                return c.text('Missing config parameter', 400);
            }


            const selectedRules = parseSelectedRules(c.req.query('selectedRules'));
            const customRules = parseJsonArray(c.req.query('customRules'));
            const ua = c.req.query('ua') || getRequestHeader(c.req, 'User-Agent') || DEFAULT_USER_AGENT;
            const groupByCountry = parseBooleanFlag(c.req.query('group_by_country'));
            const includeAutoSelect = c.req.query('include_auto_select') !== 'false';
            const configId = c.req.query('configId');
            const lang = c.get('lang');

            let baseConfig;
            if (configId?.startsWith('surge_')) {
                const storage = requireConfigStorage(services.configStorage);
                baseConfig = await storage.getConfigById(configId);
            }

            const transformSpec = await resolveTransformSpec(c, services);
            const builder = new SurgeConfigBuilder(
                config,
                selectedRules,
                customRules,
                baseConfig,
                lang,
                ua,
                groupByCountry,
                includeAutoSelect
            );
            builder.transformSpec = transformSpec;
            builder.setSubscriptionUrl(c.req.url);
            await builder.build();

            const userinfo = builder.getSubscriptionUserinfo();
            if (userinfo) {
                c.header('subscription-userinfo', userinfo);
            }
            const rendered = builder.formatConfig();
            if (builder.transformWarnings && builder.transformWarnings.length) {
                c.header('x-transform-warnings', String(builder.transformWarnings.length));
            }
            return c.text(rendered);
        } catch (error) {
            return handleError(c, error, runtime.logger);
        }
    });

    app.get('/subconverter', (c) => {
        try {
            const rawSelectedRules = c.req.query('selectedRules');
            let selectedRules;

            if (!rawSelectedRules) {
                selectedRules = PREDEFINED_RULE_SETS.balanced;
            } else if (PREDEFINED_RULE_SETS[rawSelectedRules]) {
                selectedRules = PREDEFINED_RULE_SETS[rawSelectedRules];
            } else {
                try {
                    const parsed = JSON.parse(rawSelectedRules);
                    if (Array.isArray(parsed)) {
                        selectedRules = parsed;
                    } else {
                        return c.text('Invalid selectedRules: must be a preset name (minimal, balanced, comprehensive) or a JSON array', 400);
                    }
                } catch {
                    return c.text(`Invalid selectedRules: "${rawSelectedRules}" is not a valid preset name or JSON array. Valid presets: minimal, balanced, comprehensive`, 400);
                }
            }

            const includeAutoSelect = c.req.query('include_auto_select') !== 'false';
            const groupByCountry = parseBooleanFlag(c.req.query('group_by_country'));
            const customRules = parseJsonArray(c.req.query('customRules'));
            const lang = c.get('lang');

            const config = generateSubconverterConfig({
                selectedRules,
                customRules,
                lang,
                includeAutoSelect,
                groupByCountry
            });

            return c.text(config, 200, {
                'Content-Type': 'text/plain; charset=utf-8'
            });
        } catch (error) {
            return handleError(c, error, runtime.logger);
        }
    });

    app.get('/xray', async (c) => {
        const inputString = c.req.query('config');
        if (!inputString) {
            return c.text('Missing config parameter', 400);
        }
        // /xray returns a share-link list, not a config with rules or groups,
        // so there is nothing for the transform engine to rewrite. Reject both
        // spellings: silently ignoring transformId would look like success.
        if (c.req.query('transform') || c.req.query('transformId')) {
            return c.text('transform is not applicable to target=xray (share-link list, no rule/group model)', 400);
        }

        const proxylist = inputString.split('\n');
        const finalProxyList = [];
        let subscriptionUserinfo;
        const userAgent = c.req.query('ua') || getRequestHeader(c.req, 'User-Agent') || DEFAULT_USER_AGENT;
        const headers = { 'User-Agent': userAgent };

        for (const proxy of proxylist) {
            const trimmedProxy = proxy.trim();
            if (!trimmedProxy) continue;

            if (trimmedProxy.startsWith('http://') || trimmedProxy.startsWith('https://')) {
                try {
                    const response = await fetch(trimmedProxy, { method: 'GET', headers });
                    const fetchedUserinfo = response.headers.get('subscription-userinfo');
                    if (fetchedUserinfo && subscriptionUserinfo === undefined) {
                        subscriptionUserinfo = fetchedUserinfo;
                    }
                    const text = await response.text();
                    let processed = tryDecodeSubscriptionLines(text, { decodeUriComponent: true });
                    if (!Array.isArray(processed)) processed = [processed];
                    finalProxyList.push(...processed.filter(item => typeof item === 'string' && item.trim() !== ''));
                } catch (e) {
                    runtime.logger.warn('Failed to fetch the proxy', e);
                }
            } else {
                let processed = tryDecodeSubscriptionLines(trimmedProxy);
                if (!Array.isArray(processed)) processed = [processed];
                finalProxyList.push(...processed.filter(item => typeof item === 'string' && item.trim() !== ''));
            }
        }

        const finalString = finalProxyList.join('\n');
        if (!finalString) {
            return c.text('Missing config parameter', 400);
        }

        const responseHeaders = {};
        if (subscriptionUserinfo) {
            responseHeaders['subscription-userinfo'] = subscriptionUserinfo;
        }

        return c.text(encodeBase64(finalString), 200, responseHeaders);
    });

    // POST keeps long subscription URLs out of the request line, which
    // Cloudflare rejects with 414 past its URI limit; GET stays for API callers.
    const shortenHandler = (readParams) => async (c) => {
        try {
            const { url, shortCode } = await readParams(c);
            if (!url) {
                return c.text('Missing URL parameter', 400);
            }
            let parsedUrl;
            try {
                parsedUrl = new URL(url);
            } catch {
                return c.text('Invalid URL parameter', 400);
            }
            // Subscription links only differ by query string, so storing that alone
            // keeps the code short and lets the redirect keep the caller's origin.
            // Anything else is a real URL and has to be stored whole, otherwise
            // /c/<code> would resolve to a path that never existed.
            const isSubscriptionEndpoint = /^\/(clash|singbox|surge|xray)$/.test(parsedUrl.pathname);
            const payload = isSubscriptionEndpoint ? parsedUrl.search : parsedUrl.href;

            const shortLinks = requireShortLinkService(services.shortLinks);
            const code = await shortLinks.createShortLink(payload, shortCode);
            return c.text(code);
        } catch (error) {
            return handleError(c, error, runtime.logger);
        }
    };

    app.get('/shorten-v2', shortenHandler(async (c) => ({ url: c.req.query('url'), shortCode: c.req.query('shortCode') })));
    app.post('/shorten-v2', shortenHandler(async (c) => (await c.req.json().catch(() => null)) ?? {}));

    const redirectHandler = (prefix) => async (c) => {
        try {
            const code = c.req.param('code');
            const shortLinks = requireShortLinkService(services.shortLinks);
            const originalParam = await shortLinks.resolveShortCode(code);
            if (!originalParam) return c.text('Short URL not found', 404);

            const url = new URL(c.req.url);
            const target = /^https?:\/\//i.test(originalParam)
                ? originalParam
                : `${url.origin}/${prefix}${originalParam}`;
            return c.redirect(target);
        } catch (error) {
            return handleError(c, error, runtime.logger);
        }
    };

    app.get('/s/:code', redirectHandler('surge'));
    app.get('/b/:code', redirectHandler('singbox'));
    app.get('/c/:code', redirectHandler('clash'));
    app.get('/x/:code', redirectHandler('xray'));

    app.post('/config', async (c) => {
        try {
            const { type, content } = await c.req.json();
            const storage = requireConfigStorage(services.configStorage);
            const configId = await storage.saveConfig(type, content);
            return c.text(configId);
        } catch (error) {
            if (error instanceof SyntaxError) {
                return c.text(`Invalid format: ${error.message}`, 400);
            }
            return handleError(c, error, runtime.logger);
        }
    });

    // Hosts a rule set so a generated config can point rule-providers at this
    // instance instead of relying on a third-party CDN.
    app.post('/ruleset', async (c) => {
        try {
            const body = await c.req.json().catch(() => null);
            const payload = Array.isArray(body) ? body : body && body.payload;
            if (!Array.isArray(payload) || payload.length === 0) {
                return c.json({ error: 'payload must be a non-empty array of domain or CIDR strings' }, 400);
            }
            const behavior = body && body.behavior === 'ipcidr' ? 'ipcidr' : 'domain';
            const storage = requireConfigStorage(services.configStorage);
            const rulesetId = await storage.saveConfig('ruleset', {
                behavior: behavior,
                name: (body && body.name) || '',
                payload: payload.map(function (item) { return String(item).trim(); }).filter(Boolean)
            });
            return c.json({
                rulesetId: rulesetId,
                url: '/ruleset/' + rulesetId,
                urls: {
                    mihomo: '/ruleset/' + rulesetId + '.yaml',
                    surge: '/ruleset/' + rulesetId + '.conf',
                    xray: '/ruleset/' + rulesetId + '.json',
                    plain: '/ruleset/' + rulesetId + '.txt'
                },
                provider: {
                    type: 'http',
                    behavior: behavior,
                    format: 'yaml',
                    url: '/ruleset/' + rulesetId + '.yaml',
                    path: './rules/' + rulesetId + '.yaml',
                    interval: 86400
                }
            }, 201);
        } catch (error) {
            return handleError(c, error, runtime.logger);
        }
    });

    // One stored payload, four renderings: mihomo wants YAML, Surge wants rule
    // lines without a policy, Xray wants its own domain/ip arrays, and plain
    // text is handy for anything else.
    app.get('/ruleset/:id', async (c) => {
        try {
            const raw = c.req.param('id');
            const dot = raw.lastIndexOf('.');
            const ext = dot > 0 ? raw.slice(dot + 1).toLowerCase() : 'yaml';
            const id = dot > 0 ? raw.slice(0, dot) : raw;
            if (!RULESET_ID_RE.test(id)) return c.text('not found', 404);
            if (!RULESET_FORMATS[ext]) return c.text('unsupported format: ' + ext + ' (yaml, conf, json, txt)', 400);
            const storage = requireConfigStorage(services.configStorage);
            const stored = await storage.getConfigById(id);
            if (!stored || !Array.isArray(stored.payload)) return c.text('not found', 404);
            const rendered = RULESET_FORMATS[ext](stored);
            return c.text(rendered.body, 200, { 'Content-Type': rendered.type });
        } catch (error) {
            return handleError(c, error, runtime.logger);
        }
    });

    // Stores a transform spec and hands back an id, so clients never have to put
    // a long JSON blob in the subscription URL.
    app.post('/transform', async (c) => {
        try {
            const body = await c.req.json().catch(() => null);
            const spec = body && typeof body === 'object' && body.spec !== undefined ? body.spec : body;
            if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
                return c.json({ error: 'body must be a transform spec object' }, 400);
            }
            const serialized = JSON.stringify(spec);
            if (serialized.length > TRANSFORM_SPEC_LIMIT) {
                return c.json({ error: `spec larger than ${TRANSFORM_SPEC_LIMIT} bytes` }, 413);
            }
            const storage = requireConfigStorage(services.configStorage);
            const transformId = await storage.saveConfig('transform', spec);
            return c.json({ transformId, hint: 'append &transformId=' + transformId + ' to /clash, /singbox or /surge' }, 201);
        } catch (error) {
            return handleError(c, error, runtime.logger);
        }
    });

    app.get('/resolve', async (c) => {
        try {
            const shortUrl = c.req.query('url');
            const t = c.get('t');
            if (!shortUrl) return c.text(t('missingUrl'), 400);

            let urlObj;
            try {
                urlObj = new URL(shortUrl);
            } catch {
                return c.text(t('invalidShortUrl'), 400);
            }
            const pathParts = urlObj.pathname.split('/');
            if (pathParts.length < 3) return c.text(t('invalidShortUrl'), 400);

            const prefix = pathParts[1];
            const shortCode = pathParts[2];
            if (!['b', 'c', 'x', 's'].includes(prefix)) return c.text(t('invalidShortUrl'), 400);

            const shortLinks = requireShortLinkService(services.shortLinks);
            const originalParam = await shortLinks.resolveShortCode(shortCode);
            if (!originalParam) return c.text(t('shortUrlNotFound'), 404);

            const mapping = { b: 'singbox', c: 'clash', x: 'xray', s: 'surge' };
            const originalUrl = `${urlObj.origin}/${mapping[prefix]}${originalParam}`;
            return c.json({ originalUrl });
        } catch (error) {
            return handleError(c, error, runtime.logger);
        }
    });

    app.get('/favicon.ico', async (c) => {
        if (!runtime.assetFetcher) {
            return c.notFound();
        }
        try {
            return await runtime.assetFetcher(c.req.raw);
        } catch (error) {
            runtime.logger.warn('Asset fetch failed', error);
            return c.notFound();
        }
    });

    return app;
}

export function parseSelectedRules(raw) {
    if (!raw) return [];

    // 首先检查是否是预设名称 (minimal, balanced, comprehensive)
    // 这确保向后兼容主分支的 API 行为
    if (typeof raw === 'string' && PREDEFINED_RULE_SETS[raw]) {
        return PREDEFINED_RULE_SETS[raw];
    }

    // 尝试解析为 JSON 数组
    try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        // 解析失败，回退到 minimal 预设
        console.warn(`Failed to parse selectedRules: ${raw}, falling back to minimal`);
        return PREDEFINED_RULE_SETS.minimal;
    }
}

function parseJsonArray(raw) {
    if (!raw) return [];
    try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

// Only ids minted by POST /transform may be read: getConfigById would otherwise
// let any caller pull another user's stored base config by guessing a key.
const TRANSFORM_ID_RE = /^transform_[A-Za-z0-9]{6,16}$/;
const RULESET_ID_RE = /^ruleset_[A-Za-z0-9]{6,16}$/;

// mihomo's payload entries may carry an explicit suffix marker; Surge spells
// it as a rule keyword instead, so the marker has to be stripped either way.
function bareValue(value) {
    return String(value).replace(/^\+\./, '').replace(/^\./, '').trim();
}

const RULESET_FORMATS = {
    yaml: (stored) => ({
        type: 'text/yaml; charset=utf-8',
        body: ['payload:'].concat(stored.payload.map(function (item) {
            return '  - ' + JSON.stringify(String(item));
        })).join('\n') + '\n'
    }),
    conf: (stored) => ({
        type: 'text/plain; charset=utf-8',
        body: stored.payload.map(function (item) {
            if (stored.behavior === 'ipcidr') return 'IP-CIDR,' + bareValue(item) + ',no-resolve';
            return 'DOMAIN-SUFFIX,' + bareValue(item);
        }).join('\n') + '\n'
    }),
    json: (stored) => ({
        type: 'application/json; charset=utf-8',
        body: JSON.stringify(stored.behavior === 'ipcidr'
            ? { ip: stored.payload.map(bareValue) }
            : { domain: stored.payload.map(function (item) { return 'domain:' + bareValue(item); }) }, null, 2) + '\n'
    }),
    txt: (stored) => ({
        type: 'text/plain; charset=utf-8',
        body: stored.payload.map(bareValue).join('\n') + '\n'
    })
};
const TRANSFORM_SPEC_LIMIT = 256 * 1024;

async function resolveTransformSpec(c, services) {
    const inline = parseJsonObject(c.req.query('transform'));
    if (inline) return inline;
    const transformId = c.req.query('transformId');
    if (!transformId) return null;
    if (!TRANSFORM_ID_RE.test(transformId)) {
        throw new InvalidPayloadError('transformId must look like transform_XXXXXXXX');
    }
    const storage = requireConfigStorage(services.configStorage);
    const stored = await storage.getConfigById(transformId);
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) {
        throw new InvalidPayloadError('unknown or expired transformId');
    }
    return stored;
}

function parseJsonObject(raw) {
    if (!raw) return null;
    try {
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
    } catch {
        return null;
    }
}

async function renderRawClash(c, config, transformSpec) {
    const upstreamUa = c.req.query('ua') || 'clash-verge/v2.0.3';
    const fetched = await fetchSubscriptionWithFormat(config, upstreamUa);
    if (!fetched) {
        return c.text('failed to fetch the upstream subscription', 502);
    }
    let parsed;
    try {
        parsed = yaml.load(fetched.content);
    } catch (error) {
        parsed = null;
    }
    if (!parsed || typeof parsed !== 'object' || (!parsed.proxies && !parsed['proxy-groups'])) {
        // Silent fallback would hand the caller a config that looks transformed
        // but is not; say what the upstream actually returned.
        return c.text('raw mode needs a Clash YAML subscription; upstream returned ' + (fetched.format || 'an unknown format'), 400);
    }
    const result = transformSpec ? applyTransform(parsed, transformSpec, 'clash') : { config: parsed, warnings: [] };
    const headers = { 'Content-Type': 'text/yaml; charset=utf-8' };
    if (fetched.subscriptionUserinfo) {
        headers['subscription-userinfo'] = fetched.subscriptionUserinfo;
    }
    if (result.warnings.length) {
        headers['x-transform-warnings'] = String(result.warnings.length);
    }
    return c.text(yaml.dump(result.config), 200, headers);
}

function parseBooleanFlag(value) {
    return value === 'true' || value === '1' || value === true;
}

function parseSemverLike(value) {
    if (typeof value !== 'string') {
        return null;
    }
    const trimmed = value.trim();
    if (!trimmed) {
        return null;
    }
    const match = trimmed.match(/(\d+)\.(\d+)(?:\.(\d+))?/);
    if (!match) {
        return null;
    }
    return {
        major: Number(match[1]),
        minor: Number(match[2]),
        patch: match[3] ? Number(match[3]) : 0
    };
}

function isSingboxLegacyConfig(version) {
    if (!version || Number.isNaN(version.major) || Number.isNaN(version.minor)) {
        return false;
    }
    if (version.major !== 1) {
        return version.major < 1;
    }
    return version.minor < 12;
}

// 1.14 swaps rule-set download_detour for http_client, which older clients
// reject as an unknown field, so it needs its own config tier.
function isSingboxModernConfig(version) {
    if (!version || Number.isNaN(version.major) || Number.isNaN(version.minor)) {
        return false;
    }
    if (version.major !== 1) {
        return version.major > 1;
    }
    return version.minor >= 14;
}

function resolveSingboxConfigTier(version) {
    if (isSingboxLegacyConfig(version)) return '1.11';
    return isSingboxModernConfig(version) ? '1.14' : '1.12';
}

function resolveSingboxConfigVersion(requestedVersion, userAgent) {
    const normalizedRequested = typeof requestedVersion === 'string' ? requestedVersion.trim().toLowerCase() : '';
    if (normalizedRequested && normalizedRequested !== 'auto') {
        if (normalizedRequested === 'legacy') return '1.11';
        if (normalizedRequested === 'latest') return '1.14';
        const parsed = parseSemverLike(normalizedRequested);
        if (parsed) {
            return resolveSingboxConfigTier(parsed);
        }
    }

    if (typeof userAgent === 'string' && userAgent) {
        const uaMatch = userAgent.match(/sing-box\/(\d+\.\d+(?:\.\d+)?)/i) || userAgent.match(/sing-box\s+(\d+\.\d+(?:\.\d+)?)/i);
        const versionString = uaMatch?.[1];
        const parsed = versionString ? parseSemverLike(versionString) : null;
        if (parsed) {
            return resolveSingboxConfigTier(parsed);
        }
    }

    return '1.12';
}

function getRequestHeader(request, name) {
    if (!request || !name) {
        return undefined;
    }

    try {
        const value = request.header(name);
        if (value !== undefined) {
            return value;
        }
    } catch {
        // Fallback if HonoRequest.header cannot read from the raw request.
    }

    const headers = request.raw?.headers;
    if (!headers) {
        return undefined;
    }

    if (typeof headers.get === 'function') {
        return headers.get(name) ?? headers.get(name.toLowerCase()) ?? undefined;
    }

    if (typeof headers === 'object') {
        const lowerName = name.toLowerCase();
        const headerValue = headers[lowerName] ?? headers[name];
        if (Array.isArray(headerValue)) {
            return headerValue[0];
        }
        return headerValue;
    }

    return undefined;
}

function requireShortLinkService(service) {
    if (!service) {
        throw new MissingDependencyError('Short link functionality is unavailable');
    }
    return service;
}

function requireConfigStorage(service) {
    if (!service) {
        throw new MissingDependencyError('Config storage functionality is unavailable');
    }
    return service;
}

function handleError(c, error, logger) {
    if (error instanceof ServiceError) {
        return c.text(error.message, error.status);
    }
    logger.error?.('Unhandled error', error);
    return c.text(`Error: ${error.message}`, 500);
}
