export type TaskState = '待办' | '进行中' | '已完成';
export type Task = { title: string; tags: string[]; state: TaskState; line: number; conflict: boolean };
export type Project = {
  id: string;
  path: string;
  name: string;
  state: 'ok' | 'offline' | 'error';
  status: '进行中' | '暂停' | '已完成';
  next: string;
  summary: string;
  updated: string;
  estimated: boolean;
  age: number;
  hash: string;
  tasks: Task[];
  warnings: string[];
  error?: string;
  preview?: string;
  group?: string;
  role?: 'main' | 'worktree';
};
export type Snapshot = { projects: Project[]; warnings: string[]; registryHash: string };
export type GitEntry = { hash: string; date: string; message: string };
export type GitHistory = { available: boolean; reason?: string; entries: GitEntry[] };
export type Workspace = { path: string; branch: string; head: string; registered: boolean; name: string; reason?: string };
export type Workspaces = { available: boolean; reason?: string; entries: Workspace[] };
export type BranchList = { available: boolean; reason?: string; current: string; branches: string[] };
// 适配器模型：kind 说清案屿拥有这份落点的哪一部分，evidence 说清这条落点被核到哪一步。
// canonical / entry 是整文件，案屿拥有全部字节；marker 只拥有 begin 到 end 之间。
export type AdapterKind = 'canonical' | 'entry' | 'marker';
export type Evidence = 'local' | 'docs' | 'unverified';
// disabled：本项目没勾选这条落点，案屿不写、不升级，也不把它算进就绪判定；
// skipped：已勾选但按规则不写（规则文件不存在、只剩空白等）；unverified：证据不足，默认不启用。
export type SkillState = 'ready' | 'missing' | 'custom' | 'outdated' | 'error' | 'skipped' | 'unverified' | 'disabled';
export type SkillCounts = { ready: number; missing: number; custom: number; outdated: number; error: number; skipped: number; unverified: number; disabled: number };
export type SkillFile = { key: string; agent: string; path: string; kind: AdapterKind; evidence: Evidence; note?: string; state: SkillState; enabled: boolean; required?: boolean; message?: string };
export type ProjectSkill = { state: SkillState | 'partial'; files: SkillFile[]; counts: SkillCounts };
export type SkillAction = 'create' | 'append' | 'replace' | 'remove' | 'skip' | 'conflict' | 'error';
export type SkillPlanEntry = { agent: string; key: string; path: string; kind: AdapterKind; action: SkillAction; reason: string };
export type SkillPlan = { entries: SkillPlanEntry[]; counts: Record<SkillAction, number> };
export type SkillRemoval = { agent: string; key: string; path: string; action: 'removed' | 'kept' | 'skipped'; reason: string };
export type SkillRemovalResult = { entries: SkillRemoval[]; counts: { removed: number; kept: number; skipped: number } };
// 选择器里添加、行尾删除一条落点的结果：动作说清是写进去了、清掉了、还是留住没动。
export type SkillTargetResult = { skill: ProjectSkill; key: string; enabled: boolean; action: 'added' | 'removed' | 'kept' | 'skipped'; reason: string };

export function focusTask(tasks?: Task[]): Task | undefined {
  if (!tasks || !tasks.length) return undefined;
  return tasks.find(task => task.state === '进行中') ?? tasks.find(task => task.state === '待办');
}

type TransferProject = Pick<Project, 'name' | 'path' | 'next'> & { tasks?: Task[]; summary?: string };

function tasksFile(project: TransferProject) {
  const separator = project.path.includes('\\') ? '\\' : '/';
  return project.path.replace(/[\\/]$/, '') + separator + 'TASKS.md';
}

export function skillTransfer(project: TransferProject, mode: 'start' | 'close', criteria = '', goal = '') {
  const file = tasksFile(project);
  const root = file.slice(0, -'TASKS.md'.length);
  return `使用项目内的 isle（案屿）Skill，执行${mode === 'close' ? '收工回写' : '开工交接'}。
项目：${project.name}
路径：${project.path}
${mode === 'start' ? `本次目标：${goal.trim() || '读取项目记录后按 next 续接；目标不明确时先确认。'}\n完成标准：${criteria.trim() || '未指定，请与我确认。'}\n` : ''}若工具未发现此 Skill，请直接读取 ${root}.agents/skills/isle/SKILL.md 并按对应模式处理。
${mode === 'close' ? '只整理本次已发生的结果，不新增实现、补跑验证或提交代码。' : '先读完整 TASKS.md 并核对实际状态，本次目标优先。'}`;
}

