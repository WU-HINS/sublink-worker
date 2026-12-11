/** @jsxRuntime automatic */
/** @jsxImportSource hono/jsx */

/**
 * Transform spec editor.
 *
 * Form mode is the default because the spec is a nested object and nobody
 * wants to hand-edit JSON to exclude two junk nodes. JSON stays available as
 * the escape hatch; switching modes converts both ways and unknown keys are
 * carried through untouched.
 */

const LABELS = {
  zh: {
    form: '表单视图',
    json: 'JSON 视图',
    nodes: '节点处理',
    include: '只保留（正则）',
    exclude: '排除（正则）',
    dedupe: '合并端点相同的节点',
    groups: '分组重组',
    replace: '替换原有分组',
    dimensions: '分组维度',
    region: '地区',
    protocol: '协议',
    tier: '倍率',
    leafTemplate: '子组命名模板',
    mainGroup: '主选择组',
    autoGroup: '自动测速组',
    fallbackGroup: '兜底组',
    rules: '规则追加',
    prepend: '插到最前（每条一行）',
    append: '追加到末尾（每条一行）',
    ensureMatch: '兜底规则（MATCH）目标',
    dedupeRules: '去掉完全重复的规则',
    rawMode: '保留订阅原始配置（只改规则）',
    rawModeHint: '勾选后直接改订阅方自己的配置：它原有的分组和规则集全部保留，只应用这里的规则改动。节点选择/规则预设等参数在该模式下不生效。',
    appendOnly: '仅追加一条',
    rewrite: '规则重写',
    rewriteHint: '把命中的规则改指向另一个组',
    drop: '规则丢弃',
    dropHint: '命中的规则直接删除',
    addRewrite: '添加重写',
    addDrop: '添加丢弃',
    type: '类型',
    value: '匹配值（正则）',
    target: '目标组',
    example: '填入示例',
    clear: '清空',
    empty: '还没有配置，生成链接时不会应用任何改写。'
  },
  en: {
    form: 'Form',
    json: 'JSON',
    nodes: 'Nodes',
    include: 'Keep only (regex)',
    exclude: 'Exclude (regex)',
    dedupe: 'Merge structurally identical nodes',
    groups: 'Regrouping',
    replace: 'Replace existing groups',
    dimensions: 'Dimensions',
    region: 'Region',
    protocol: 'Protocol',
    tier: 'Tier',
    leafTemplate: 'Leaf group template',
    mainGroup: 'Main select group',
    autoGroup: 'URL-test group',
    fallbackGroup: 'Fallback group',
    rules: 'Rule appends',
    prepend: 'Prepend (one rule per line)',
    append: 'Append (one rule per line)',
    ensureMatch: 'MATCH target',
    dedupeRules: 'Drop exactly duplicated rules',
    rawMode: 'Keep the provider config as-is (rules only)',
    rawModeHint: 'Applies the rule changes directly to the provider own config: its groups and rule sets stay untouched. Node selection and rule presets are ignored in this mode.',
    appendOnly: 'Append only',
    rewrite: 'Rule rewrite',
    rewriteHint: 'Point matching rules at another group',
    drop: 'Rule drop',
    dropHint: 'Delete matching rules',
    addRewrite: 'Add rewrite',
    addDrop: 'Add drop',
    type: 'Type',
    value: 'Match value (regex)',
    target: 'Target group',
    example: 'Load example',
    clear: 'Clear',
    empty: 'Nothing configured yet; generated links stay untouched.'
  }
};

const FIELD = 'w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-sm text-gray-900 dark:text-gray-100 focus:ring-2 focus:ring-primary-500 focus:border-transparent';
const LABEL = 'block text-xs font-medium text-gray-600 dark:text-gray-300 mb-1';
const MINI = 'px-3 py-1.5 rounded-lg bg-gray-100 dark:bg-gray-700 text-xs font-medium text-gray-700 dark:text-gray-200 hover:bg-gray-200 dark:hover:bg-gray-600 transition-colors';

