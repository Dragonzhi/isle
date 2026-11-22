import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import { Store } from '../server/store.ts';
import { createApplication } from '../server/main.ts';
import { installMarker, installNamedMarker, removeNamedMarker, scanMarker, scanNamedMarker } from '../server/marker.ts';
import { decisionWord, executionWord, parseRoles, rolesBlock, rolesBody, ROLES_BEGIN, ROLES_END, type ProjectRoles } from '../shared/roles.ts';

const roles: ProjectRoles = {
  configured: true,
  decider: { agent: 'Codex', model: 'gpt-6.2-sol', note: '只在架构选择时介入' },
  executor: { agent: 'DSH', model: 'DeepSeek V4.1 Flash', note: '' },
  reviewer: { agent: '用户', model: '', note: '' },
  warnings: [],
};

const rolesSpec = { begin: ROLES_BEGIN, end: ROLES_END, body: rolesBody(roles), label: '项目分工' };

async function fixture(t: import('node:test').TestContext) {
  const root = path.resolve('.qa');
  await fs.mkdir(root, { recursive: true });
  const directory = await fs.mkdtemp(path.join(root, 'isle-roles-'));
  t.after(async () => {
    assert.equal(path.dirname(directory), root);
    assert.ok(path.basename(directory).startsWith('isle-roles-'));
    await fs.rm(directory, { recursive: true, force: true });
  });
  const store = new Store(path.join(directory, 'state'));
  await store.init();
  const project = path.join(directory, 'project');
  await fs.mkdir(project);
  const snapshot = await store.register({ path: project, registryHash: (await store.snapshot()).registryHash });
  return { directory, store, project, id: snapshot.projects[0].id };
}

test('roles block round-trips through a tolerant parser', () => {
  const parsed = parseRoles(`# 规则\n\n${rolesBlock(roles)}\n`);
  assert.equal(parsed.configured, true);
  assert.deepEqual(parsed.decider, roles.decider);
  assert.deepEqual(parsed.executor, roles.executor);
  assert.deepEqual(parsed.reviewer, roles.reviewer);
  assert.deepEqual(parsed.warnings, []);

  const crlf = parseRoles(rolesBlock(roles, '\r\n').replace(/\n/g, '\r\n'));
  assert.equal(crlf.decider.agent, 'Codex');
  assert.equal(crlf.decider.model, 'gpt-6.2-sol');
});

test('dirty roles files stay readable and block writes are refused', () => {
  assert.equal(parseRoles('# 普通规则\n').configured, false);
  assert.equal(parseRoles('# 普通规则\n').warnings.length, 0);

  const broken = parseRoles(`${ROLES_BEGIN}\n## 项目分工\n- 决策者：Codex\n`);
  assert.equal(broken.configured, false);
  assert.match(broken.warnings.join(''), /不完整/);

  const duplicate = parseRoles(`${ROLES_BEGIN}\n- 决策者：Codex\n- 决策者：其它\n- 执行者：DSH\n${ROLES_END}\n`);
  assert.equal(duplicate.decider.agent, 'Codex');
  assert.match(duplicate.warnings.join(''), /重复/);

  const manual = parseRoles(`${ROLES_BEGIN}\n- 执行者：DSH\n  - 模型：free\n- 决策者：Codex\n${ROLES_END}\n`);
  assert.equal(manual.executor.model, 'free');
  assert.equal(manual.decider.agent, 'Codex');
});

test('roles block coexists with the skill block and is removed alone', () => {
  const installed = installMarker(Buffer.from('# 用户规则\n\n内容\n'));
  assert.ok(!('error' in installed));
  const withRoles = installNamedMarker((installed as { data: Buffer }).data, rolesSpec);
  assert.ok(!('error' in withRoles));
  const data = (withRoles as { data: Buffer }).data;
  assert.equal(scanMarker(data).complete, 1);
  assert.equal(scanNamedMarker(data, rolesSpec).complete, 1);
  assert.ok(data.toString('utf8').includes('## 项目分工'));

  const removed = removeNamedMarker(data, rolesSpec);
  assert.ok(!('error' in removed));
  assert.equal(scanNamedMarker((removed as { data: Buffer }).data, rolesSpec).complete, 0);
  assert.equal(scanMarker((removed as { data: Buffer }).data).complete, 1);
});

