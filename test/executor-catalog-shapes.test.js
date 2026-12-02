const test = require('node:test');
const assert = require('node:assert/strict');
const { createBaseHandlers, renderManagedFile, renderAppEnvFile } = require('../executor/handlers');
const { isApprovedBinary } = require('../executor/spawn');
const { createFakeFs } = require('./fixtures/fake-fs');
const { SHARED_IDENTITY, ownIdentity, users } = require('./fixtures/users');
const { appLayout } = require('../src/operations/app-layout');
const { getAppById } = require('../src/catalog');
const { buildAppInstallPlan } = require('../src/operations/compilers/install');
const { validateOperationPolicy } = require('../src/operations/policy');
const env = require('../src/operations/env');
const { compileAction, generateSecretBindings } = require('../executor/actions');

// Catalog shapes beyond the first two apps: Python runtimes, in-checkout storage, reserved sidecar
// ports, sidecars published through nginx, mount-path-preserving proxying, schema-file bootstrap,
// and the household timezone on every process unit.

const getLayout = (id) => appLayout(getAppById(id));
const HELM = getLayout('helm');
const BITCOIN = appLayout(getAppById('bitcoin-accounting'));
const BUGS = appLayout(getAppById('bug-base'));
const PULSE = appLayout(getAppById('family-pulse'));
const HELP = appLayout(getAppById('family-help'));
const SOVEREIGN = { uid: 1001, gid: 1002 };
const HELM_ROOT = '/opt/sovereign-home/apps/helm';
const SITE = { hostname: 'homebase', domain: 'tailnet', householdTimezone: 'America/New_York' };

function base(type, fields = {}) {
  return { id: 'test-op', type, title: 'test', risk: 'write', timeoutMs: 1000, dependsOn: [], preconditions: [], secretRefs: [], ...fields };
}
// Rendered for a fresh install: a sensitive app runs as its own user (SID-002), the rest as sovereign.
const identityOf = (layout) => (layout.identity.own ? ownIdentity(layout.identity.user, layout.app.id) : SHARED_IDENTITY);
function unit(layout, template, name, timezone = 'America/New_York') {
  return renderManagedFile(base('filesystem.write-managed-file', { purpose: 'systemd-unit', template, unit: name, ...(timezone ? { timezone } : {}) }), { layout, identity: identityOf(layout) }).content;
}
const snippet = (layout) => renderManagedFile(base('filesystem.write-managed-file', { purpose: 'nginx-snippet', template: 'app-nginx-v1' }), { layout, identity: identityOf(layout) }).content;

test('process units run in the household timezone; timer units carry no environment', () => {
  const service = unit(getLayout('family-dinner'), 'app-service-v1', 'family-dinner.service', 'America/Chicago');
  assert.match(service, /^Environment=TZ=America\/Chicago$/m);
  assert.throws(() => unit(getLayout('family-dinner'), 'app-service-v1', 'family-dinner.service', null), /timezone/);
  assert.throws(() => unit(getLayout('family-dinner'), 'app-service-v1', 'family-dinner.service', 'UTC\nExecStartPre=/bin/sh'), /timezone/);
  assert.doesNotMatch(unit(HELM, 'app-timer-v1', 'helm-sync.timer', null), /Environment=/);
});


test('helm: venv argv under the checkout, PYTHONUNBUFFERED from the unit, schedules carried over exactly', () => {
  const service = unit(HELM, 'app-service-v1', 'helm-web.service');
  // helm-web reads SOVEREIGN_LISTEN from the .env and binds the socket itself (SID-002).
  assert.match(service, /^ExecStart=\/opt\/sovereign-home\/apps\/helm\/\.venv\/bin\/helm-web$/m);
  assert.match(service, /^Environment=PYTHONUNBUFFERED=1$/m);
  assert.match(service, /^UMask=0077$/m);
  assert.doesNotMatch(service, /EnvironmentFile=/);
  assert.match(unit(HELM, 'app-timer-service-v1', 'helm-token-refresh.service'), /^ExecStart=\/opt\/sovereign-home\/apps\/helm\/\.venv\/bin\/helm refresh-token$/m);
  assert.match(unit(HELM, 'app-timer-v1', 'helm-sync.timer', null), /^OnCalendar=Mon\.\.Fri 08:00 America\/New_York$/m);
  assert.match(unit(HELM, 'app-timer-v1', 'helm-monitor.timer', null), /^Persistent=false$/m);
  assert.deepEqual(HELM.migrationArgv, [`${HELM_ROOT}/.venv/bin/python`, 'migrations/run_migration.py']);
  assert.deepEqual(HELM.packages, ['python3', 'python3-venv']);
  // Node units never get the Python setting.
  assert.doesNotMatch(unit(getLayout('family-dinner'), 'app-service-v1', 'family-dinner.service'), /PYTHONUNBUFFERED/);
});

test('mount-path-preserving apps proxy without a URI; others strip the mount path', () => {
  assert.match(snippet(HELM), /^ {4}proxy_pass http:\/\/unix:\/run\/sovereign-apps\/helm\/app\.sock;$/m);
  assert.match(snippet(BITCOIN), /^ {4}proxy_pass http:\/\/unix:\/run\/sovereign-apps\/bitcoin-accounting\/app\.sock;$/m);
  assert.match(snippet(PULSE), /^ {4}proxy_pass http:\/\/unix:\/run\/sovereign-apps\/family-pulse\/app\.sock:\/;$/m);
});