export const TransformSpec = (props) => {
  const { t, lang } = props;
  const L = LABELS[lang === 'zh-CN' ? 'zh' : 'en'];

  return (
    <div class="bg-white dark:bg-gray-800 rounded-2xl shadow-sm border border-gray-200 dark:border-gray-700 p-6">
      <div class="flex flex-wrap items-center justify-between gap-3 mb-3">
        <h3 class="text-lg font-semibold text-gray-900 dark:text-white flex items-center gap-2">
          <i class="fas fa-wand-magic-sparkles text-gray-400"></i>
          {t('transformSection')}
        </h3>
        <div class="flex items-center gap-2">
          <div class="flex items-center gap-1 p-1 rounded-lg bg-gray-100 dark:bg-gray-700/50">
            <button type="button" x-on:click="setTransformMode('form')" class="px-3 py-1.5 rounded-md text-xs font-medium transition-colors" x-bind:class="transformMode === 'form' ? 'bg-white dark:bg-gray-600 text-primary-600 dark:text-primary-400 shadow-sm' : 'text-gray-500 dark:text-gray-400'">
              {L.form}
            </button>
            <button type="button" x-on:click="setTransformMode('json')" class="px-3 py-1.5 rounded-md text-xs font-medium transition-colors" x-bind:class="transformMode === 'json' ? 'bg-white dark:bg-gray-600 text-primary-600 dark:text-primary-400 shadow-sm' : 'text-gray-500 dark:text-gray-400'">
              {L.json}
            </button>
          </div>
          <button type="button" x-on:click="applyTransformPreset('appendOnly')" class={MINI}>{L.appendOnly}</button>
          <button type="button" x-on:click="applyTransformPreset('regroup')" class={MINI}>{L.example}</button>
          <button type="button" x-on:click="clearTransform()" class={MINI}>{L.clear}</button>
        </div>
      </div>

      <p class="text-sm text-gray-500 dark:text-gray-400 mb-4">{t('transformSectionTooltip')}</p>

      <label class="flex items-start gap-2 mb-4 p-3 rounded-lg bg-gray-50 dark:bg-gray-700/30 cursor-pointer">
        <input type="checkbox" x-model="rawMode" class="mt-0.5 w-4 h-4 rounded border-gray-300 text-primary-600 focus:ring-primary-500 dark:bg-gray-700 dark:border-gray-600" />
        <span>
          <span class="text-sm font-medium text-gray-800 dark:text-gray-100">{L.rawMode}</span>
          <span class="block text-xs text-gray-500 dark:text-gray-400 mt-0.5">{L.rawModeHint}</span>
        </span>
      </label>

      <div x-show="transformMode === 'json'">
        <textarea
          x-model="transformSpec"
          rows="12"
          spellcheck="false"
          autocomplete="off"
          placeholder={t('transformPlaceholder')}
          class="w-full font-mono text-xs leading-relaxed px-4 py-3 rounded-lg border border-gray-300 dark:border-gray-600 bg-gray-50 dark:bg-gray-900 text-gray-900 dark:text-gray-100 focus:ring-2 focus:ring-primary-500 focus:border-transparent"
        ></textarea>
      </div>

      <div x-show="transformMode === 'form'" x-on:input="syncTransformToJson()" x-on:change="syncTransformToJson()" class="space-y-5">
        <div>
          <h4 class="text-sm font-semibold text-gray-800 dark:text-gray-100 mb-2">{L.nodes}</h4>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
            <label><span class={LABEL}>{L.include}</span><input type="text" x-model="transformForm.include" class={FIELD} placeholder="example\\.com" /></label>
            <label><span class={LABEL}>{L.exclude}</span><input type="text" x-model="transformForm.exclude" class={FIELD} placeholder="剩余流量|到期|重置" /></label>
          </div>
          <label class="flex items-center gap-2 mt-3 text-sm text-gray-700 dark:text-gray-200">
            <input type="checkbox" x-model="transformForm.dedupe" class="w-4 h-4 rounded border-gray-300 text-primary-600 focus:ring-primary-500 dark:bg-gray-700 dark:border-gray-600" />
            <span>{L.dedupe}</span>
          </label>
        </div>

        <div class="pt-4 border-t border-gray-200 dark:border-gray-700">
          <h4 class="text-sm font-semibold text-gray-800 dark:text-gray-100 mb-2">{L.groups}</h4>
          <label class="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-200">
            <input type="checkbox" x-model="transformForm.replace" class="w-4 h-4 rounded border-gray-300 text-primary-600 focus:ring-primary-500 dark:bg-gray-700 dark:border-gray-600" />
            <span>{L.replace}</span>
          </label>
          <div class="mt-3">
            <span class={LABEL}>{L.dimensions}</span>
            <div class="flex flex-wrap gap-4">
              {['region', 'protocol', 'tier'].map((dim) => (
                <label class="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-200">
                  <input type="checkbox" value={dim} x-model="transformForm.dimensions" class="w-4 h-4 rounded border-gray-300 text-primary-600 focus:ring-primary-500 dark:bg-gray-700 dark:border-gray-600" />
                  <span>{L[dim]}</span>
                </label>
              ))}
            </div>
          </div>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-3 mt-3">
            <label class="md:col-span-2"><span class={LABEL}>{L.leafTemplate}</span><input type="text" x-model="transformForm.leafTemplate" class={FIELD} placeholder="{region} · {protocol}" /></label>
            <label><span class={LABEL}>{L.mainGroup}</span><input type="text" x-model="transformForm.mainGroup" class={FIELD} /></label>
            <label><span class={LABEL}>{L.autoGroup}</span><input type="text" x-model="transformForm.autoGroup" class={FIELD} /></label>
            <label><span class={LABEL}>{L.fallbackGroup}</span><input type="text" x-model="transformForm.fallbackGroup" class={FIELD} /></label>
          </div>
        </div>

        <div class="pt-4 border-t border-gray-200 dark:border-gray-700">
          <h4 class="text-sm font-semibold text-gray-800 dark:text-gray-100 mb-2">{L.rules}</h4>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
            <label><span class={LABEL}>{L.prepend}</span><textarea x-model="transformForm.prependText" rows="3" spellcheck="false" class={FIELD + ' font-mono text-xs'} placeholder="DOMAIN-SUFFIX,corp.example.com,DIRECT"></textarea></label>
            <label><span class={LABEL}>{L.append}</span><textarea x-model="transformForm.appendText" rows="3" spellcheck="false" class={FIELD + ' font-mono text-xs'} placeholder="IP-CIDR,10.0.0.0/8,DIRECT,no-resolve"></textarea></label>
          </div>
          <label class="block mt-3"><span class={LABEL}>{L.ensureMatch}</span><input type="text" x-model="transformForm.ensureMatch" class={FIELD} /></label>
          <label class="flex items-center gap-2 mt-3 text-sm text-gray-700 dark:text-gray-200">
            <input type="checkbox" x-model="transformForm.dedupeRules" class="w-4 h-4 rounded border-gray-300 text-primary-600 focus:ring-primary-500 dark:bg-gray-700 dark:border-gray-600" />
            <span>{L.dedupeRules}</span>
          </label>
        </div>

        <div class="pt-4 border-t border-gray-200 dark:border-gray-700">
          <div class="flex items-center justify-between mb-2">
            <h4 class="text-sm font-semibold text-gray-800 dark:text-gray-100">{L.rewrite}</h4>
            <button type="button" x-on:click="addTransformRewrite()" class={MINI}>+ {L.addRewrite}</button>
          </div>
          <p class="text-xs text-gray-500 dark:text-gray-400 mb-2">{L.rewriteHint}</p>
          <div class="space-y-2">
            <template x-for="(row, index) in transformForm.rewrites" x-bind:key="index">
              <div class="grid grid-cols-1 sm:grid-cols-[1fr_1.4fr_1fr_auto] gap-2 items-center">
                <input type="text" x-model="row.type" class={FIELD} placeholder={L.type + ' · GEOIP'} />
                <input type="text" x-model="row.value" class={FIELD} placeholder={L.value + ' · ^CN$'} />
                <input type="text" x-model="row.target" class={FIELD} placeholder={L.target + ' · DIRECT'} />
                <button type="button" x-on:click="removeTransformRewrite(index)" class="w-8 h-8 rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20">
                  <i class="fas fa-trash-alt text-xs"></i>
                </button>
              </div>
            </template>
          </div>
        </div>

        <div class="pt-4 border-t border-gray-200 dark:border-gray-700">
          <div class="flex items-center justify-between mb-2">
            <h4 class="text-sm font-semibold text-gray-800 dark:text-gray-100">{L.drop}</h4>
            <button type="button" x-on:click="addTransformDrop()" class={MINI}>+ {L.addDrop}</button>
          </div>
          <p class="text-xs text-gray-500 dark:text-gray-400 mb-2">{L.dropHint}</p>
          <div class="space-y-2">
            <template x-for="(row, index) in transformForm.drops" x-bind:key="index">
              <div class="grid grid-cols-1 sm:grid-cols-[1fr_1.4fr_auto] gap-2 items-center">
                <input type="text" x-model="row.type" class={FIELD} placeholder={L.type + ' · DOMAIN-KEYWORD'} />
                <input type="text" x-model="row.value" class={FIELD} placeholder={L.value + ' · adservice'} />
                <button type="button" x-on:click="removeTransformDrop(index)" class="w-8 h-8 rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20">
                  <i class="fas fa-trash-alt text-xs"></i>
                </button>
              </div>
            </template>
          </div>
        </div>
      </div>

      <div class="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs">
        <span class="text-gray-500 dark:text-gray-400" x-show="!transformSpec">{L.empty}</span>
        <span class="text-gray-500 dark:text-gray-400" x-show="transformSpec && transformMode === 'json'" x-text="transformSpecState()"></span>
        <span class="text-primary-600 dark:text-primary-400 font-medium" x-show="transformPreviewLoading || transformPreview" x-text="transformPreviewLoading ? '…' : transformPreview"></span>
      </div>
    </div>
  );
};