test('project roles are created, replaced and conflict-checked in AGENTS.md', async t => {
  const { store, project, id } = await fixture(t);
  const file = path.join(project, 'AGENTS.md');
  const initial = await store.projectRoles(id);
  assert.equal(initial.configured, false);
  assert.equal(initial.hash, '');

  const saved = await store.saveProjectRoles(id, { decider: roles.decider, executor: roles.executor, reviewer: roles.reviewer }, '');
  assert.equal(saved.configured, true);
  assert.equal(saved.decider.agent, 'Codex');
  assert.equal(saved.decider.model, 'gpt-6.2-sol');
  assert.equal(saved.reviewer.agent, '用户');
  const created = await fs.readFile(file);
  assert.ok(created.toString('utf8').includes(ROLES_BEGIN));
  assert.ok(created.toString('utf8').includes('## 项目分工'));

  await fs.writeFile(file, Buffer.concat([Buffer.from('# 用户规则\n\n保留这一段。\n\n'), created]));
  const before = await fs.readFile(file);
  const currentHash = (await store.projectRoles(id)).hash;
  const updated = await store.saveProjectRoles(id, {
    decider: { agent: 'Codex', model: 'gpt-6.2-sol', note: '只读方案' },
    executor: { agent: 'DSH', model: '', note: '按文档执行' },
    reviewer: { agent: '用户', model: '', note: '' },
  }, currentHash);
  assert.equal(updated.decider.note, '只读方案');
  const after = await fs.readFile(file);
  const blockStart = before.indexOf(Buffer.from(ROLES_BEGIN));
  assert.ok(after.subarray(0, blockStart).equals(before.subarray(0, blockStart)), '块外内容不变');
  assert.equal(scanNamedMarker(after, rolesSpec).complete, 1);
  assert.equal(scanMarker(after).complete, 0, '不该误写 Skill 区块');

  await assert.rejects(store.saveProjectRoles(id, { decider: roles.decider, executor: roles.executor, reviewer: roles.reviewer }, currentHash), { status: 409 });
  const broken = `${ROLES_BEGIN}\n- 决策者：Codex\n`;
  await fs.writeFile(file, broken);
  const brokenHash = (await store.projectRoles(id)).hash;
  await assert.rejects(store.saveProjectRoles(id, { decider: roles.decider, executor: roles.executor, reviewer: roles.reviewer }, brokenHash), { status: 422 });
});

test('role validation requires a decider and an executor', async t => {
  const { store, id } = await fixture(t);
  await assert.rejects(store.saveProjectRoles(id, { decider: { agent: '' }, executor: { agent: 'DSH' } }, ''), { status: 422 });
  await assert.rejects(store.saveProjectRoles(id, { decider: { agent: 'Codex' }, executor: { agent: '' } }, ''), { status: 422 });
  await assert.rejects(store.saveProjectRoles(id, { decider: { agent: 'Codex', model: 'x\ny' }, executor: { agent: 'DSH' } }, ''), { status: 422 });
});

test('roles endpoint enforces auth, origin, JSON and returns the saved block', async t => {
  const { store, project, id } = await fixture(t);
  const app = await createApplication({ home: store.home });
  t.after(() => app.close());
  const launch = await app.listen(0);
  const origin = new URL(launch).origin;
  const login = await fetch(launch, { redirect: 'manual' });
  const cookie = login.headers.get('set-cookie')!.split(';')[0];
  const url = origin + `/api/projects/${id}/roles`;

  assert.equal((await fetch(url, { headers: { Cookie: cookie } })).status, 200);
  const body = JSON.stringify({ roles: { decider: roles.decider, executor: roles.executor, reviewer: roles.reviewer }, hash: '' });
  assert.equal((await fetch(url, { method: 'PATCH', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body })).status, 403);
  assert.equal((await fetch(url, { method: 'PATCH', headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'text/plain' }, body })).status, 415);
  assert.equal((await fetch(url, { method: 'PATCH', headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' }, body: '{"roles":{},"hash":""}' })).status, 422);
  const response = await fetch(url, { method: 'PATCH', headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' }, body });
  assert.equal(response.status, 200);
  const saved = await response.json() as { configured: boolean; decider: { agent: string } };
  assert.equal(saved.configured, true);
  assert.equal(saved.decider.agent, 'Codex');
  assert.ok((await fs.readFile(path.join(project, 'AGENTS.md'), 'utf8')).includes('## 项目分工'));
});

test('decision and execution words carry the role, boundaries and project facts', () => {
  const project = { name: '案屿', path: 'E:\\work\\isle' };
  const decision = decisionWord(project, roles, { problem: '要不要做圆桌', constraints: '本周内' });
  assert.match(decision, /决策者（Codex \/ gpt-6.2-sol）/);
  assert.match(decision, /要不要做圆桌/);
  assert.match(decision, /不改代码/);
  assert.match(decision, /PLANS\//);
  const execution = executionWord(project, roles, { plan: 'PLANS/2026-11-22-圆桌.md' });
  assert.match(execution, /执行者（DSH \/ DeepSeek V4.1 Flash）/);
  assert.match(execution, /PLANS\/2026-11-22-圆桌\.md/);
  assert.match(execution, /不重新设计/);
  assert.match(execution, /status 改 done/);
});
