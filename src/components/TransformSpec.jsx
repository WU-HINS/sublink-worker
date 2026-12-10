/** @jsxRuntime automatic */
/** @jsxImportSource hono/jsx */

/**
 * JSON editor for the transform spec.
 *
 * The textarea is plain Alpine state (`transformSpec`); submission posts it to
 * /transform and puts the returned id in the URL, so long specs are fine.
 */
export const TransformSpec = (props) => {
  const { t } = props;
  const buttonClass = 'px-3 py-1.5 rounded-lg bg-gray-100 dark:bg-gray-700 text-xs font-medium text-gray-700 dark:text-gray-200 hover:bg-gray-200 dark:hover:bg-gray-600 transition-colors';

  return (
    <div class="bg-white dark:bg-gray-800 rounded-2xl shadow-sm border border-gray-200 dark:border-gray-700 p-6">
      <div class="flex flex-wrap items-center justify-between gap-3 mb-3">
        <h3 class="text-lg font-semibold text-gray-900 dark:text-white flex items-center gap-2">
          <i class="fas fa-wand-magic-sparkles text-gray-400"></i>
          {t('transformSection')}
        </h3>
        <div class="flex gap-2">
          <button type="button" x-on:click="transformSpec = JSON.stringify(window.TRANSFORM_PRESETS.regroup, null, 2)" class={buttonClass}>
            {t('transformExample')}
          </button>
          <button type="button" x-on:click="transformSpec = ''" class={buttonClass}>
            {t('transformClear')}
          </button>
        </div>
      </div>
      <p class="text-sm text-gray-500 dark:text-gray-400 mb-3">{t('transformSectionTooltip')}</p>
      <textarea
        x-model="transformSpec"
        rows="10"
        spellcheck="false"
        autocomplete="off"
        placeholder={t('transformPlaceholder')}
        class="w-full font-mono text-xs leading-relaxed px-4 py-3 rounded-lg border border-gray-300 dark:border-gray-600 bg-gray-50 dark:bg-gray-900 text-gray-900 dark:text-gray-100 focus:ring-2 focus:ring-primary-500 focus:border-transparent"
      ></textarea>
      <div class="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs">
        <span class="text-gray-500 dark:text-gray-400" x-show="(transformSpec || '').trim() !== ''" x-text="transformSpecState()"></span>
        <span class="text-primary-600 dark:text-primary-400 font-medium" x-show="transformPreviewLoading || transformPreview" x-text="transformPreviewLoading ? '…' : transformPreview"></span>
      </div>
    </div>
  );
};
