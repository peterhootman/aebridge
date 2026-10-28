// ESLint 10 flat config.
// Two concerns only:
//   1. runtime/**/*.jsx and probes/**/*.jsx must be ES3 ExtendScript (eslint-plugin-es-x restrict-to-es3).
//   2. Node-side TypeScript is type-checked by tsc; ESLint only runs a few syntax-level rules on the
//      plain .js and .mjs files so the config stays free of typescript-eslint.
import esX from 'eslint-plugin-es-x';

// Globals the After Effects ExtendScript host provides. Anything else used in runtime/ is a bug.
const extendScriptGlobals = {
  app: 'readonly', $: 'readonly', File: 'readonly', Folder: 'readonly', Window: 'readonly',
  alert: 'readonly', confirm: 'readonly', prompt: 'readonly', writeLn: 'readonly',
  CompItem: 'readonly', FolderItem: 'readonly', FootageItem: 'readonly', ShapeLayer: 'readonly',
  TextLayer: 'readonly', AVLayer: 'readonly', CameraLayer: 'readonly', LightLayer: 'readonly',
  Shape: 'readonly', TextDocument: 'readonly', KeyframeEase: 'readonly', MarkerValue: 'readonly',
  ImportOptions: 'readonly', ImportAsType: 'readonly', AlphaMode: 'readonly', BlendingMode: 'readonly',
  TrackMatteType: 'readonly', KeyframeInterpolationType: 'readonly', ParagraphJustification: 'readonly',
  PropertyValueType: 'readonly', PropertyType: 'readonly', LayerQuality: 'readonly', MaskMode: 'readonly',
  CloseOptions: 'readonly', PurgeTarget: 'readonly', ResolveType: 'readonly', BoxTextVerticalAlignment: 'readonly',
  BoxAutoFitPolicy: 'readonly', BoxFirstBaselineAlignment: 'readonly', FontCapsOption: 'readonly',
  FontBaselineOption: 'readonly', AutoKernType: 'readonly', LineJoinType: 'readonly', ComposerEngine: 'readonly',
  Panel: 'readonly', ScriptUI: 'readonly', Socket: 'readonly', XML: 'readonly', ExternalObject: 'readonly',
  system: 'readonly', timeToCurrentFormat: 'readonly', currentFormatToTime: 'readonly', clearOutput: 'readonly',
  undefined: 'readonly', NaN: 'readonly', Infinity: 'readonly', Math: 'readonly', Date: 'readonly',
  String: 'readonly', Number: 'readonly', Boolean: 'readonly', Array: 'readonly', Object: 'readonly',
  RegExp: 'readonly', Error: 'readonly', parseInt: 'readonly', parseFloat: 'readonly', isNaN: 'readonly',
  isFinite: 'readonly', escape: 'readonly', unescape: 'readonly', encodeURIComponent: 'readonly',
  decodeURIComponent: 'readonly', eval: 'readonly',
  // Symbols the bridge itself defines (runtime sections share one scope).
  AEB: 'writable', AEB_MANIFEST: 'writable', AEB_DATA: 'writable', PROBE: 'writable', __DATA: 'writable',
};

export default [
  {
    // probes/ holds research scripts that use `#include` (espree cannot parse the directive); scripts/es3-gate.mjs
    // strips it and can check them on demand. Everything generated or vendored is ignored too.
    ignores: ['dist/**', 'node_modules/**', 'docs/**', 'probes/**', 'runtime/dist/**',
      'src/figma/extract.plugin.js', '**/*.ts', 'test/fixtures/**'],
  },
  {
    files: ['runtime/**/*.jsx'],
    plugins: { 'es-x': esX },
    languageOptions: {
      ecmaVersion: 3,
      sourceType: 'script',
      globals: extendScriptGlobals,
    },
    rules: {
      ...esX.configs['flat/restrict-to-es3'].rules,
      'no-undef': 'error',
      'no-unused-vars': ['warn', { args: 'none' }],
      'no-redeclare': 'error',
    },
  },
  {
    files: ['**/*.js', '**/*.mjs'],
    languageOptions: { ecmaVersion: 2022, sourceType: 'module' },
    rules: {
      'no-undef': 'off',
      'no-unused-vars': ['warn', { args: 'none' }],
    },
  },
];
