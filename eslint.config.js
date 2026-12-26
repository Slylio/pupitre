import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['site/vendor/**', 'site/sw.js', 'outils/sw.modele.js', 'node_modules/**'] },
  js.configs.recommended,
  {
    files: ['site/*.js'],
    ignores: ['site/ecoute.js', 'site/ecoute-arbres.js'],
    languageOptions: {
      sourceType: 'script',
      globals: {
        ...globals.browser,
        opensheetmusicdisplay: 'readonly',
        JSZip: 'readonly',
        API: 'readonly',
        PUPITRE: 'readonly',
      },
    },
    rules: { 'no-empty': ['error', { allowEmptyCatch: true }] },
  },
  {
    files: ['site/js/**/*.js', 'site/ecoute.js', 'site/ecoute-arbres.js'],
    languageOptions: {
      sourceType: 'module',
      globals: { ...globals.browser, opensheetmusicdisplay: 'readonly', JSZip: 'readonly' },
    },
    rules: { 'no-empty': ['error', { allowEmptyCatch: true }] },
  },
  {
    files: ['site/js/capteur.js'],
    languageOptions: { globals: globals.audioWorklet },
  },
  {
    files: ['site/conv/*.js'],
    languageOptions: { sourceType: 'module', globals: { ...globals.worker, cv: 'readonly' } },
  },
  { files: ['tests/**', '*.config.js'], languageOptions: { sourceType: 'module', globals: globals.node } },
];
