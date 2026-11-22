import type { Project } from './types.ts';

// 项目分工：谁决策、谁执行、谁审阅。
// 真相写在项目根 AGENTS.md 的受管区块里，跟着项目进 Git；案屿只读它来生成词。
export type RoleKey = 'decider' | 'executor' | 'reviewer';
export type RoleAssignment = { agent: string; model: string; note: string };
export type ProjectRoles = {
  configured: boolean;
  decider: RoleAssignment;
  executor: RoleAssignment;
  reviewer: RoleAssignment;
  warnings: string[];
};
export type ProjectRolesResponse = ProjectRoles & { hash: string };

export const ROLE_KEYS: RoleKey[] = ['decider', 'executor', 'reviewer'];
export const ROLE_LABELS: Record<RoleKey, string> = { decider: '决策者', executor: '执行者', reviewer: '审阅者' };
export const ROLE_HINTS: Record<RoleKey, string> = {
  decider: '贵模型只做判断，产出实施文档；不改代码。',
  executor: '按已放行的文档实施；不重新设计，缺口先停下。',
  reviewer: '读文档，放行或退回；退回只改文档。',
};

export const ROLES_BEGIN = '<!-- isle:roles:begin -->';
export const ROLES_END = '<!-- isle:roles:end -->';

const DUTIES: Record<RoleKey, { duty: string; boundary: string }> = {
  decider: {
    duty: '只做方案与实施文档；在架构选择、跨模块改动、不可逆操作、范围或预算冲突时介入。',
    boundary: '不改代码，不改 TASKS.md；产出 PLANS/YYYY-MM-DD-<slug>.md（status: pending）。',
  },
  executor: {
    duty: '只按 status: approved 的 PLANS 文档实施；完成后跑验证并回写 TASKS.md。',
    boundary: '不重新设计、不扩大范围；文档没覆盖或与现状冲突时先停下来问。',
  },
  reviewer: {
    duty: '读文档后放行或退回；退回只改文档，不改代码。',
    boundary: '不实施文档、不改任务清单。',
  },
};

export function emptyRole(): RoleAssignment {
  return { agent: '', model: '', note: '' };
}

export function emptyRoles(): ProjectRoles {
  return {
    configured: false,
    decider: emptyRole(),
    executor: emptyRole(),
    reviewer: { agent: '用户', model: '', note: '' },
    warnings: [],
  };
}

export function roleSetOf(roles: ProjectRoles): Record<RoleKey, RoleAssignment> {
  return {
    decider: { ...roles.decider },
    executor: { ...roles.executor },
    reviewer: { ...roles.reviewer },
  };
}

// 区块正文同时给人读和给 Agent 读；结构化到「角色 / 模型 / 补充」三行，解析不靠分隔符猜。
export function rolesBody(roles: ProjectRoles): string[] {
  const lines = [ROLES_BEGIN, '## 项目分工', ''];
  for (const key of ROLE_KEYS) {
    const role = roles[key];
    const agent = role.agent.trim();
    if (!agent) continue;
    lines.push(`- ${ROLE_LABELS[key]}：${agent}`);
    if (role.model.trim()) lines.push(`  - 模型：${role.model.trim()}`);
    lines.push(`  - 职责：${DUTIES[key].duty}`);
    lines.push(`  - 边界：${DUTIES[key].boundary}`);
    if (role.note.trim()) lines.push(`  - 补充：${role.note.trim()}`);
  }
  lines.push('- 记录：PLANS 头部写 agent/model；收工在 TASKS.md 留痕写清谁决策、谁执行。');
  lines.push(ROLES_END);
  return lines;
}

export function rolesBlock(roles: ProjectRoles, eol: '\n' | '\r\n' = '\n') {
  return rolesBody(roles).join(eol) + eol;
}

