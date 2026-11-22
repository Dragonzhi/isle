import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { isEntryScript } from '../tools/launch.ts';

test('entry detection survives a directory junction between argv and the module path', async t => {
  const root = path.resolve('.qa');
  await fs.mkdir(root, { recursive: true });
  const directory = await fs.mkdtemp(path.join(root, 'isle-entry-'));
  t.after(async () => {
    assert.equal(path.dirname(directory), root);
    assert.ok(path.basename(directory).startsWith('isle-entry-'));
    await fs.rm(directory, { recursive: true, force: true });
  });

  const real = path.join(directory, 'real');
  const link = path.join(directory, 'link');
  const file = path.join(real, 'launch.ts');
  await fs.mkdir(real);
  await fs.writeFile(file, '');
  try {
    await fs.symlink(real, link, process.platform === 'win32' ? 'junction' : 'dir');
  } catch (error) {
    t.skip(`当前环境不能创建目录联接：${(error as Error).message}`);
    return;
  }

  // 桌面快捷方式走联接（link），Node 解析模块得到真实路径（real）；两边必须视为同一个入口。
  assert.equal(isEntryScript(path.join(link, 'launch.ts'), pathToFileURL(file).href), true);
  assert.equal(isEntryScript(path.join(link, 'other.ts'), pathToFileURL(file).href), false);
  assert.equal(isEntryScript(undefined, pathToFileURL(file).href), false);
});
