// eslint.config.js
// Configuración "flat config" para ESLint 9 (reemplaza a .eslintrc.* y .oxlintrc.json).
import js from '@eslint/js';
import globals from 'globals';
import react from 'eslint-plugin-react';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import unusedImports from 'eslint-plugin-unused-imports';

export default [
  {
    ignores: ['dist', 'dist-ssr', 'node_modules', '.vercel', 'coverage'],
  },

  js.configs.recommended,

  {
    files: ['**/*.{js,jsx,ts,tsx}'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: {
        ...globals.browser,
        ...globals.node,
      },
      parserOptions: {
        ecmaFeatures: { jsx: true },
      },
    },
    settings: {
      react: { version: 'detect' },
    },
    plugins: {
      react,
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
      'unused-imports': unusedImports,
    },
    rules: {
      ...react.configs.recommended.rules,
      ...react.configs['jsx-runtime'].rules,
      ...reactHooks.configs.recommended.rules,

      // El proyecto usa el runtime automático de React (no hace falta importar React).
      'react/react-in-jsx-scope': 'off',
      // No usamos PropTypes (proyecto JS sin tipado).
      'react/prop-types': 'off',

      // Detección de imports y variables sin usar (delegamos en unused-imports).
      'no-unused-vars': 'off',
      'unused-imports/no-unused-imports': 'warn',
      'unused-imports/no-unused-vars': [
        'warn',
        {
          vars: 'all',
          varsIgnorePattern: '^_',
          args: 'after-used',
          argsIgnorePattern: '^_',
        },
      ],

      // Reglas útiles para HMR / Fast Refresh.
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],

      // Permitimos `catch {}` vacío (patrón usado para limpiezas defensivas).
      'no-empty': ['error', { allowEmptyCatch: true }],

      // Los textos de la app están en español y usan comillas rectas: escapar
      // cada una como &quot; no aporta nada y genera ruido masivo.
      'react/no-unescaped-entities': 'off',
    },
  },

  {
    // Componentes generados por shadcn/ui: usan atributos custom propios de las
    // librerías (ej: cmdk-input-wrapper, toast-close).
    files: ['src/components/ui/**/*.jsx'],
    rules: {
      'react/no-unknown-property': 'off',
    },
  },

  {
    // Scripts de Node (API de Vercel, configs y utilidades de migración).
    files: [
      'api/**/*.js',
      'migrar-firestore.js',
      'vite.config.js',
      'tailwind.config.js',
      'postcss.config.js',
    ],
    languageOptions: {
      globals: {
        ...globals.node,
      },
    },
  },
];