test('bug-base publishes its MCP sidecar at its reserved port under the app mount path, like legacy', () => {
  const content = snippet(BUGS);
  assert.match(content, /location \/bugs\/ \{\n {4}client_max_body_size 12M;\n {4}proxy_pass http:\/\/127\.0\.0\.1:3005\/;/);
  assert.match(content, /location = \/bugs\/mcp \{\n {4}return 301 \/bugs\/mcp\/;/);
  assert.match(content, /location \/bugs\/mcp\/ \{\n {4}proxy_pass http:\/\/127\.0\.0\.1:3006\/mcp\/;/);
  assert.match(content, /X-Forwarded-Prefix \/bugs\/mcp;/);
  // Same upstreams erebor's legacy snippets serve today.
  const { buildInstallPlan } = require('../src/services/install-planner');
  const legacy = buildInstallPlan({ appId: 'bug-base', state: { installations: {} }, options: {}, config: { port: 3080, serviceUser: 'sovereign', baseInstallDir: '/tmp/none', defaultHostname: 'homebase', defaultDomain: 'tailnet' } });
  assert.match(legacy.files['bug-base-mcp.nginx.conf'], /proxy_pass http:\/\/127\.0\.0\.1:3006\/mcp\/;/);
});

test('reserved sidecar ports reach the env; bitcoin-accounting gets its PG* wiring from the password', () => {
  const pulse = env.parseDotEnv(renderAppEnvFile({ layout: PULSE, password: 'pulse-password', site: SITE, fsImpl: createFakeFs() }));
  assert.equal(pulse.MCP_PORT, '3004');
  const bitcoin = env.parseDotEnv(renderAppEnvFile({ layout: BITCOIN, password: 'btc-password', site: SITE, fsImpl: createFakeFs() }));
  assert.deepEqual([bitcoin.PGUSER, bitcoin.PGPASSWORD, bitcoin.PGDATABASE, bitcoin.DB_BACKEND], ['bitcoin_accountant', 'btc-password', 'bitcoin_accounting', 'postgres']);
  assert.equal(bitcoin.BITCOIN_ACCOUNTING_WEB_BASE_PATH, '/bitcoin-accounting');
  assert.equal('NODE_ENV' in bitcoin, false);
  const helm = env.parseDotEnv(renderAppEnvFile({ layout: HELM, password: 'helm-password', site: SITE, fsImpl: createFakeFs() }));
  assert.equal(helm.HELM_DATABASE_URL, 'postgresql://helm:helm-password@127.0.0.1:5432/helm');
  assert.equal(helm.HELM_WEB_BASE_PATH, '/helm');
});

test('in-checkout storage is created after the clone, as sovereign, 0700, and never through a symlink', async () => {
  const plan = buildAppInstallPlan({ appId: 'helm' });
  const ids = plan.operations.map((operation) => operation.id);
  assert.ok(ids.indexOf('sync-repository') < ids.indexOf('ensure-storage-1'), 'git clones only into an empty directory');
  assert.equal(ids.includes('ensure-storage-root'), false);
  assert.equal(plan.operations.find((operation) => operation.id === 'ensure-storage-1').purpose, 'app-checkout-storage');

  const fsImpl = createFakeFs({ [HELM_ROOT]: { kind: 'dir', uid: 1001 } });
  const identities = [];
  const asUser = (user, fn) => { identities.push(user); return fn(); };
  const handlers = createBaseHandlers({ fsImpl, lookupUser: users(), asUser });
  await handlers['filesystem.ensure-directory'](base('filesystem.ensure-directory', { purpose: 'app-checkout-storage', subpath: '.secrets' }), { layout: HELM });
  assert.equal(fsImpl.entries.get(`${HELM_ROOT}/.secrets`).mode, 0o700);
  assert.deepEqual(identities.map(({ uid, gid }) => ({ uid, gid })), [SOVEREIGN], 'a Helm install from before SID-002 still runs as sovereign');
  // Re-running is a no-op that re-asserts the mode.
  await handlers['filesystem.ensure-directory'](base('filesystem.ensure-directory', { purpose: 'app-checkout-storage', subpath: '.secrets' }), { layout: HELM });

  const planted = createFakeFs({ [HELM_ROOT]: { kind: 'dir', uid: 1001 }, [`${HELM_ROOT}/.secrets`]: { kind: 'link', target: '/etc' } });
  const plantedHandlers = createBaseHandlers({ fsImpl: planted, lookupUser: users(), asUser });
  await assert.rejects(() => plantedHandlers['filesystem.ensure-directory'](base('filesystem.ensure-directory', { purpose: 'app-checkout-storage', subpath: '.secrets' }), { layout: HELM }), /not a real directory/);
  await assert.rejects(() => handlers['filesystem.ensure-directory'](base('filesystem.ensure-directory', { purpose: 'app-checkout-storage', subpath: 'uploads' }), { layout: HELM }), (error) => error.code === 'POLICY_DENIED');
  await assert.rejects(() => handlers['filesystem.ensure-directory'](base('filesystem.ensure-directory', { purpose: 'app-checkout-storage', subpath: 'uploads' }), { layout: getLayout('home-source') }), (error) => error.code === 'POLICY_DENIED');
});

test('backups archive in-checkout storage under the legacy archive names', async () => {
  const { createLifecycleHandlers } = require('../executor/lifecycle-handlers');
  const calls = [];
  const fsImpl = createFakeFs({ '/var/lib/sovereign-home/backups': { kind: 'dir' }, [`${HELP.checkout}/uploads`]: { kind: 'dir', uid: 1001 }, [`${HELP.checkout}/.env`]: 'DATABASE_URL=postgresql://familyhelp:pw-12345678@127.0.0.1:5432/familyhelp\n' });
  const handlers = createLifecycleHandlers({ fsImpl, lookupUser: users(), asUser: (user, fn) => fn(), run: async (input) => { calls.push(input); return { stdout: '' }; }, now: () => new Date('2026-09-25T00:00:00Z') });
  const result = await handlers['backup.create'](base('backup.create', { archiveName: '20260925T000000Z' }), { layout: HELP });
  assert.match(result, /uploads\.tgz/);
  const tar = calls.find((call) => call.binary === '/usr/bin/tar');
  assert.deepEqual(tar.args, ['-C', HELP.checkout, '-czf', '/var/lib/sovereign-home/backups/family-help/20260925T000000Z/uploads.tgz', 'uploads']);
  assert.equal(tar.uid, 1001);
});

test('ensure-venv builds a venv once per interpreter and rebuilds it after a Python upgrade', async () => {
  const run = (version) => {
    const calls = [];
    // The system python3 reports its version; the venv's python reports an already-safe pip.
    return { calls, fn: async (input) => { calls.push(input); return { stdout: input.args[0] === '-c' ? `${input.binary === '/usr/bin/python3' ? version : '26.2.2'}\n` : '' }; } };
  };
  const task = base('runtime.run-app-task', { task: 'ensure-venv' });
  const fresh = createFakeFs({ [HELM_ROOT]: { kind: 'dir', uid: 1001 } });
  const first = run('3.12.3');
  await createBaseHandlers({ fsImpl: fresh, lookupUser: users(), asUser: (user, fn) => fn(), run: first.fn })['runtime.run-app-task'](task, { layout: HELM });
  assert.deepEqual(first.calls.map((call) => [call.binary, call.args, call.uid, call.cwd]), [
    ['/usr/bin/python3', ['-c', 'import sys; print("%d.%d.%d" % sys.version_info[:3])'], 1001, HELM_ROOT],
    ['/usr/bin/python3', ['-m', 'venv', '.venv'], 1001, HELM_ROOT],
  ]);

  const built = { [HELM_ROOT]: { kind: 'dir', uid: 1001 }, [`${HELM_ROOT}/.venv/pyvenv.cfg`]: 'home = /usr/bin\nversion = 3.12.3\n', [`${HELM_ROOT}/.venv/bin/python`]: { kind: 'link', target: '/usr/bin/python3' } };
  const same = run('3.12.3');
  const kept = await createBaseHandlers({ fsImpl: createFakeFs(built), lookupUser: users(), asUser: (user, fn) => fn(), run: same.fn })['runtime.run-app-task'](task, { layout: HELM });
  assert.match(kept, /ready/);
  assert.equal(same.calls.length, 1);

  // A patch upgrade keeps the venv: its bin/python links to /usr/bin/python3.
  const patched = run('3.12.9');
  assert.match(await createBaseHandlers({ fsImpl: createFakeFs(built), lookupUser: users(), asUser: (user, fn) => fn(), run: patched.fn })['runtime.run-app-task'](task, { layout: HELM }), /ready/);
  assert.equal(patched.calls.length, 1);

  // A minor upgrade rebuilds beside the old venv and swaps; the old one is removed only on success.
  const upgradedFs = createFakeFs(built);
  const upgraded = run('3.13.1');
  const rebuilt = await createBaseHandlers({ fsImpl: upgradedFs, lookupUser: users(), asUser: (user, fn) => fn(), run: upgraded.fn })['runtime.run-app-task'](task, { layout: HELM });
  assert.deepEqual(upgraded.calls.map((call) => [call.binary.split('/').pop(), ...call.args.slice(0, 3)]), [['python3', '-c', 'import sys; print("%d.%d.%d" % sys.version_info[:3])'], ['python3', '-m', 'venv', '.venv'], ['python', '-c', 'import importlib.metadata as m; print(m.version("pip"))'], ['python', '-m', 'pip', 'install'], ['python', '-m', 'pip', 'install']]);
  assert.match(rebuilt, /rebuilt virtualenv for Python 3\.13\.1 \(was 3\.12\.3\)/);
  assert.equal(upgradedFs.existsSync(`${HELM_ROOT}/.venv.previous`), false);

  // If pip fails (PyPI down), the previous venv comes back and the task fails.
  const rollbackFs = createFakeFs(built);
  const failingPip = async (input) => {
    if (input.args[0] === '-c') return { stdout: '3.13.1\n' };
    if (input.args.includes('pip')) throw Object.assign(new Error('pip: connection timed out'), { code: 'OPERATION_FAILED' });
    return { stdout: '' };
  };
  await assert.rejects(() => createBaseHandlers({ fsImpl: rollbackFs, lookupUser: users(), asUser: (user, fn) => fn(), run: failingPip })['runtime.run-app-task'](task, { layout: HELM }), /connection timed out/);
  assert.equal(rollbackFs.readFileSync(`${HELM_ROOT}/.venv/pyvenv.cfg`), 'home = /usr/bin\nversion = 3.12.3\n', 'the running app keeps its packages');
  assert.equal(rollbackFs.existsSync(`${HELM_ROOT}/.venv.previous`), false);
  await assert.rejects(() => createBaseHandlers({ fsImpl: fresh, lookupUser: users(), run: first.fn })['runtime.run-app-task'](task, { layout: getLayout('family-dinner') }), (error) => error.code === 'POLICY_DENIED');
});

const PIP_PROBE = [`${HELM_ROOT}/.venv/bin/python`, '-c', 'import importlib.metadata as m; print(m.version("pip"))'];

test('a pip below its security floor is replaced from the hash-pinned wheel before any download', async () => {
  const { FLOORS } = require('../src/operations/security-floors');
  const floor = FLOORS.find((entry) => entry.name === 'pip');
  const pip = [`${HELM_ROOT}/.venv/bin/python`, '-m', 'pip', 'install', '--disable-pip-version-check', '--no-input', '--progress-bar', 'off', '--timeout', '30', '--retries', '2'];
  const pinned = `pip @ ${floor.bootstrap.url}#sha256=${floor.bootstrap.sha256}`;
  assert.match(floor.bootstrap.url, /^https:\/\/files\.pythonhosted\.org\/.+\/pip-26\.2\.2-py3-none-any\.whl$/);
  assert.match(floor.bootstrap.sha256, /^[a-f0-9]{64}$/);
  const scenario = (versions) => {
    const calls = [];
    const queue = [...versions];
    const handlers = createBaseHandlers({ fsImpl: createFakeFs({ [HELM_ROOT]: { kind: 'dir', uid: 1001 } }), lookupUser: users(), run: async (input) => {
      calls.push(input);
      if (input.args[0] === '-c') {
        const next = queue.shift();
        if (next === null) throw Object.assign(new Error('No module named pip'), { code: 'OPERATION_FAILED' });
        return { stdout: `${next}\n` };
      }
      return { stdout: '' };
    } });
    return { calls, run: () => handlers['runtime.run-app-task'](base('runtime.run-app-task', { task: 'install-dependencies' }), { layout: HELM }) };
  };

  // erebor's case: pip 26.2.1 in the venv. The pinned wheel goes first, then the lockfile.
  const old = scenario(['26.2.1', '26.2.2']);
  const output = await old.run();
  assert.deepEqual(old.calls.map((call) => [call.binary, ...call.args]), [PIP_PROBE, [...pip, '--no-deps', '--upgrade', pinned], PIP_PROBE, [...pip, '-r', 'requirements.lock'], [...pip, '--no-deps', '-e', '.']]);
  assert.match(output, /upgraded pip 26\.2\.1 -> 26\.2\.2 from the hash-pinned wheel[^\n]*$/, 'the summary is the last line, so the output cap never drops it');
  assert.ok(old.calls.every((call) => call.uid === 1001), 'as sovereign, never root');

  // A long lockfile install (helm's is ~80 packages) cannot push the summary out of the capped output.
  const noisyQueue = ['26.2.1', '26.2.2'];
  const noisy = createBaseHandlers({ fsImpl: createFakeFs({ [HELM_ROOT]: { kind: 'dir', uid: 1001 } }), lookupUser: users(), run: async (input) => (
    input.args[0] === '-c' ? { stdout: `${noisyQueue.shift()}\n` } : { stdout: input.args.includes('-r') ? 'Requirement already satisfied: x\n'.repeat(2000) : 'Successfully installed pip-26.2.2' }
  ) });
  const long = await noisy['runtime.run-app-task'](base('runtime.run-app-task', { task: 'install-dependencies' }), { layout: HELM });
  assert.ok(long.length <= 8 * 1024);
  assert.match(long, /upgraded pip 26\.2\.1 -> 26\.2\.2[^\n]*$/);

  // A venv without pip gets one offline from ensurepip, which is then replaced the same way.
  const missing = scenario([null, '24.0', '26.2.2']);
  await missing.run();
  assert.deepEqual(missing.calls.slice(0, 4).map((call) => call.args.slice(0, 3)), [PIP_PROBE.slice(1), ['-m', 'ensurepip', '--upgrade'], PIP_PROBE.slice(1), ['-m', 'pip', 'install']]);

  // If the upgrade does not take, nothing is downloaded through the old pip.
  const stuck = scenario(['26.2.1', '26.2.1']);
  await assert.rejects(() => stuck.run(), /pip is still 26\.2\.1 after installing the pinned pip 26\.2\.2 wheel/);
  assert.ok(!stuck.calls.some((call) => call.args.includes('-r')), 'the lockfile is never installed by a pip below its floor');
});

test('Python dependencies install from the lockfile, then the checkout, as sovereign with fixed argv', async () => {
  for (const layout of [HELM, BITCOIN]) {
    const calls = [];
    const root = layout.checkout;
    const handlers = createBaseHandlers({ fsImpl: createFakeFs({ [root]: { kind: 'dir', uid: 1001 } }), lookupUser: users(), run: async (input) => { calls.push(input); return { stdout: input.args[0] === '-c' ? '26.2.2\n' : '' }; } });
    await handlers['runtime.run-app-task'](base('runtime.run-app-task', { task: 'install-dependencies' }), { layout });
    const python = `${root}/.venv/bin/python`;
    const pip = [python, '-m', 'pip', 'install', '--disable-pip-version-check', '--no-input', '--progress-bar', 'off', '--timeout', '30', '--retries', '2'];
    assert.deepEqual(calls.map((call) => [call.binary, ...call.args]), [[python, ...PIP_PROBE.slice(1)], [...pip, '-r', 'requirements.lock'], [...pip, '--no-deps', '-e', '.']], 'a pip already at its floor is left alone');
    assert.ok(calls.every((call) => call.uid === 1001 && call.cwd === root && !('NODE_ENV' in call.env)));
    if (layout === HELM) {
      await handlers['runtime.run-app-task'](base('runtime.run-app-task', { task: 'migrate' }), { layout });
      assert.deepEqual([calls.at(-1).binary, calls.at(-1).args], [python, ['migrations/run_migration.py']]);
    }
  }
});

test('schema-file bootstrap runs once, as the app role, only on an empty database', async () => {
  const root = BITCOIN.checkout;
  const fsImpl = () => createFakeFs({ [root]: { kind: 'dir', uid: 1001 }, [`${root}/.env`]: 'DB_BACKEND=postgres\nPGUSER=bitcoin_accountant\nPGPASSWORD=btc-pass-1234\nPGDATABASE=bitcoin_accounting\n' });
  const task = base('runtime.run-app-task', { task: 'bootstrap-schema' });
  const attempt = async (objects) => {
    const calls = [];
    const result = await createBaseHandlers({ fsImpl: fsImpl(), lookupUser: users(), asUser: (user, fn) => fn(), run: async (input) => { calls.push(input); return { stdout: input.args.includes('-tA') ? `${objects}\n` : '' }; } })['runtime.run-app-task'](task, { layout: BITCOIN });
    return { calls, result };
  };
  const empty = await attempt(0);
  assert.deepEqual(empty.calls[0].args.slice(0, 6), ['-X', '--no-password', '-v', 'ON_ERROR_STOP=1', '-tA', '-c']);
  assert.deepEqual(empty.calls[1].args, ['-X', '--no-password', '-v', 'ON_ERROR_STOP=1', '-1', '-q', '-f', 'src/sql/tables.sql']);
  for (const call of empty.calls) {
    assert.equal(call.binary, '/usr/bin/psql');
    assert.equal(call.uid, 1001);
    assert.deepEqual([call.env.PGUSER, call.env.PGDATABASE, call.env.PGPASSWORD], ['bitcoin_accountant', 'bitcoin_accounting', 'btc-pass-1234']);
    assert.deepEqual(call.secrets, ['btc-pass-1234']);
  }
  const populated = await attempt(7);
  assert.equal(populated.calls.length, 1);
  assert.match(populated.result, /already has 7 objects/);
});

test('app interpreters and venv tools may run only as a non-root identity', () => {
  assert.equal(isApprovedBinary('/usr/bin/python3', 1001, 1002), true);
  assert.equal(isApprovedBinary('/usr/bin/python3', 0, 0), false);
  assert.equal(isApprovedBinary('/usr/bin/python3', 1001, 0), false);
  assert.equal(isApprovedBinary(`${HELM_ROOT}/.venv/bin/python`, 1001, 1002), true);
  assert.equal(isApprovedBinary(`${HELM_ROOT}/.venv/bin/python`, 0, 0), false);
  assert.equal(isApprovedBinary(`${HELM_ROOT}/.venv/bin/../../../../bin/sh`, 1001, 1002), false);
  assert.equal(isApprovedBinary('/opt/sovereign-home/apps/helm/node_modules/.bin/x', 1001, 1002), false);
  assert.equal(isApprovedBinary('/usr/bin/git', 0, 0), true);
});

test('policy binds unit timezones to the site, storage purposes to the layout, and Python-only tasks', () => {
  const plan = () => JSON.parse(JSON.stringify(buildAppInstallPlan({ appId: 'helm' })));
  const denied = (mutate) => { const next = plan(); mutate(next); assert.throws(() => validateOperationPolicy(next), (error) => error.code === 'POLICY_DENIED' || error.code === 'INVALID_REQUEST' || /schema/i.test(error.message)); };
  validateOperationPolicy(plan());
  denied((next) => { next.operations.find((op) => op.template === 'app-service-v1').timezone = 'Europe/Paris'; });
  denied((next) => { delete next.operations.find((op) => op.template === 'app-service-v1').timezone; });
  denied((next) => { next.operations.find((op) => op.template === 'app-timer-v1').timezone = 'America/New_York'; });
  denied((next) => { next.operations.find((op) => op.purpose === 'app-checkout-storage').purpose = 'app-storage'; });
  denied((next) => { next.operations.find((op) => op.purpose === 'app-checkout-storage').subpath = 'uploads'; });
  const dinner = JSON.parse(JSON.stringify(buildAppInstallPlan({ appId: 'family-dinner' })));
  dinner.operations.find((op) => op.id === 'install-runtime').task = 'ensure-venv';
  assert.throws(() => validateOperationPolicy(dinner), (error) => error.code === 'POLICY_DENIED');
  const noSchema = JSON.parse(JSON.stringify(buildAppInstallPlan({ appId: 'helm' })));
  noSchema.operations.find((op) => op.id === 'install-runtime').task = 'bootstrap-schema';
  assert.throws(() => validateOperationPolicy(noSchema), (error) => error.code === 'POLICY_DENIED');
});

test("a sensitive app's install creates its own identity and home first; shared apps and other names are refused (SID-002)", () => {
  const helm = () => JSON.parse(JSON.stringify(buildAppInstallPlan({ appId: 'helm' })));
  const ids = helm().operations.map((op) => op.id);
  assert.deepEqual(ids.slice(ids.indexOf('ensure-sovereign-home'), ids.indexOf('ensure-sovereign-home') + 4), ['ensure-sovereign-home', 'ensure-app-user', 'ensure-app-home', 'ensure-install-root']);
  assert.equal(helm().operations.find((op) => op.id === 'ensure-app-user').user, 'sovereign-helm');
  validateOperationPolicy(helm());
  const denied = (plan, mutate) => { mutate(plan); assert.throws(() => validateOperationPolicy(plan), (error) => error.code === 'POLICY_DENIED' || /schema/i.test(error.message)); };
  denied(helm(), (next) => { next.operations.find((op) => op.id === 'ensure-app-user').user = 'sovereign'; });
  denied(helm(), (next) => { next.operations.find((op) => op.id === 'ensure-app-user').user = 'sovereign-pulse'; });
  denied(helm(), (next) => { next.operations.find((op) => op.id === 'ensure-app-user').user = 'root'; });
  const dinner = () => JSON.parse(JSON.stringify(buildAppInstallPlan({ appId: 'family-dinner' })));
  assert.equal(dinner().operations.some((op) => op.type === 'identity.ensure-user' || op.purpose === 'app-home'), false);
  denied(dinner(), (next) => { next.operations.splice(3, 0, { ...next.operations[2], id: 'sneak', purpose: 'app-home' }); });
  denied(dinner(), (next) => { next.operations.splice(3, 0, { ...next.operations[2], id: 'sneak', type: 'identity.ensure-user', user: 'sovereign-dinner', purpose: undefined }); });
});

test('files read inside sovereign directories refuse symlinks, non-files, and oversized content', () => {
  const { readSmallFileNoFollow } = require('../executor/handlers');
  const fsImpl = createFakeFs({ '/app/.env': 'A=1\n', '/app/link': { kind: 'link', target: '/etc/shadow' }, '/app/dir': { kind: 'dir' }, '/app/big': 'x'.repeat(5000) });
  assert.equal(readSmallFileNoFollow(fsImpl, '/app/.env'), 'A=1\n');
  assert.equal(readSmallFileNoFollow(fsImpl, '/app/link'), null);
  assert.equal(readSmallFileNoFollow(fsImpl, '/app/dir'), null);
  assert.equal(readSmallFileNoFollow(fsImpl, '/app/missing'), null);
  assert.throws(() => readSmallFileNoFollow(fsImpl, '/app/big', 4096), (error) => error.code === 'POLICY_DENIED');
});

test('root-managed storage purposes are refused for apps whose storage lives in the checkout', async () => {
  const handlers = createBaseHandlers({ fsImpl: createFakeFs({ [HELM_ROOT]: { kind: 'dir', uid: 1001 } }), lookupUser: users() });
  for (const fields of [{ purpose: 'app-storage-root' }, { purpose: 'app-storage', subpath: '.secrets' }]) {
    await assert.rejects(() => handlers['filesystem.ensure-directory'](base('filesystem.ensure-directory', fields), { layout: HELM }), /keeps its storage in the checkout/);
  }
});

test('app tasks re-check the checkout before every spawn, and refuse unexpected probe output', async () => {
  const fsImpl = createFakeFs({ [HELM_ROOT]: { kind: 'dir', uid: 1001 } });
  let spawns = 0;
  const run = async () => {
    spawns += 1;
    // After the first pip call, sovereign swaps the checkout for a symlink.
    fsImpl.entries.set(HELM_ROOT, { kind: 'link', target: '/root', uid: 1001, gid: 1002, mode: 0o777 });
    return { stdout: '' };
  };
  const handlers = createBaseHandlers({ fsImpl, lookupUser: users(), run });
  await assert.rejects(() => handlers['runtime.run-app-task'](base('runtime.run-app-task', { task: 'install-dependencies' }), { layout: HELM }), /not a directory owned by sovereign|not a real directory/);
  assert.equal(spawns, 1);
  const noisy = createBaseHandlers({ fsImpl: createFakeFs({ [HELM_ROOT]: { kind: 'dir', uid: 1001 } }), lookupUser: users(), asUser: (user, fn) => fn(), run: async () => ({ stdout: 'x'.repeat(70000) }) });
  await assert.rejects(() => noisy['runtime.run-app-task'](base('runtime.run-app-task', { task: 'ensure-venv' }), { layout: HELM }), /system Python version/);
});

test('supported hosts: Ubuntu 22.04+, Debian 12+, and derivatives by their base codename', () => {
  const { hostSupport } = require('../src/operations/host-support');
  const os = (fields) => Object.entries(fields).map(([key, value]) => `${key}="${value}"`).join('\n');
  // numenor: Linux Mint 21.3 on Ubuntu 22.04 (jammy).
  assert.deepEqual(hostSupport(os({ ID: 'linuxmint', ID_LIKE: 'ubuntu debian', VERSION_ID: '21.3', UBUNTU_CODENAME: 'jammy', PRETTY_NAME: 'Linux Mint 21.3' })), { supported: true, base: 'ubuntu 22.04', name: 'Linux Mint 21.3' });
  assert.equal(hostSupport(os({ ID: 'ubuntu', VERSION_ID: '24.04' })).supported, true);
  assert.equal(hostSupport(os({ ID: 'ubuntu', VERSION_ID: '22.04' })).supported, true);
  assert.equal(hostSupport(os({ ID: 'ubuntu', VERSION_ID: '20.04' })).supported, false);
  assert.equal(hostSupport(os({ ID: 'debian', VERSION_ID: '12' })).supported, true);
  assert.equal(hostSupport(os({ ID: 'debian', VERSION_ID: '11' })).supported, false);
  assert.equal(hostSupport(os({ ID: 'linuxmint', ID_LIKE: 'ubuntu debian', UBUNTU_CODENAME: 'focal' })).supported, false);
  assert.equal(hostSupport(os({ ID: 'fedora', VERSION_ID: '40' })).supported, false);
});

test('git sync ignores untracked files when deciding whether a checkout is dirty', async () => {
  const calls = [];
  const fsImpl = createFakeFs({ [HELM_ROOT]: { kind: 'dir', uid: 1001 }, [`${HELM_ROOT}/.git`]: { kind: 'dir', uid: 1001 }, '/etc/sovereign-home': { kind: 'dir' }, [HELM.mirror]: { kind: 'dir' } });
  const handlers = createBaseHandlers({ fsImpl, lookupUser: users(), run: async (input) => { calls.push(input); return { stdout: '' }; } });
  await handlers['git.sync'](base('git.sync', { repository: HELM.repositories.https, ref: 'main' }), { layout: HELM });
  assert.ok(calls.some((call) => call.args.join(' ') === `-C ${HELM_ROOT} status --porcelain --untracked-files=no`));
});

test('ensure-venv refuses a host Python older than the app requires, before building anything', async () => {
  const calls = [];
  const handlers = createBaseHandlers({ fsImpl: createFakeFs({ [HELM_ROOT]: { kind: 'dir', uid: 1001 } }), lookupUser: users(), asUser: (user, fn) => fn(), run: async (input) => { calls.push(input); return { stdout: '3.10.12\n' }; } });
  await assert.rejects(() => handlers['runtime.run-app-task'](base('runtime.run-app-task', { task: 'ensure-venv' }), { layout: HELM }), /Helm needs Python 3\.11 or newer; this host has 3\.10\.12/);
  assert.equal(calls.length, 1, 'only the version probe ran');
  assert.equal(BITCOIN.runtime.python.minVersion, '3.10');
});

test("home-drop: engine 'none' compiles to an install with no PostgreSQL steps, no database secret, and backed-up storage", () => {
  const DROP = getLayout('home-drop');
  assert.equal(DROP.database, null);
  assert.equal(DROP.migrationArgv, null);
  assert.deepEqual(DROP.storage, { root: '/opt/sovereign-home/apps/homeDrop', subpaths: ['shares'], inCheckout: true });
  const { plan } = compileAction({ action: 'install', appId: 'home-drop', ref: 'main', transport: 'https', site: SITE });
  const types = plan.operations.map((operation) => operation.type);
  assert.equal(types.some((type) => type.startsWith('postgres.')), false, types.join(', '));
  assert.deepEqual(generateSecretBindings(plan), {});
  assert.doesNotMatch(unit(DROP, 'app-service-v1', 'home-drop.service'), /postgresql\.service/);
  assert.match(snippet(DROP), /client_max_body_size 101M;/, 'room for multipart framing over MAX_UPLOAD_MB');

  const rendered = env.parseDotEnv(renderAppEnvFile({ layout: DROP, password: null, site: SITE, fsImpl: createFakeFs() }));
  assert.equal(rendered.SHARE_BASE_URL, '', 'links follow the publishing host unless the operator sets a base');
  assert.match(rendered.PUBLISH_TOKEN, /^[0-9a-f]{64}$/);
  assert.equal(rendered.DATABASE_URL, undefined);
});

test("engine 'none' refuses database names, migrations, or another bootstrap", () => {
  const app = getAppById('home-drop');
  for (const database of [
    { engine: 'none', bootstrap: 'migrations' },
    { engine: 'none', bootstrap: 'none', databaseName: 'drop' },
    { engine: 'none', bootstrap: 'none', migrationCommand: 'node db/migrate.js' },
    { engine: 'none', bootstrap: 'none', schemaFile: 'db/schema.sql' },
  ]) {
    assert.throws(() => appLayout({ ...app, database }), /engine 'none'/);
  }
});

test('home-drop reinstall keeps the token, an operator link base and expiry, and re-derives the port and upload cap', () => {
  const DROP = getLayout('home-drop');
  const existingContent = [
    'PUBLISH_TOKEN=my own long passphrase',
    'SHARE_BASE_URL=https://host.example.ts.net:8443/',
    'DEFAULT_EXPIRY_DAYS=7',
    'MAX_UPLOAD_MB=500',
    'PORT=9999',
    'SHARE_SANDBOX=off',
  ].join('\n');
  const rendered = env.parseDotEnv(renderAppEnvFile({ layout: DROP, password: null, site: SITE, existingContent, fsImpl: createFakeFs() }));
  assert.equal(rendered.PUBLISH_TOKEN, 'my own long passphrase');
  assert.equal(rendered.SHARE_BASE_URL, 'https://host.example.ts.net:8443/');
  assert.equal(rendered.DEFAULT_EXPIRY_DAYS, '7');
  assert.equal(rendered.MAX_UPLOAD_MB, '100', 'tied to the nginx body limit');
  assert.equal(rendered.PORT, '3012');
  assert.equal(rendered.SHARE_SANDBOX, 'off', 'an operator-added key is kept');
});

test('remind-me: an every-minute dispatcher timer, a postgres install, and operator-tunable delivery settings', () => {
  const REMIND = getLayout('remind-me');
  assert.equal(REMIND.timers.length, 1);
  const timer = unit(REMIND, 'app-timer-v1', 'remind-me-dispatch.timer', null);
  assert.match(timer, /^OnCalendar=\*:\*:00$/m);
  assert.match(timer, /^Persistent=true$/m);
  assert.match(timer, /^Unit=remind-me-dispatch\.service$/m);
  assert.match(unit(REMIND, 'app-timer-service-v1', 'remind-me-dispatch.service'), /^ExecStart=\/usr\/bin\/node scripts\/dispatch\.js$/m);
  assert.equal(REMIND.identity.own, false, 'not a sensitive app: shared user, home ingress');

  const { plan } = compileAction({ action: 'install', appId: 'remind-me', ref: 'main', transport: 'https', site: SITE });
  assert.ok(plan.operations.some((operation) => operation.type.startsWith('postgres.')));

  const fresh = env.parseDotEnv(renderAppEnvFile({ layout: REMIND, password: 'test-password-1', site: SITE, fsImpl: createFakeFs() }));
  assert.equal(fresh.APP_PUBLIC_URL, 'https://homebase.tailnet/remind/');
  assert.equal(fresh.HOUSEHOLD_TIMEZONE, 'America/New_York');
  assert.equal(fresh.BRRR_ICON_URL, 'https://sovereignhome.org/images/apps/remind-me/icon-180.png');
  assert.equal(fresh.SOVEREIGN_LISTEN, 'unix:/run/sovereign-apps/remind-me/app.sock');
  assert.equal(fresh.HOST, undefined, 'on its socket, never TCP');
  // An operator's own icon or delivery window survives a reinstall; derived values do not.
  const { config } = getAppById('remind-me');
  for (const key of ['BRRR_ICON_URL', 'DELIVERY_GIVE_UP_HOURS', 'RETENTION_DAYS']) {
    assert.equal(env.shouldPreserveExistingEnvValue(key, config.env[key], config.preserveExistingKeys), true, key);
  }
  assert.equal(env.shouldPreserveExistingEnvValue('APP_PUBLIC_URL', config.env.APP_PUBLIC_URL, config.preserveExistingKeys), false);
});

test('home-watch: no database, history/ backed up, python3 and tracepath installed, on its socket, tailnet identity available', () => {
  const WATCH = getLayout('home-watch');
  assert.equal(WATCH.database, null);
  assert.equal(WATCH.migrationArgv, null);
  assert.deepEqual(WATCH.storage, { root: '/opt/sovereign-home/apps/homeWatch', subpaths: ['history'], inCheckout: true });
  assert.deepEqual(WATCH.packages, ['python3', 'iputils-tracepath', 'iproute2']);
  assert.deepEqual(WATCH.identityModes, ['local', 'tailnet']);
  assert.equal(WATCH.identity.own, false, 'a low-friction app: the shared user');

  const { plan } = compileAction({ action: 'install', appId: 'home-watch', ref: 'main', transport: 'https', site: SITE });
  const types = plan.operations.map((operation) => operation.type);
  assert.equal(types.some((type) => type.startsWith('postgres.')), false, types.join(', '));
  const packages = plan.operations.find((operation) => operation.type === 'package.ensure');
  assert.deepEqual(packages.packages, ['python3', 'iputils-tracepath', 'iproute2']);
  assert.deepEqual(generateSecretBindings(plan), {});

  const fresh = env.parseDotEnv(renderAppEnvFile({ layout: WATCH, password: null, site: SITE, fsImpl: createFakeFs() }));
  assert.equal(fresh.SOVEREIGN_LISTEN, 'unix:/run/sovereign-apps/home-watch/app.sock');
  assert.equal(fresh.HOST, undefined, 'on its socket, never TCP');
  assert.equal(fresh.APP_PUBLIC_URL, 'https://homebase.tailnet/watch/');
  assert.equal(fresh.HOUSEHOLD_TIMEZONE, 'America/New_York');
  assert.equal(fresh.RAW_RETENTION_DAYS, '30');
  assert.equal(fresh.INTERNET_TARGETS, '1.1.1.1,8.8.8.8,9.9.9.9');
  assert.equal(fresh.DATABASE_URL, undefined);
});

test('home-watch reinstall keeps the operator\'s retention, targets and first-hop pin, and re-derives its address', () => {
  const WATCH = getLayout('home-watch');
  const existingContent = ['RAW_RETENTION_DAYS=14', 'INTERNET_TARGETS=1.1.1.1,8.8.8.8', 'FIRST_HOP_PIN=198.51.100.193', 'LAN_GATEWAY=192.168.1.1', 'APP_PUBLIC_URL=https://old.example/watch/'].join('\n');
  const rendered = env.parseDotEnv(renderAppEnvFile({ layout: WATCH, password: null, site: SITE, existingContent, fsImpl: createFakeFs() }));
  assert.equal(rendered.RAW_RETENTION_DAYS, '14');
  assert.equal(rendered.INTERNET_TARGETS, '1.1.1.1,8.8.8.8');
  assert.equal(rendered.FIRST_HOP_PIN, '198.51.100.193');
  assert.equal(rendered.LAN_GATEWAY, '192.168.1.1');
  assert.equal(rendered.MINUTE_RETENTION_DAYS, '90');
});

test('my-stash: no database, history/ backed up, its own user and hostname, on its socket in local mode', () => {
  const STASH = getLayout('my-stash');
  assert.equal(STASH.database, null);
  assert.equal(STASH.migrationArgv, null);
  assert.deepEqual(STASH.storage, { root: '/opt/sovereign-home/apps/myStash', subpaths: ['history'], inCheckout: true });
  assert.deepEqual(STASH.packages, []);
  assert.deepEqual(STASH.identityModes, ['local', 'tailnet']);
  assert.equal(STASH.identity.own, true, 'a sensitive app: its own service user');
  assert.equal(STASH.identity.user, 'sovereign-stash');

  const { plan } = compileAction({ action: 'install', appId: 'my-stash', ref: 'main', transport: 'https', site: SITE });
  const types = plan.operations.map((operation) => operation.type);
  assert.equal(types.some((type) => type.startsWith('postgres.')), false, types.join(', '));
  assert.deepEqual(generateSecretBindings(plan), {});

  const fresh = env.parseDotEnv(renderAppEnvFile({ layout: STASH, password: null, site: SITE, fsImpl: createFakeFs() }));
  assert.equal(fresh.SOVEREIGN_LISTEN, 'unix:/run/sovereign-apps/my-stash/app.sock');
  assert.equal(fresh.HOST, undefined, 'on its socket, never TCP');
  assert.equal(fresh.HOUSEHOLD_TIMEZONE, 'America/New_York');
  assert.equal(fresh.PORT, '3015');
  assert.equal(fresh.DATABASE_URL, undefined);
  assert.equal(fresh.SOVEREIGN_AUTH_MODE, 'local', 'a fresh install starts closed until the operator turns on household sign-in');
  assert.equal(fresh.APP_PUBLIC_URL, 'https://homebase.tailnet/stash/');
});