function writeback(project: TransferProject) {
  return `重新读取 ${tasksFile(project)}，保留其他改动；只在这份 TASKS.md 中整理交接记录。
按下面顺序回写，任务清单和交接摘要必须分别维护，交接摘要不能替代任务清单：
二级分节标题固定为“## 待办”“## 进行中”“## 已完成”“## 交接摘要”，不要给标题追加日期、署名或其他说明；日期写入 updated。若已有带日期后缀的分节，继续维护原分节，不另建同名分节；遇到多份摘要先询问用户如何合并，不按标题日期自动丢弃旧内容。

一、先维护 ## 待办、## 进行中、## 已完成（缺少对应分节时才补上）。逐项核对本次实际涉及的任务：
- 已明确需要做、但尚未开始的具体行动项，放入 ## 待办，使用 - [ ]。
- 已开始但未达到完成标准的任务，放入 ## 进行中，使用 - [ ]；部分完成、阻塞或验证失败时保留未完成状态，不能只在摘要中说明却不维护任务。
- 只有本次实际达到完成标准的对应任务才标记 [x] 并移到 ## 已完成。
- 本次实际处理过的工作如果原来没有任务条目，应按实际结果补入对应分节；明确留下的下一个行动项也应列入待办，已有相同任务则更新原条目，不重复新增。
- 保留已有任务标题、标签和无关条目；状态变化时移动原任务，不在多个分节复制同一条任务。不为填满列表而编造任务，纯讨论且没有新增行动项时可以保持任务清单不变，并说明原因。

二、把 ## 交接摘要 整段换成当前状态（没有该分节则新增）：覆盖旧内容，不追加轮次，不写日期与署名。旧的带日期 ### 小节合并进下面四行后删掉，值得留档的写进 docs/验收记录.md，其余交给 Git 历史。固定四行，每行一句：
- 当前：停在哪里，这批改动做了什么。
- 依据：为什么这样做，关键判断和前提。
- 未验证：还没实测的部分；没有就写“无”。
- 接着做：下一位 Agent 的第一个具体动作。
摘要补充任务背后的结论，不替代上面的行动项；不编造验证结果，不把尝试当成结论，不倾倒完整聊天记录。

三、将 next 更新为“停在哪里；下一步做什么”，updated 使用回写当天的本地日期（YYYY-MM-DD）。不凭任务列表首项猜测本次完成了哪条任务；不清空无关任务或仍有效的交接信息。缺少关键依据时询问用户。
保留文件原有编码、换行和无关内容。保存前再次核对文件未被外部修改；有冲突先停下，不覆盖其他改动。
保存后重新读取，确认任务状态与摘要一致。回复中分别说明任务清单如何更新（或为何无需变更）、摘要改成了什么，以及下一步；不能只更新摘要就宣告收工回写完成。`;
}

export function worktrees(project: Pick<Project, 'name' | 'path'>, base: string, directions: { branch: string; dir: string }[]) {
  const sep = project.path.includes('/') ? '/' : String.fromCharCode(92);
  const list = directions.map(item => `- ${item.branch}  →  ..${sep}${item.dir}`).join('\n');
  const commands = directions.map(item => `git worktree add ..${sep}${item.dir} -b ${item.branch} ${base}`).join('\n');
  return `项目：${project.name}
仓库：${project.path}
基准分支：${base}

请在这个仓库里为并行开发方向创建 git worktree。这是工程侧操作：不要改动当前工作区、未提交改动或当前分支，也不要修改 TASKS.md。

方向：
${list}

建议命令（先核对状态再执行）：
${commands}

要求：
1. 先 git fetch --all --prune，确认基准分支 ${base} 存在；分支或目标目录已存在时停下告诉我，不要覆盖、不要删除、不要强制。
2. 用 git worktree add 创建目录，放在仓库的同级目录（..${sep}<目录名>）。
3. 不切换、不移动当前主工作区的分支；不暂存、不提交、不合并、不推送。
4. 创建后运行 git worktree list，逐条报告 worktree 的绝对路径与对应分支。
5. 不要在各 worktree 里修改 TASKS.md；我会在案屿里手动添加这些目录，或从项目页“添加已有工作区”选择导入，再分别整理每个方向的记录。
6. 建完提醒我三件事：每个 worktree 各自有一份 TASKS.md，合并方向分支时 next／updated／摘要等共享行可能冲突，需要手动收敛；每个目录要另开一个 Agent 会话、把工作目录切到该目录；被 Git 忽略的 Agent 配置与依赖（如 .agents／.claude／.trae、node_modules）不会跟着过去，需要在各自目录里单独准备或安装。
7. 不要把会修改的技能、插件或运行数据链接回主目录。若有 Git 忽略的源码，报告其保存与合并方式；创建工作区不会自动隔离这些文件。`;
}
export function closeout(project: TransferProject) {
  return `项目：${project.name}
路径：${project.path}
现在准备收工或切换 Agent。请停止新增工作，只整理本次会话已经发生的结果并回写项目记录。不要为补齐结果而继续实现、补跑未执行的验证或提交代码。

${writeback(project)}

回写后用几句话说明本次已确认的进展、仍未验证的内容，以及下一位 Agent 从哪里继续。如果无法写文件，请在回复中给出任务清单应做的具体改动，以及可直接粘贴到“交接摘要”的内容，不声称已经写回。`;
}

export function handoff(project: TransferProject, criteria = '', goal = '') {
  const file = tasksFile(project);
  const focus = focusTask(project.tasks);
  const focusLine = focus ? `当前任务：${focus.title}${focus.tags.length ? ' ' + focus.tags.join(' ') : ''}（列表参考，不代表本次已选择）\n` : '';
  return `项目：${project.name}
路径：${project.path}
${focusLine}续接提示：${project.next || '尚未填写，请先确认本次工作内容'}
本次目标：${goal.trim() || '根据续接提示接着做；若只有等待事项或目标不明确，先与用户确认。'}
完成标准：${criteria || '（未填写，请与用户确认）'}

上次交接摘要（复制时的记录）：
${project.summary || '尚无摘要。先读取任务文件并核对实际进展，不假设已有修改已经验证。'}

开工：先读取 ${file} 的完整内容，包括任务列表与交接摘要，再核对相关工程的实际状态。不要依赖上一家 Agent 的聊天记录；文件若与以上快照不同，以刚读到的文件为准。已有结论可作为线索，未验证的内容仍需核实。本次目标优先，不能把参考任务自动当作已授权的工作。

收工：工作结束或用户要求交接时，按以下约定回写：
${writeback(project)}`;
}
