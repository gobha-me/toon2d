import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import test from 'node:test';

// Parse prototype sources without importing demos, installing their dependencies or rendering.
const root = resolve(import.meta.dirname, '..');
const generated = new Set(['.git', '.godot', '.cache', '.venv', '__pycache__', 'node_modules', 'dist']);
function inventory(dir) {
  return readdirSync(resolve(root, dir), { withFileTypes: true }).flatMap(entry => {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory() && !generated.has(entry.name)) return inventory(path);
    return entry.isFile() ? [path] : [];
  });
}
const files = inventory('prototypes');
const read = path => readFileSync(resolve(root, path), 'utf8');
const check = (program, args) => execFileSync(program, args, { cwd: root, stdio: 'pipe', timeout: 5000 });

test('prototype JavaScript modules parse', () => {
  const modules = files.filter(path => /\.[cm]?js$/.test(path));
  assert.ok(modules.length, 'missing prototype JavaScript modules');
  for (const path of modules) check(process.execPath, ['--check', path]);
});

test('prototype Bash scripts parse, including extensionless tools', () => {
  const scripts = files.filter(path => path.endsWith('.sh') || (!extname(path) && /^#!.*\bbash\b/.test(read(path))));
  assert.ok(scripts.length, 'missing prototype Bash scripts');
  for (const path of scripts) check('bash', ['-n', '--', path]);
});

test('prototype Python sources compile in memory', () => {
  const sources = files.filter(path => path.endsWith('.py'));
  for (const name of ['imagine-cutout', 'lifelike']) {
    assert.ok(sources.some(path => path.startsWith(`prototypes/${name}/`)), `missing ${name} Python sources`);
  }
  check('python3', ['-I', '-B', '-S', '-c', `import sys
from pathlib import Path
for path in sys.argv[1:]:
    compile(Path(path).read_bytes(), path, "exec")`, ...sources]);
});

test('prototype JSON data parses', () => {
  const data = files.filter(path => path.endsWith('.json'));
  assert.ok(data.length, 'missing prototype JSON files');
  for (const path of data) {
    assert.doesNotThrow(() => JSON.parse(read(path)), path);
  }
});

test('cutout scenes reference existing project files', () => {
  const project = 'prototypes/imagine-cutout/';
  const scenes = files.filter(path => path.startsWith(project) && path.endsWith('.tscn'));
  assert.ok(scenes.length, 'missing cutout scenes');
  for (const path of scenes) {
    const scene = read(path);
    assert.match(scene, /^\s*\[gd_scene\b/, path);
    for (const tag of scene.match(/^[ \t]*\[ext_resource\b.*$/gm) ?? []) {
      const resource = tag.match(/\bpath\s*=\s*"res:\/\/([^"]+)"/);
      assert.ok(resource && files.includes(project + resource[1]), `${path} references missing resource ${tag}`);
    }
  }
});
