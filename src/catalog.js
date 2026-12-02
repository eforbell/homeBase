const SOVEREIGN_FONT_ENV_TEMPLATE = {
  SOVEREIGN_FONT_SOURCE: '{{sovereignFontSource}}',
  SOVEREIGN_FONT_SANS_CSS_URL: '{{sovereignFontSansCssUrl}}',
  SOVEREIGN_FONT_MONO_CSS_URL: '{{sovereignFontMonoCssUrl}}',
  SOVEREIGN_FONT_SANS_CSS_URL_LOCAL: '{{sovereignFontSansCssUrlLocal}}',
  SOVEREIGN_FONT_MONO_CSS_URL_LOCAL: '{{sovereignFontMonoCssUrlLocal}}',
};

const catalog = [
  {
    id: 'family-pulse',
    repoKey: 'familyPulse',
    name: 'Family Pulse',
    icon: '💰',
    purpose: 'Cash flow visibility, budgeting, and household financial awareness.',
    repository: {
      url: 'https://github.com/eforbell/familyPulse.git',
      sshUrl: 'git@github.com:eforbell/familyPulse.git',
      defaultRef: 'main',
    },
    runtime: {
      kind: 'node',
      installCommand: 'npm ci --omit=dev',
      startCommand: 'node server.js',
      nodeEnv: 'production',
      // SID-002: listens on the unix socket SOVEREIGN_LISTEN names (lib/listen.js), reachable only through nginx.
      listen: 'unix',
      // SID-007: reads SOVEREIGN_AUTH_MODE (lib/suite-identity.js): household members' roles and passkeys replace its
      // passphrases. As a sensitive app, it switches only once it runs as its own user (app.set-identity-mode).
      identity: 'tailnet',
    },
    network: {
      preferredMountPath: '/pulse/',
      // Sensitive app (Feature-10 D4): its own hostname, svc:<instance>-<mount name>.
      dedicatedHostname: true,
      preferredPort: 3003,
      upstreamBind: '127.0.0.1',
      // Transaction attachments are up to 10 MB (lib/routes/transactions.js); nginx defaults to 1 MB.
      clientMaxBodySize: '12M',
      health: {
        type: 'http',
        livenessPath: '/api/health',
        readinessPath: '/api/health',
      },
      notes: [
        'Plaid OAuth needs PLAID_OAUTH_REDIRECT_URI registered in the Plaid dashboard. A fresh install sets it to the app\'s own address plus oauth/callback; updates keep the value already there.',
        'Current repo uses a second MCP sidecar service on port 3004.',
        'First-run household setup is handled in the browser when family_members is empty.',
      ],
    },
    database: {
      engine: 'postgres',
      bootstrap: 'migrations',
      databaseName: 'familypulse',
      databaseUser: 'familypulse',
      migrationCommand: 'node db/migrate.js',
      seedPolicy: 'app-onboarding',
    },
    onboarding: {
      mode: 'browser',
      setupPath: '/setup',
      statusPath: '/api/bootstrap',
      readyWhen: 'household_initialized',
      notes: [
        'No production db/seed.sql required; household and categories are created from the browser.',
        'Plaid credentials and passphrases are configured in Settings after first login.',
      ],
    },
    service: {
      name: 'family-pulse',
      description: 'Family Pulse App',
      envFile: '.env',
    },
    timers: [
      {
        serviceName: 'family-pulse-notifications',
        description: 'Family Pulse notification runner',
        execStart: 'node scripts/send-notifications.js',
        timerName: 'family-pulse-notifications.timer',
        onCalendar: '*:0/30',
      },
    ],
    sidecars: [
      {
        name: 'family-pulse-mcp',
        description: 'Family Pulse MCP Server',
        // Reserved so executor installs render MCP_PORT deterministically (legacy allocates port + 1).
        port: 3004,
        execStart: 'node mcp/server.js',
        env: {
          NODE_ENV: 'production',
        },
      },
    ],
    config: {
      // The administrator's Plaid choices: sandbox or production, and the redirect URI registered with Plaid. A
      // fresh install starts with the defaults below; an update keeps what is there.
      preserveExistingKeys: ['PLAID_ENV', 'PLAID_OAUTH_REDIRECT_URI'],
      env: {
        ...SOVEREIGN_FONT_ENV_TEMPLATE,
        DATABASE_URL: '{{databaseUrl}}',
        PORT: '{{port}}',
        PLAID_CLIENT_ID: '',
        PLAID_SECRET: '',
        PLAID_ENV: 'production',
        APP_URL: '{{externalUrl}}',
        APP_PUBLIC_URL: '{{externalUrl}}',
        PLAID_OAUTH_REDIRECT_URI: '{{publicUrl}}oauth/callback',
        OPENAI_API_KEY: '',
        OPENAI_MODEL: 'gpt-4o-mini',
        MCP_PORT: '{{sidecar.family-pulse-mcp.port}}',
        MCP_HOST: '127.0.0.1',
        MCP_AUTH_TOKEN: '',
        LOG_LEVEL: 'info',
        BOOTSTRAP_SECRET: '',
        FP_TRANSACTION_FILES_DIR: '/var/lib/sovereign-home/family-pulse/data/transaction-files',
      },
    },
    storage: {
      absoluteRoot: '/var/lib/sovereign-home/family-pulse/data',
      paths: ['transaction-files'],
    },
    updateNotes: [
      'Main app is a singleton because cron jobs run in-process.',
      'Transaction attachments live on disk, not in the database; FP_TRANSACTION_FILES_DIR must match storage.absoluteRoot + transaction-files so backups capture them.',
      'Use dedicated review for Plaid callback exposure before enabling production linking.',
    ],
  },
  {
    id: 'family-help',
    repoKey: 'familyHelp',
    name: 'Family Help',
    icon: '🤝',
    purpose: 'Household task intake, assignments, reminders, and first-tier help.',
    repository: {
      url: 'https://github.com/eforbell/familyHelp.git',
      sshUrl: 'git@github.com:eforbell/familyHelp.git',
      defaultRef: 'main',
    },
    runtime: {
      kind: 'node',
      installCommand: 'npm ci --omit=dev',
      startCommand: 'node server.js',
      nodeEnv: 'production',
      // Listens on the unix socket SOVEREIGN_LISTEN names (familyHelp lib/listen.js), reachable only through nginx.
      listen: 'unix',
      // Reads SOVEREIGN_AUTH_MODE (lib/suite-identity.js): household members' roles replace its picker and settings PIN.
      identity: 'tailnet',
    },
    network: {
      preferredMountPath: '/help/',
      preferredPort: 3002,
      upstreamBind: '127.0.0.1',
      // Ticket attachments are up to 10 MB (server.js MAX_FILE_SIZE); nginx defaults to 1 MB.
      clientMaxBodySize: '12M',
      health: {
        type: 'http',
        livenessPath: '/api/health',
        readinessPath: '/api/ready',
      },
      notes: [
        'First-run household setup is handled in the browser when family_members is empty.',
      ],
    },
    database: {
      engine: 'postgres',
      bootstrap: 'migrations',
      databaseName: 'familyhelp',
      databaseUser: 'familyhelp',
      migrationCommand: 'node db/migrate.js',
      seedPolicy: 'app-onboarding',
    },
    onboarding: {
      mode: 'browser',
      setupPath: '/setup',
      statusPath: '/api/bootstrap',
      readyWhen: 'household_initialized',
      notes: [
        'No production db/seed.sql is required; app bootstrap creates household and starter content from the browser.',
      ],
    },
    service: {
      name: 'family-help',
      description: 'Family Help App',
      envFile: '.env',
    },
    timers: [
      {
        serviceName: 'family-help-reminders',
        description: 'Family Help reminder runner',
        execStart: 'node scripts/send-reminders.js',
        timerName: 'family-help-reminders.timer',
        onCalendar: '*:0/30',
      },
      {
        serviceName: 'family-help-sweep',
        description: 'Family Help resolved ticket sweep',
        execStart: 'node scripts/sweep-resolved.js',
        timerName: 'family-help-sweep.timer',
        onCalendar: 'daily',
      },
    ],
    config: {
      env: {
        ...SOVEREIGN_FONT_ENV_TEMPLATE,
        DATABASE_URL: '{{databaseUrl}}',
        PORT: '{{port}}',
        OPENAI_API_KEY: '',
        OPENAI_MODEL: 'gpt-4o-mini',
        SETTINGS_PIN: '',
        APP_PUBLIC_URL: '{{externalUrl}}',
      },
    },
    storage: {
      paths: ['uploads'],
    },
    updateNotes: [
      'Back up repo-local uploads alongside PostgreSQL dumps.',
      'Reminder base URL should match the installed nginx/Tailscale address.',
    ],
  },
  {
    id: 'family-dinner',
    repoKey: 'familyDinner',
    name: 'Family Dinner',
    icon: '🍽️',
    purpose: 'Meal planning, recipes, rotation scheduling, and grocery helpers.',
    repository: {
      url: 'https://github.com/eforbell/familyDinner.git',
      sshUrl: 'git@github.com:eforbell/familyDinner.git',
      defaultRef: 'main',
    },
    runtime: {
      kind: 'node',
      installCommand: 'npm ci --omit=dev',
      startCommand: 'node server.js',
      nodeEnv: 'production',
      // SID-007: listens on the unix socket SOVEREIGN_LISTEN names (familyDinner lib/listen.js), reachable only through nginx.
      listen: 'unix',
      // and reads SOVEREIGN_AUTH_MODE (lib/suite-identity.js): household members' roles replace its picker.
      identity: 'tailnet',
    },
    network: {
      preferredMountPath: '/dinner/',
      preferredPort: 3000,
      upstreamBind: '127.0.0.1',
      health: {
        type: 'http',
        livenessPath: '/api/health',
        readinessPath: '/api/ready',
      },
      notes: [
        'First-run household setup is handled in the browser when family_members is empty.',
      ],
    },
    database: {
      engine: 'postgres',
      bootstrap: 'migrations',
      databaseName: 'family_dinner',
      databaseUser: 'family_dinner',
      migrationCommand: 'npm run db:migrate',
      seedPolicy: 'app-onboarding',
    },
    onboarding: {
      mode: 'browser',
      setupPath: '/setup',
      statusPath: '/api/bootstrap',
      readyWhen: 'household_initialized',
      notes: [
        'No production db/seed.sql is required; app bootstrap creates the first household from the browser.',
        'Starter order-in/default content can be installed during setup.',
      ],
    },
    service: {
      name: 'family-dinner',
      description: 'Family Dinner App',
      envFile: '.env',
    },
    config: {
      preserveExistingKeys: [
        'OPENAI_MODEL',
        'OPENAI_RECIPE_MODEL',
        'OPENAI_REASONING_EFFORT',
      ],
      env: {
        ...SOVEREIGN_FONT_ENV_TEMPLATE,
        DATABASE_URL: '{{databaseUrl}}',
        PORT: '{{port}}',
        OPENAI_API_KEY: '',
        OPENAI_MODEL: 'gpt-5.4-nano',
        OPENAI_RECIPE_MODEL: 'gpt-5.4-nano',
        OPENAI_REASONING_EFFORT: 'none',
        RECIPE_IMPORT_USER_AGENT: 'Home Base importer/0.1',
        APP_PUBLIC_URL: '{{externalUrl}}',
      },
    },
    storage: {
      paths: [],
    },
    updateNotes: [
      'Do not run db/seed.sql in production installs; it is destructive sample data.',
    ],
  },
  {
    id: 'family-plan',
    repoKey: 'familyPlan',
    name: 'Family Plan',
    icon: '📅',
    purpose: 'Family calendar aggregation, daily briefings, and optional Google writeback.',
    repository: {
      url: 'https://github.com/eforbell/familyPlan.git',
      sshUrl: 'git@github.com:eforbell/familyPlan.git',
      defaultRef: 'main',
    },
    runtime: {
      kind: 'node',
      installCommand: 'npm ci --omit=dev',
      startCommand: 'node server.js',
      nodeEnv: 'production',
      // SID-007: the low-friction pilot listens on the unix socket SOVEREIGN_LISTEN names (lib/listen.js), reachable only through nginx.
      listen: 'unix',
      // and reads SOVEREIGN_AUTH_MODE (lib/suite-identity.js): household members' roles replace its picker and PINs.
      identity: 'tailnet',
    },
    network: {
      preferredMountPath: '/plan/',
      preferredPort: 3001,
      upstreamBind: '127.0.0.1',
      health: {
        type: 'http',
        livenessPath: '/api/health',
        readinessPath: '/api/ready',
      },
      notes: [
        'Explicit GOOGLE_REDIRECT_URI is recommended when using a subpath proxy.',
        'First-run household setup is handled in the browser when family_members is empty.',
      ],
    },
    database: {
      engine: 'postgres',
      bootstrap: 'migrations',
      databaseName: 'familyplan',
      databaseUser: 'familyplan',
      migrationCommand: 'node db/migrate.js',
      seedPolicy: 'app-onboarding',
    },
    onboarding: {
      mode: 'browser',
      setupPath: '/setup',
      statusPath: '/api/bootstrap',
      readyWhen: 'household_initialized',
      notes: [
        'No production db/seed.sql is required; app bootstrap creates the first household from the browser.',
      ],
    },
    service: {
      name: 'family-plan',
      description: 'Family Plan App',
      envFile: '.env',
    },
    timers: [
      {
        serviceName: 'family-plan-reminders',
        description: 'Family Plan reminder runner',
        execStart: 'node scripts/send-reminders.js',
        timerName: 'family-plan-reminders.timer',
        onCalendar: '*-*-* 07:00:00',
      },
    ],
    config: {
      env: {
        ...SOVEREIGN_FONT_ENV_TEMPLATE,
        DATABASE_URL: '{{databaseUrl}}',
        PORT: '{{port}}',
        OPENAI_API_KEY: '',
        OPENAI_MODEL: 'gpt-4o-mini',
        GOOGLE_CLIENT_ID: '',
        GOOGLE_CLIENT_SECRET: '',
        APP_PUBLIC_URL: '{{externalUrl}}',
        GOOGLE_REDIRECT_URI: '{{externalUrl}}api/google-calendar/oauth/callback',
        SETTINGS_PIN: '',
        CALENDAR_WRITE_PIN: '',
        HOUSEHOLD_TIMEZONE: '{{householdTimezone}}',
      },
    },
    storage: {
      paths: [],
    },
    updateNotes: [
      'Important runtime config also lives in app_config; env alone is not the full state.',
      'Do not run db/seed.sql automatically for production households.',
    ],
  },
  {
    id: 'fast-to-eat',
    repoKey: 'fastToEat',
    name: 'Fast to Eat',
    icon: '⏱️',
    purpose: 'Intermittent fasting check-ins, streaks, and eating-window reminders for the household.',
    repository: {
      url: 'https://github.com/eforbell/fastToEat.git',
      sshUrl: 'git@github.com:eforbell/fastToEat.git',
      defaultRef: 'main',
    },
    runtime: {
      kind: 'node',
      installCommand: 'npm ci --omit=dev',
      startCommand: 'node server.js',
      nodeEnv: 'production',
      // Listens on the unix socket SOVEREIGN_LISTEN names (fastToEat lib/listen.js), reachable only through nginx.
      listen: 'unix',
      // Reads SOVEREIGN_AUTH_MODE (lib/suite-identity.js): household members' roles replace its picker.
      identity: 'tailnet',
    },
    network: {
      preferredMountPath: '/fte/',
      preferredPort: 3007,
      upstreamBind: '127.0.0.1',
      health: {
        type: 'http',
        livenessPath: '/api/health',
        readinessPath: '/api/health',
      },
      notes: [
        'First-run household setup is handled in the browser when family_members is empty.',
        'All fetch() calls and asset refs are relative so nginx subpath mounting at /fte/ works.',
      ],
    },
    database: {
      engine: 'postgres',
      bootstrap: 'migrations',
      databaseName: 'fasttoeat',
      databaseUser: 'fasttoeat',
      migrationCommand: 'node db/migrate.js',
      seedPolicy: 'app-onboarding',
    },
    onboarding: {
      mode: 'browser',
      setupPath: '/setup',
      statusPath: '/api/bootstrap',
      readyWhen: 'household_initialized',
    },
    service: {
      name: 'fast-to-eat',
      description: 'Fast to Eat App',
      envFile: '.env',
    },
    timers: [
      {
        serviceName: 'fast-to-eat-reminders',
        description: 'Fast to Eat reminder runner',
        execStart: 'node scripts/send-reminders.js',
        timerName: 'fast-to-eat-reminders.timer',
        onCalendar: '*:0/15',
      },
    ],
    config: {
      env: {
        ...SOVEREIGN_FONT_ENV_TEMPLATE,
        DATABASE_URL: '{{databaseUrl}}',
        PORT: '{{port}}',
        HOUSEHOLD_TIMEZONE: '{{householdTimezone}}',
        APP_PUBLIC_URL: '{{externalUrl}}',
        LOG_LEVEL: 'info',
      },
    },
    storage: {
      paths: [],
    },
    updateNotes: [
      'Reminder timer de-dupes per (member, event, date) via notification_event_state; do not run more than one instance.',
      'Per-member brrr secrets are stored in member_notification_channels and configured from Settings, not env.',
    ],
  },
  {
    id: 'bitcoin-accounting',
    repoKey: 'bitcoinAccounting',
    name: 'Bitcoin Accounting',
    icon: '🪙',
    purpose: 'Treasury management, tax reporting, and attestation for sovereign bitcoin holdings.',
    repository: {
      url: 'https://github.com/eforbell/bitcoinAccounting.git',
      sshUrl: 'git@github.com:eforbell/bitcoinAccounting.git',
      defaultRef: 'main',
    },
    runtime: {
      kind: 'python',
      installCommand: '.venv/bin/python -m pip install -r requirements.lock && .venv/bin/python -m pip install -e . --no-deps',
      // Typed form of installCommand for the executor.
      python: { requirements: 'requirements.lock', editable: true, editableNoDeps: true, minVersion: '3.10' },
      // bitcoin-accounting-web binds the unix socket SOVEREIGN_LISTEN names (SID-002), else --host/--port.
      startCommand: '.venv/bin/bitcoin-accounting-web --host 127.0.0.1 --port {{port}}',
      pythonVenv: '.venv',
      listen: 'unix',
      // Feature-10: reads SOVEREIGN_AUTH_MODE (web/suite_identity.py, on sovereignAuth's Python package): parents with
      // access and a passkey replace its passphrase. As a sensitive app, it switches only once it runs as its own user
      // (app.set-identity-mode).
      identity: 'tailnet',
    },
    // Feature-10: a single-operator app; members get it only when the administrator grants it (SID-004).
    identity: { defaultAccess: 'administrator' },
    network: {
      preferredMountPath: '/bitcoin-accounting/',
      // Sensitive app (Feature-10 D4): its own hostname, svc:<instance>-<mount name>.
      dedicatedHostname: true,
      preferredPort: 3010,
      // Exchange CSV imports have no app-side cap; nginx's 1 MB default rejects long histories.
      clientMaxBodySize: '20M',
      preserveMountPath: true,
      upstreamBind: '127.0.0.1',
      health: {
        type: 'http',
        livenessPath: '/api/health',
        readinessPath: '/api/ready',
      },
      notes: [
        'HomeBase preserves the /bitcoin-accounting/ mount path; the app sets FastAPI root_path from BITCOIN_ACCOUNTING_WEB_BASE_PATH.',
      ],
    },
    database: {
      engine: 'postgres',
      bootstrap: 'schema-file',
      databaseName: 'bitcoin_accounting',
      databaseUser: 'bitcoin_accountant',
      schemaCommand: 'psql -d {{dbName}} -f src/sql/tables.sql',
      // Executor: run once, as the app role, only on an empty database (so the app role owns its tables).
      schemaFile: 'src/sql/tables.sql',
      migrationCommand: '.venv/bin/bitcoin-accounting-web-init',
      seedPolicy: 'never',
    },
    service: {
      name: 'bitcoin-accounting-web',
      description: 'Bitcoin Accounting Web API',
      envFile: '.env',
    },
    config: {
      // Operator-tuned chain-status flags have non-empty catalog defaults, so they
      // would otherwise be reset on every update; preserve the operator's choice.
      preserveExistingKeys: ['BITCOIN_CHAIN_STATUS_ENABLED', 'BITCOIN_RPC_TIMEOUT_SECONDS'],
      env: {
        ...SOVEREIGN_FONT_ENV_TEMPLATE,
        DB_BACKEND: 'postgres',
        PGHOST: '127.0.0.1',
        PGPORT: '5432',
        PGUSER: '{{dbUser}}',
        PGPASSWORD: '{{dbPassword}}',
        PGDATABASE: '{{dbName}}',
        BITCOIN_ACCOUNTING_ENV: 'production',
        BITCOIN_ACCOUNTING_WEB_BASE_PATH: '{{mountBasePath}}',
        // Its own address as members open it (Feature-10): in tailnet mode every write's Origin must match it, and its
        // path must be the mount above.
        APP_PUBLIC_URL: '{{externalUrl}}',
        BITCOIN_ACCOUNTING_WEB_DOCS: '0',
        BITCOIN_ACCOUNTING_WEB_ALLOW_SQLITE: '0',
        BITCOIN_ACCOUNTING_AUTH_ENABLED: '1',
        BITCOIN_ACCOUNTING_AUTH_PASSPHRASE: '{{secret1}}',
        BITCOIN_ACCOUNTING_SESSION_SECRET: '{{secret2}}',
        BITCOIN_ACCOUNTING_SESSION_COOKIE: 'ba_session',
        BITCOIN_ACCOUNTING_SESSION_TTL_SECONDS: '604800',
        BITCOIN_CHAIN_STATUS_ENABLED: '0',
        BITCOIN_RPC_URL: '',
        BITCOIN_RPC_COOKIE_FILE: '',
        BITCOIN_RPC_USER: '',
        BITCOIN_RPC_PASSWORD: '',
        BITCOIN_RPC_TIMEOUT_SECONDS: '3',
      },
    },
    storage: {
      paths: [],
    },
    updateNotes: [
      'Prefer repo-local virtualenvs over system Python.',
      'PostgreSQL installs must run src/sql/tables.sql before the web init command.',
    ],
  },
  {
    id: 'helm',
    repoKey: 'helm',
    name: 'Helm',
    icon: '⚓',
    purpose: 'Schwab-based investment advisor for read-only monitoring, goal tracking, and operator-approved recommendations.',
    repository: {
      url: 'https://github.com/eforbell/helm.git',
      sshUrl: 'git@github.com:eforbell/helm.git',
      defaultRef: 'main',
    },
    runtime: {
      kind: 'python',
      installCommand: 'install -d -m 0700 .secrets && .venv/bin/python -m pip install -r requirements.lock && .venv/bin/python -m pip install -e . --no-deps',
      // Typed form of installCommand for the executor (.secrets comes from storage.paths).
      python: { requirements: 'requirements.lock', editable: true, editableNoDeps: true, minVersion: '3.11' },
      // helm-web binds the unix socket SOVEREIGN_LISTEN names (SID-002), else HELM_WEB_HOST:HELM_WEB_PORT.
      startCommand: '.venv/bin/helm-web',
      pythonVenv: '.venv',
      listen: 'unix',
      // Feature-10: reads SOVEREIGN_AUTH_MODE (web/suite_identity.py, on sovereignAuth's Python package): parents with
      // access and a passkey replace its passphrase, and Schwab's sign-in follows the suite's OAuth flow. As a
      // sensitive app, it switches only once it runs as its own user (app.set-identity-mode).
      identity: 'tailnet',
    },
    // Feature-10: a single-operator app; members get it only when the administrator grants it (SID-004).
    identity: { defaultAccess: 'administrator' },
    network: {
      preferredMountPath: '/helm/',
      // Sensitive app (Feature-10 D4): its own hostname, svc:<instance>-<mount name>.
      dedicatedHostname: true,
      preferredPort: 3011,
      preserveMountPath: true,
      upstreamBind: '127.0.0.1',
      health: {
        type: 'http',
        livenessPath: '/health',
        readinessPath: '/health',
      },
      notes: [
        'HomeBase preserves the /helm/ mount path when proxying; Helm must tolerate HELM_WEB_BASE_PATH=/helm on incoming requests.',
        'Schwab has no sandbox, so production installs should keep Helm read-only until order placement is deliberately reviewed.',
        'In tailnet mode, SCHWAB_CALLBACK_URL must be Helm\'s landing page on its own hostname (APP_PUBLIC_URL + oauth/callback), registered with Schwab.',
      ],
    },
    database: {
      engine: 'postgres',
      bootstrap: 'migrations',
      databaseName: 'helm',
      databaseUser: 'helm',
      urlEnvKey: 'HELM_DATABASE_URL',
      migrationCommand: '.venv/bin/python migrations/run_migration.py',
      seedPolicy: 'never',
    },
    service: {
      name: 'helm-web',
      description: 'Helm Schwab investment advisor web API',
      envFile: '.env',
      umask: '0077',
    },
    timers: [
      {
        serviceName: 'helm-sync',
        description: 'Helm daily account/position sync',
        execStart: '.venv/bin/helm sync',
        timerName: 'helm-sync.timer',
        onCalendar: 'Mon..Fri 08:00 America/New_York',
      },
      {
        serviceName: 'helm-review',
        description: 'Helm weekly portfolio review',
        execStart: '.venv/bin/helm review --trigger weekly --if-due',
        timerName: 'helm-review.timer',
        onCalendar: 'Mon 08:15',
      },
      {
        serviceName: 'helm-research',
        description: 'Helm fundamentals research refresh',
        execStart: '.venv/bin/helm research',
        timerName: 'helm-research.timer',
        onCalendar: 'Sat 08:30',
      },
      {
        serviceName: 'helm-monitor',
        description: 'Helm turbulence monitor',
        execStart: '.venv/bin/helm-monitor',
        timerName: 'helm-monitor.timer',
        onCalendar: 'Mon..Fri 09..16:00/30',
        persistent: false,
      },
      {
        serviceName: 'helm-token-refresh',
        description: 'Helm Schwab access-token refresh and token health probe',
        execStart: '.venv/bin/helm refresh-token',
        timerName: 'helm-token-refresh.timer',
        onCalendar: '*-*-* 07:30',
      },
    ],
    config: {
      preserveExistingKeys: [
        'ADVISOR_PROVIDER',
        'ADVISOR_MODEL',
        'HELM_MODEL_SYNTHESIS_ENABLED',
        // The redirect URI registered with Schwab: the operator's, never re-rendered.
        'SCHWAB_CALLBACK_URL',
      ],
      env: {
        ...SOVEREIGN_FONT_ENV_TEMPLATE,
        HELM_ENV: 'production',
        HELM_WEB_BASE_PATH: '{{mountBasePath}}',
        HELM_WEB_HOST: '127.0.0.1',
        HELM_WEB_PORT: '{{port}}',
        HELM_WEB_DOCS: '0',
        HELM_DATABASE_URL: '{{databaseUrl}}',
        HELM_TEST_DATABASE_URL: '',
        SCHWAB_APP_KEY: '',
        SCHWAB_APP_SECRET: '',
        SCHWAB_CALLBACK_URL: '',
        SCHWAB_TOKEN_PATH: './.secrets/schwab_tokens.db',
        ADVISOR_PROVIDER: 'openai',
        ADVISOR_MODEL: 'gpt-4o-mini',
        HELM_MODEL_SYNTHESIS_ENABLED: '1',
        OPENAI_API_KEY: '',
        BRRR_SECRET: '',
        HELM_PUBLIC_URL: '{{externalUrl}}',
        // Helm's own address as members open it (Feature-10): in tailnet mode every write's Origin must match it.
        APP_PUBLIC_URL: '{{externalUrl}}',
        MONITOR_POSITION_MOVE_PCT: '7',
        MONITOR_PORTFOLIO_DRAWDOWN_PCT: '4',
        MONITOR_COOLDOWN_MINUTES: '180',
        HELM_AUTH_ENABLED: '1',
        HELM_AUTH_PASSPHRASE: '{{secret1}}',
        HELM_SESSION_SECRET: '{{secret2}}',
        HELM_SESSION_COOKIE: 'helm_session',
        HELM_SESSION_TTL_SECONDS: '604800',
        LOG_LEVEL: 'info',
      },
    },
    storage: {
      paths: ['.secrets'],
    },
    updateNotes: [
      'No Schwab sandbox exists: keep SCHWAB_APP_KEY/SECRET and token storage out of git and preserve .env across reinstalls.',
      'Manual .env completion and service restart are expected until Helm gets a browser setup mode.',
      'Weekly Schwab browser re-auth remains required; the token-refresh timer does not extend the 7-day refresh-token cap.',
      'Backup .secrets with the database because SCHWAB_TOKEN_PATH stores live OAuth tokens.',
    ],
  },
  {
    id: 'home-source',
    repoKey: 'homeSource',
    name: 'Home Source',
    icon: '📁',
    purpose: 'Sovereign family document vault — store, organize, and protect household records.',
    repository: {
      url: 'https://github.com/eforbell/homeSource.git',
      sshUrl: 'git@github.com:eforbell/homeSource.git',
      defaultRef: 'main',
    },
    runtime: {
      kind: 'node',
      installCommand: 'npm ci --omit=dev',
      startCommand: 'node server.js',
      nodeEnv: 'production',
      // SID-002: listens on the unix socket SOVEREIGN_LISTEN names (lib/listen.js), reachable only through nginx.
      listen: 'unix',
      // SID-007: reads SOVEREIGN_AUTH_MODE (lib/suite-identity.js): household members and passkeys replace its own
      // passphrases. As a sensitive app, it switches only once it runs as its own user (app.set-identity-mode).
      identity: 'tailnet',
    },
    systemPackages: ['poppler-utils', 'tesseract-ocr'],
    network: {
      preferredMountPath: '/source/',
      // Sensitive app (Feature-10 D4): its own hostname, svc:<instance>-<mount name>.
      dedicatedHostname: true,
      preferredPort: 3008,
      upstreamBind: '127.0.0.1',
      health: {
        type: 'http',
        livenessPath: '/api/health',
        readinessPath: '/api/ready',
      },
      clientMaxBodySize: '55M',
      notes: [
        'Set client_max_body_size 55M in the nginx location block to allow large document uploads.',
        'First-run household setup is handled in the browser when family_members is empty.',
        'Share links at /share/:token are public routes — no auth required.',
      ],
    },
    database: {
      engine: 'postgres',
      bootstrap: 'migrations',
      databaseName: 'homesource',
      databaseUser: 'homesource',
      migrationCommand: 'node db/migrate.js',
      seedPolicy: 'app-onboarding',
    },
    onboarding: {
      mode: 'browser',
      setupPath: '/setup',
      statusPath: '/api/bootstrap',
      readyWhen: 'household_initialized',
      notes: [
        'No production seed required; household is created from the browser.',
        'Passphrases are set per-member during or after setup.',
      ],
    },
    service: {
      name: 'home-source',
      description: 'Home Source App',
      envFile: '.env',
    },
    sidecars: [
      {
        name: 'home-source-import-worker',
        description: 'Home Source Import Worker',
        execStart: 'node bin/import-worker.js',
        env: {
          NODE_ENV: 'production',
        },
      },
    ],
    timers: [
      {
        serviceName: 'home-source-continuity-check',
        description: 'Home Source continuity state advance',
        execStart: 'node bin/deadman-check.js --once',
        timerName: 'home-source-continuity-check.timer',
        onCalendar: '*-*-* 09:00:00',
        randomizedDelaySec: '5m',
      },
      {
        serviceName: 'home-source-continuity-outbox',
        description: 'Home Source continuity reminder outbox',
        execStart: 'node bin/continuity-outbox.js --once',
        timerName: 'home-source-continuity-outbox.timer',
        onBootSec: '5m',
        onUnitActiveSec: '15m',
      },
    ],
    config: {
      preserveExistingKeys: [
        'MAIL_TRANSPORT',
        'SMTP_HOST',
        'SMTP_PORT',
        'SMTP_SECURE',
        'SMTP_REQUIRE_TLS',
        'SMTP_USER',
        'SMTP_PASS',
        'SMTP_FROM',
        'SMTP_REJECT_UNAUTHORIZED',
        'NOTIFICATION_TO',
      ],
      env: {
        ...SOVEREIGN_FONT_ENV_TEMPLATE,
        DATABASE_URL: '{{databaseUrl}}',
        PORT: '{{port}}',
        STORAGE_PATH: '/var/lib/sovereign-home/home-source/data',
        HOUSEHOLD_TIMEZONE: '{{householdTimezone}}',
        APP_URL: '{{externalUrl}}',
        APP_PUBLIC_URL: '{{externalUrl}}',
        MAIL_TRANSPORT: 'smtp',
        SMTP_HOST: '',
        SMTP_PORT: '587',
        SMTP_SECURE: 'no',
        SMTP_REQUIRE_TLS: 'yes',
        SMTP_USER: '',
        SMTP_PASS: '',
        SMTP_FROM: '',
        SMTP_REJECT_UNAUTHORIZED: 'yes',
        NOTIFICATION_TO: '',
        MAX_FILE_SIZE_MB: '50',
      },
    },
    storage: {
      absoluteRoot: '/var/lib/sovereign-home/home-source/data',
      paths: ['documents', 'thumbnails', 'exports'],
    },
    updateNotes: [
      'The STORAGE_PATH directory must exist and be writable by the service user before first start.',
      'Back up the STORAGE_PATH directory alongside PostgreSQL dumps — documents live on disk, not in the database.',
      'Backup exports are written to data/exports/ and can be downloaded from the Backup page.',
      'Continuity remains unarmed until APP_URL and outbound SMTP settings are valid.',
      'The continuity timers advance state daily and dispatch the durable reminder outbox every 15 minutes.',
    ],
  },
  {
    id: 'bug-base',
    repoKey: 'bugBase',
    name: 'Bug Base',
    icon: '🐛',
    purpose: 'Household bug tracker and feature request log with an MCP sidecar for agent access.',
    repository: {
      url: 'https://github.com/eforbell/bugBase.git',
      sshUrl: 'git@github.com:eforbell/bugBase.git',
      defaultRef: 'main',
    },
    runtime: {
      kind: 'node',
      installCommand: 'npm ci --omit=dev',
      startCommand: 'node server.js',
      nodeEnv: 'production',
    },
    network: {
      preferredMountPath: '/bugs/',
      preferredPort: 3005,
      upstreamBind: '127.0.0.1',
      health: {
        type: 'http',
        livenessPath: '/api/health',
        readinessPath: '/api/health',
      },
      clientMaxBodySize: '12M',
      notes: [
        'MCP sidecar runs on a separate port; expose it behind a protected nginx lane if needed.',
        'Set client_max_body_size 12M in the nginx location block to allow screenshot uploads.',
      ],
    },
    database: {
      engine: 'postgres',
      bootstrap: 'migrations',
      databaseName: 'bugbase',
      databaseUser: 'bugbase',
      migrationCommand: 'node db/migrate.js',
      seedPolicy: 'browser-setup',
    },
    service: {
      name: 'bug-base',
      description: 'Bug Base App',
      envFile: '.env',
    },
    sidecars: [
      {
        name: 'bug-base-mcp',
        description: 'Bug Base MCP Server',
        port: 3006,
        execStart: 'node mcp/server.js',
        env: {
          NODE_ENV: 'production',
        },
        nginx: {
          mountPathSuffix: 'mcp/',
          upstreamPath: '/mcp/',
        },
      },
    ],
    config: {
      env: {
        ...SOVEREIGN_FONT_ENV_TEMPLATE,
        DATABASE_URL: '{{databaseUrl}}',
        PORT: '{{port}}',
        MCP_PORT: '{{sidecar.bug-base-mcp.port}}',
        MCP_HOST: '127.0.0.1',
        BUGBASE_AGENT_TOKENS: '',
        BUGBASE_MCP_AUTH_TOKEN: '',
        BUGBASE_BROWSER_ACCESS_CODE: '',
      },
    },
    storage: {
      paths: ['uploads'],
    },
    updateNotes: [
      'Run node db/migrate.js after every deploy — deploy/deploy.sh does this automatically.',
      'Seed migration (002) inserts family members and app rows; add new apps via additional migrations.',
      'BUGBASE_BROWSER_ACCESS_CODE is optional; leave blank for open family-LAN access.',
    ],
  },
  {
    id: 'home-ops',
    repoKey: 'homeOps',
    name: 'Home Ops',
    icon: '🔧',
    purpose: 'Home maintenance management — recurring tasks, asset tracking, service records, photo documentation, and emergency preparedness.',
    repository: {
      url: 'https://github.com/eforbell/homeOps.git',
      sshUrl: 'git@github.com:eforbell/homeOps.git',
      defaultRef: 'main',
    },
    runtime: {
      kind: 'node',
      installCommand: 'npm ci --omit=dev',
      startCommand: 'node server.js',
      nodeEnv: 'production',
      // Listens on the unix socket SOVEREIGN_LISTEN names (homeOps lib/listen.js), reachable only through nginx.
      listen: 'unix',
      // Reads SOVEREIGN_AUTH_MODE (lib/suite-identity.js): household members' roles replace its passphrases and settings PIN.
      identity: 'tailnet',
    },
    network: {
      preferredMountPath: '/ops/',
      preferredPort: 3009,
      upstreamBind: '127.0.0.1',
      health: {
        type: 'http',
        livenessPath: '/api/health',
        readinessPath: '/api/ready',
      },
      clientMaxBodySize: '20M',
      notes: [
        'First-run household setup is handled in the browser when family_members is empty.',
        'Set client_max_body_size 20M in the nginx location block for photo uploads.',
        'iCal feed at /api/calendar.ics is unauthenticated for calendar subscription.',
      ],
    },
    database: {
      engine: 'postgres',
      bootstrap: 'migrations',
      databaseName: 'homeops',
      databaseUser: 'homeops',
      migrationCommand: 'node db/migrate.js',
      seedPolicy: 'app-onboarding',
    },
    onboarding: {
      mode: 'browser',
      setupPath: '/setup',
      statusPath: '/api/bootstrap',
      readyWhen: 'household_initialized',
      notes: [
        'Six-step wizard creates household, property, zones, assets, and emergency contacts.',
        'Seed maintenance schedules are generated from zone config during onboarding.',
        'MagicMaintenance (OpenAI) can generate additional schedules post-onboarding.',
      ],
    },
    service: {
      name: 'home-ops',
      description: 'Home Ops App',
      envFile: '.env',
    },
    timers: [
      {
        serviceName: 'home-ops-reminders',
        description: 'Home Ops reminder runner',
        execStart: 'node scripts/send-reminders.js',
        timerName: 'home-ops-reminders.timer',
        onCalendar: '*:0/30',
      },
      {
        serviceName: 'home-ops-tasks',
        description: 'Home Ops task instance generator',
        execStart: 'node scripts/generate-task-instances.js',
        timerName: 'home-ops-tasks.timer',
        onCalendar: '*-*-* 05:00:00',
      },
    ],
    config: {
      env: {
        ...SOVEREIGN_FONT_ENV_TEMPLATE,
        DATABASE_URL: '{{databaseUrl}}',
        PORT: '{{port}}',
        HOUSEHOLD_TIMEZONE: '{{householdTimezone}}',
        SETTINGS_PIN: '',
        OPENAI_API_KEY: '',
        OPENAI_MODEL: 'gpt-4o-mini',
        OPENAI_VISION_MODEL: 'gpt-4o',
        APP_PUBLIC_URL: '{{externalUrl}}',
      },
    },
    storage: {
      paths: ['uploads'],
    },
    updateNotes: [
      'Run node db/migrate.js after every deploy.',
      'Two systemd timers must be enabled: home-ops-reminders.timer (30min) and home-ops-tasks.timer (daily 5AM).',
      'OPENAI_API_KEY is optional — MagicMaintenance and photo analysis degrade gracefully without it.',
    ],
  },
  {
    id: 'home-drop',
    repoKey: 'homeDrop',
    name: 'Home Drop',
    icon: '📮',
    purpose: 'Publish a file or folder to a short, expiring link anyone on the home network can open.',
    repository: {
      url: 'https://github.com/eforbell/homeDrop.git',
      sshUrl: 'git@github.com:eforbell/homeDrop.git',
      defaultRef: 'main',
    },
    runtime: {
      kind: 'node',
      installCommand: 'npm ci --omit=dev',
      startCommand: 'node server.js',
      nodeEnv: 'production',
    },
    network: {
      preferredMountPath: '/drop/',
      preferredPort: 3012,
      upstreamBind: '127.0.0.1',
      // A publish is one multipart request for the whole folder: MAX_UPLOAD_MB (100) of files plus framing,
      // which the app allows up to 1 MiB over.
      clientMaxBodySize: '101M',
      health: {
        type: 'http',
        livenessPath: '/api/health',
        readinessPath: '/api/health',
      },
      notes: [
        'Viewing a share is open to anyone who can reach the host; publishing, listing and take-down need PUBLISH_TOKEN.',
        'Every share response but a PDF is CSP-sandboxed (opaque origin), isolating shared pages from the other apps on this host.',
      ],
    },
    // No database: shares and their metadata are files under storage.paths.
    database: {
      engine: 'none',
      bootstrap: 'none',
    },
    service: {
      name: 'home-drop',
      description: 'Home Drop App',
      envFile: '.env',
    },
    config: {
      env: {
        ...SOVEREIGN_FONT_ENV_TEMPLATE,
        PORT: '{{port}}',
        PUBLISH_TOKEN: '{{secret1}}',
        // Empty: links follow the host and mount path they were published from. Operator-supplied (kept on
        // reinstall) only to point links at a dedicated origin, e.g. a tailscale serve port.
        SHARE_BASE_URL: '',
        DEFAULT_EXPIRY_DAYS: '30',
        // Re-derived, not preserved: nginx's clientMaxBodySize above is fixed at 101M.
        MAX_UPLOAD_MB: '100',
      },
      preserveExistingKeys: ['DEFAULT_EXPIRY_DAYS'],
    },
    storage: {
      paths: ['shares'],
    },
    updateNotes: [
      'No migrations. Shares live in shares/ inside the checkout and are included in backups.',
      'Read the generated PUBLISH_TOKEN from the app .env once; replacing it with your own passphrase survives reinstalls.',
      'Executor hosts only: the legacy-sudo backup planner always runs pg_dump.',
    ],
  },
  {
    id: 'remind-me',
    repoKey: 'remindMe',
    name: 'Remind Me',
    icon: '⏰',
    purpose: 'Schedule a reminder for one or more people; each gets a brrr push on the quarter hour.',
    repository: {
      url: 'https://github.com/eforbell/remindMe.git',
      sshUrl: 'git@github.com:eforbell/remindMe.git',
      defaultRef: 'main',
    },
    runtime: {
      kind: 'node',
      installCommand: 'npm ci --omit=dev',
      startCommand: 'node server.js',
      nodeEnv: 'production',
      // Listens on the unix socket SOVEREIGN_LISTEN names (remindMe lib/listen.js), reachable only through nginx.
      listen: 'unix',
      // Reads SOVEREIGN_AUTH_MODE (lib/suite-identity.js): household members' roles replace its "who is using this phone" choice.
      identity: 'tailnet',
    },
    network: {
      preferredMountPath: '/remind/',
      preferredPort: 3013,
      upstreamBind: '127.0.0.1',
      health: {
        type: 'http',
        livenessPath: '/api/health',
        readinessPath: '/api/health',
      },
      notes: [
        'First-run household setup is handled in the browser when family_members is empty.',
        'All fetch() calls and asset refs are relative so nginx subpath mounting at /remind/ works.',
        '/api/health reports the dispatcher heartbeat (dispatcher.stale) as well as liveness.',
      ],
    },
    database: {
      engine: 'postgres',
      bootstrap: 'migrations',
      databaseName: 'remindme',
      databaseUser: 'remindme',
      migrationCommand: 'node db/migrate.js',
      seedPolicy: 'app-onboarding',
    },
    onboarding: {
      mode: 'browser',
      setupPath: '/setup',
      statusPath: '/api/bootstrap',
      readyWhen: 'household_initialized',
    },
    service: {
      name: 'remind-me',
      description: 'Remind Me App',
      envFile: '.env',
    },
    // Every minute, not every quarter hour: a failed push is retried within a minute. The web process also
    // dispatches every minute; both claim rows, so running the two never double-sends.
    timers: [
      {
        serviceName: 'remind-me-dispatch',
        description: 'Remind Me dispatcher',
        execStart: 'node scripts/dispatch.js',
        timerName: 'remind-me-dispatch.timer',
        onCalendar: '*:*:00',
      },
    ],
    config: {
      env: {
        ...SOVEREIGN_FONT_ENV_TEMPLATE,
        DATABASE_URL: '{{databaseUrl}}',
        PORT: '{{port}}',
        HOUSEHOLD_TIMEZONE: '{{householdTimezone}}',
        APP_PUBLIC_URL: '{{externalUrl}}',
        // brrr fetches the icon from outside the tailnet, so it lives on the public site.
        BRRR_ICON_URL: 'https://sovereignhome.org/images/apps/remind-me/icon-180.png',
        DELIVERY_GIVE_UP_HOURS: '12',
        RETENTION_DAYS: '180',
      },
      preserveExistingKeys: ['BRRR_ICON_URL', 'DELIVERY_GIVE_UP_HOURS', 'RETENTION_DAYS'],
    },
    storage: {
      paths: [],
    },
    updateNotes: [
      'Migrations also run at app start (advisory-locked); node db/migrate.js is safe to run any time.',
      'remind-me-dispatch.timer runs every minute. Pushes keep retrying for DELIVERY_GIVE_UP_HOURS after they were due.',
      'Per-person brrr secrets live in member_notification_channels and are set from the People page, not env.',
    ],
  },
  {
    id: 'home-watch',
    repoKey: 'homeWatch',
    name: 'Home Watch',
    icon: '📡',
    purpose: 'Is the internet getting out, and where does it break? A network monitor for the household and the operator.',
    repository: {
      url: 'https://github.com/eforbell/homeWatch.git',
      sshUrl: 'git@github.com:eforbell/homeWatch.git',
      defaultRef: 'main',
    },
    runtime: {
      kind: 'node',
      installCommand: 'npm ci --omit=dev',
      startCommand: 'node server.js',
      nodeEnv: 'production',
      // Listens on the unix socket SOVEREIGN_LISTEN names (homeWatch server.js), reachable only through nginx.
      listen: 'unix',
      // Reads SOVEREIGN_AUTH_MODE (homeWatch lib/suite-identity.js): in tailnet mode every household member with
      // access reads (it keeps no people of its own to link), and only parents write.
      identity: 'tailnet',
    },
    // The ICMP sender is a stdlib Python script; tracepath finds the ISP's first hop; ip reads the default
    // route (gateway and route changes). Pings need no
    // capability: the kernel's unprivileged ICMP sockets, which net.ipv4.ping_group_range must allow for the
    // app's group (systemd's default range allows every group). Without it the sender exits at once with
    // "cannot open an ICMP socket" and /api/health reports the collector down.
    systemPackages: ['python3', 'iputils-tracepath', 'iproute2'],
    network: {
      preferredMountPath: '/watch/',
      preferredPort: 3014,
      upstreamBind: '127.0.0.1',
      health: {
        type: 'http',
        livenessPath: '/api/health',
        readinessPath: '/api/health',
      },
      notes: [
        '/api/health is healthy while the collector runs, whatever the WAN is doing: the monitor must stay up during the outage it measures.',
        'Pings use unprivileged ICMP sockets: net.ipv4.ping_group_range must include the app user\'s group (systemd\'s default includes every group; containers may not). If it does not, the service log says "cannot open an ICMP socket" and /api/health stays 503.',
        'All fetch() calls and asset refs are relative so nginx subpath mounting at /watch/ works.',
      ],
    },
    // No database: raw samples (raw/, 30 days) and the live working set (live/) are files in the checkout,
    // git-ignored and unlisted; history/ holds the app's own published snapshots and is the only path backed up.
    database: {
      engine: 'none',
      bootstrap: 'none',
    },
    service: {
      name: 'home-watch',
      description: 'Home Watch App',
      envFile: '.env',
    },
    config: {
      env: {
        ...SOVEREIGN_FONT_ENV_TEMPLATE,
        PORT: '{{port}}',
        HOUSEHOLD_TIMEZONE: '{{householdTimezone}}',
        APP_PUBLIC_URL: '{{externalUrl}}',
        // Operator-tunable, kept on reinstall: retention, the probe targets and the first-hop override.
        RAW_RETENTION_DAYS: '30',
        MINUTE_RETENTION_DAYS: '90',
        LAN_GATEWAY: 'auto',
        INTERNET_TARGETS: '1.1.1.1,8.8.8.8,9.9.9.9',
        FIRST_HOP_PIN: '',
      },
      preserveExistingKeys: ['RAW_RETENTION_DAYS', 'MINUTE_RETENTION_DAYS', 'LAN_GATEWAY', 'INTERNET_TARGETS', 'FIRST_HOP_PIN'],
    },
    storage: {
      paths: ['history'],
    },
    updateNotes: [
      'No migrations. raw/ and live/ are git-ignored in the checkout and survive updates (fast-forward only); history/ is backed up.',
      'A restore of history/ is detected on the next start and rebuilt from raw/ (homeWatch lib/publish.js).',
    ],
  },
  {
    id: 'my-stash',
    repoKey: 'myStash',
    name: 'MyStash',
    icon: '📥',
    purpose: 'Share links and notes from your phone into your own private stash, then follow through: what needs you now, and what has gone stale.',
    repository: {
      url: 'https://github.com/eforbell/myStash.git',
      sshUrl: 'git@github.com:eforbell/myStash.git',
      defaultRef: 'main',
    },
    runtime: {
      kind: 'node',
      installCommand: 'npm ci --omit=dev',
      startCommand: 'node server.js',
      nodeEnv: 'production',
      // Listens on the unix socket SOVEREIGN_LISTEN names (myStash lib/listen.js), reachable only through nginx.
      listen: 'unix',
      // Reads SOVEREIGN_AUTH_MODE (myStash lib/suite-identity.js): in tailnet mode each household member with access
      // gets their own private stash. POST /api/intake is a token route: the app answers it by its stash token
      // alone, before the household gate (a Shortcut or the stash CLI sends no browser origin).
      identity: 'tailnet',
    },
    network: {
      preferredMountPath: '/stash/',
      // Sensitive app (Feature-10 D4): its own hostname, svc:<instance>-<mount name>. A stash holds members'
      // private links, notes and (later) PDFs.
      dedicatedHostname: true,
      preferredPort: 3015,
      upstreamBind: '127.0.0.1',
      // No clientMaxBodySize yet: the app takes links and text only (64 KiB). File uploads, a 30M cap and
      // poppler-utils arrive together with myStash slice 9 (docs/plan.md, "Home Base").
      health: {
        type: 'http',
        livenessPath: '/api/health',
        readinessPath: '/api/health',
      },
      notes: [
        'POST /api/intake is answered by the stash token alone (Authorization: Bearer ms1_…), so a Shortcut on a member\'s phone or a tagged device can stash; every other route needs a household member.',
        'All fetch() calls and asset refs are relative so nginx subpath mounting at /stash/ works.',
      ],
    },
    // No database: each member's stash is one file, live/members/<id>/stash.json, committed atomically. live/ is
    // git-ignored in the checkout; history/ holds the app's own published snapshots (myStash lib/publish.js) and is
    // the only path backed up.
    database: {
      engine: 'none',
      bootstrap: 'none',
    },
    service: {
      name: 'my-stash',
      description: 'MyStash App',
      envFile: '.env',
    },
    config: {
      env: {
        ...SOVEREIGN_FONT_ENV_TEMPLATE,
        PORT: '{{port}}',
        HOUSEHOLD_TIMEZONE: '{{householdTimezone}}',
        APP_PUBLIC_URL: '{{externalUrl}}',
      },
      preserveExistingKeys: [],
    },
    storage: {
      paths: ['history'],
    },
    updateNotes: [
      'No migrations. live/ is git-ignored in the checkout and survives updates (fast-forward only).',
      'The app publishes snapshots of every stash into history/ (at start, 15 minutes after a change, at once when a token changes, hourly when changed); backups hold the latest one. A change made after it is published is not in that backup.',
      'A restore of history/ is detected on the next start (myStash lib/publish.js): every stash comes back from the snapshot and every stash token is cleared, so members set up their Shortcut again.',
      'Leave MY_STASH_DATA unset: the stash must stay in the checkout, where history/ is backed up.',
    ],
  },
];

function getCatalog() {
  return catalog.slice();
}

function getAppById(id) {
  return catalog.find((entry) => entry.id === id) || null;
}

// Every port an app binds: the main service plus sidecar ports reserved in the catalog.
function catalogPorts(app) {
  return [app?.network?.preferredPort, ...(app?.sidecars || []).map((sidecar) => sidecar.port)].filter((port) => port != null);
}

module.exports = {
  catalog,
  getCatalog,
  getAppById,
  catalogPorts,
};