// 宽容读取：缺分节、缺字段、重复角色都只提示，不抛错；块不存在就是未配置。
export function parseRoles(text: string): ProjectRoles {
  const result = emptyRoles();
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/);
  const starts: number[] = [];
  const ends: number[] = [];
  lines.forEach((line, index) => {
    if (line.trim() === ROLES_BEGIN) starts.push(index);
    if (line.trim() === ROLES_END) ends.push(index);
  });
  if (!starts.length && !ends.length) return result;
  if (!starts.length || !ends.length || ends[0] < starts[0]) {
    result.warnings.push('项目分工标记不完整，请手动检查 AGENTS.md。');
    return result;
  }
  if (starts.length > 1 || ends.length > 1) result.warnings.push('发现多份项目分工区块，当前读取第一份。');
  const start = starts[0];
  const end = ends.find(index => index > start);
  if (end === undefined) {
    result.warnings.push('项目分工标记不完整，请手动检查 AGENTS.md。');
    return result;
  }

  let current: RoleKey | undefined;
  const seen = new Set<RoleKey>();
  for (let index = start + 1; index < end; index++) {
    const line = lines[index];
    const heading = line.match(/^- (决策者|执行者|审阅者)：(.*)$/);
    if (heading) {
      const key = (Object.entries(ROLE_LABELS) as [RoleKey, string][]).find(([, label]) => label === heading[1])?.[0];
      if (!key) { current = undefined; continue; }
      if (seen.has(key)) {
        result.warnings.push(`${ROLE_LABELS[key]}重复出现，当前使用第一项。`);
        current = undefined;
        continue;
      }
      seen.add(key);
      const agent = heading[2].trim();
      if (!agent) {
        result.warnings.push(`${ROLE_LABELS[key]}没有填写 Agent 名称。`);
        current = undefined;
        continue;
      }
      result[key].agent = agent;
      current = key;
      continue;
    }
    const field = line.match(/^  - (模型|补充)：(.*)$/);
    if (!field || !current) continue;
    if (field[1] === '模型') result[current].model = field[2].trim();
    else result[current].note = field[2].trim();
  }

  result.configured = ROLE_KEYS.some(key => Boolean(result[key].agent));
  if (result.configured && !result.decider.agent) result.warnings.push('尚未配置决策者。');
  if (result.configured && !result.executor.agent) result.warnings.push('尚未配置执行者。');
  return result;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function field(input: unknown, label: string, max: number, required: boolean) {
  if (input === undefined || input === null || input === '') {
    if (required) throw new Error(`${label}必须填写。`);
    return '';
  }
  if (typeof input !== 'string') throw new Error(`${label}须为文本。`);
  const value = input.trim();
  if (required && !value) throw new Error(`${label}必须填写。`);
  if (value.length > max) throw new Error(`${label}不超过 ${max} 个字符。`);
  if (/[\r\n\0]/.test(value)) throw new Error(`${label}不能包含换行或控制字符。`);
  return value;
}

// 写入前的严格校验：决策者和执行者必须有 Agent；审阅者缺省为「用户」。
export function normalizeRoles(input: unknown): ProjectRoles {
  const raw = record(input);
  if (!raw) throw new Error('请填写项目分工。');
  const roles = emptyRoles();
  roles.configured = true;
  for (const key of ROLE_KEYS) {
    const item = record(raw[key]) ?? {};
    roles[key] = {
      agent: field(item.agent, key === 'decider' ? '决策者的 Agent' : key === 'executor' ? '执行者的 Agent' : '审阅者的 Agent', 60, key !== 'reviewer'),
      model: field(item.model, '模型', 80, false),
      note: field(item.note, '补充说明', 200, false),
    };
  }
  if (!roles.reviewer.agent) roles.reviewer.agent = '用户';
  return roles;
}

function who(role: RoleAssignment) {
  return [role.agent, role.model].filter(Boolean).join(' / ');
}

export function decisionWord(project: Pick<Project, 'name' | 'path'>, roles: ProjectRoles, input: { problem: string; constraints: string }) {
  const decider = roles.decider;
  return `项目：${project.name}
路径：${project.path}
你的角色：决策者（${who(decider)}）。只做方案与实施文档，不改代码。
先读：AGENTS.md 的「项目分工」、TASKS.md 和相关代码。
本次问题：${input.problem.trim()}
约束：${input.constraints.trim() || '未指定；预算、时间、不可动的东西请先向我确认。'}
产出：把实施文档写到 PLANS/<YYYY-MM-DD>-<slug>.md，按六节骨架（目标／改动清单／影响面／验证方式／回滚方式／不确定点），status: pending，agent: ${decider.agent}。
边界：不改代码、不改 TASKS.md；不确定的写进「不确定点」，不要停下来问我。`;
}

export function executionWord(project: Pick<Project, 'name' | 'path'>, roles: ProjectRoles, input: { plan: string }) {
  const executor = roles.executor;
  return `项目：${project.name}
路径：${project.path}
你的角色：执行者（${who(executor)}）。只按已放行的文档实施，不重新设计。
先读：AGENTS.md 的「项目分工」、${input.plan.trim()}（status: approved）、TASKS.md。
只做文档「改动清单」内的改动；文档没覆盖或与现状冲突时停下来报告，不扩大范围。
完成后跑「验证方式」，把结果写进文档末尾，status 改 done，并按 isle Skill 回写 TASKS.md 的任务与留痕。署名 ${executor.agent}。`;
}
