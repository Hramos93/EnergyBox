module.exports = {
  root: true,
  ignorePatterns: [
    'dist/**',
    'node_modules/**',
    'backend/google-apps-script.js'
  ],
  env: {
    es2023: true
  },
  parserOptions: {
    ecmaVersion: 'latest',
    sourceType: 'module'
  },
  extends: ['eslint:recommended'],
  rules: {
    'no-control-regex': 'off',
    'no-unused-vars': [
      'error',
      { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }
    ],
    'no-empty': ['error', { allowEmptyCatch: true }]
  },
  overrides: [
    {
      files: ['src/**/*.{js,jsx}'],
      env: {
        browser: true,
        es2023: true
      },
      parserOptions: {
        ecmaVersion: 'latest',
        sourceType: 'module',
        ecmaFeatures: { jsx: true }
      },
      settings: {
        react: { version: '18.2' }
      },
      plugins: ['react', 'react-hooks', 'react-refresh'],
      extends: [
        'eslint:recommended',
        'plugin:react/recommended',
        'plugin:react/jsx-runtime',
        'plugin:react-hooks/recommended'
      ],
      rules: {
        'react/prop-types': 'off',
        'react/no-unescaped-entities': 'off',
        'react-refresh/only-export-components': [
          'warn',
          { allowConstantExport: true }
        ],
        'no-unused-vars': [
          'error',
          { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }
        ]
      }
    },
    {
      files: ['public/**/*.js'],
      env: {
        browser: true,
        es2023: true
      },
      parserOptions: {
        ecmaVersion: 'latest',
        sourceType: 'script'
      }
    },
    {
      files: [
        'api/**/*.js',
        'harness/**/*.js',
        'tests/**/*.js',
        'backend/**/*.js',
        'vite.config.js'
      ],
      env: {
        node: true,
        es2023: true
      }
    },
    {
      files: ['.eslintrc.cjs'],
      env: {
        node: true
      },
      parserOptions: {
        sourceType: 'script'
      }
    }
  ]
};
