import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";

const root = resolve(import.meta.dirname, "..");
type PackageManifest = {
  pi: {
    prompts: string[];
  };
};

const prompt = (name: string): Promise<string> => readFile(resolve(root, `prompts/${name}.md`), "utf8");

test("duo and discuss are separately bundled prompts", async () => {
  const manifest = JSON.parse(await readFile(resolve(root, "package.json"), "utf8")) as PackageManifest;
  assert.deepEqual(manifest.pi.prompts, ["./prompts"]);

  for (const name of ["duo", "discuss"]) {
    const text = await prompt(name);
    assert.match(text, /^---\ndescription: .+\nargument-hint: "<задача>"\n---/);
    assert.match(text, /\$ARGUMENTS/);
    assert.match(text, /Если задача отсутствует/);
    assert.match(text, /ничего не запускай/);
    assert.match(text, /skill `orchestration`/);
    assert.match(text, /актуальное руководство из CLI Orca/);
    assert.match(text, /Если Orca или Claude недоступны, сообщи о блокировке/);
  }
});

test("duo implements with read-only Claude review and refers discussion to /discuss", async () => {
  const text = await prompt("duo");
  assert.match(text, /Pi реализует → Claude проверяет → Pi исправляет/);
  assert.match(text, /Claude не должен редактировать файлы/);
  assert.match(text, /После получения результата Pi оценивает замечания/);
  assert.match(text, /Если задача отсутствует/);
  assert.match(text, /ничего не запускай/);
  assert.match(text, /Весь остальной текст — задача для реализации с ревью/);
  assert.match(text, /Для обсуждения без реализации используй `\/discuss <задача>`/);
  assert.doesNotMatch(text, /parallel/);
});

test("discuss exchanges arguments after independent research without editing files", async () => {
  const text = await prompt("discuss");
  assert.match(text, /не передавай ему вывод Pi до завершения его анализа/);
  assert.match(text, /Дождись завершения независимого анализа обоих/);
  assert.match(text, /не более одного дополнительного раунда обмена/);
  assert.match(text, /follow-up к завершённому воркеру или создания новой задачи/);
  assert.match(text, /неразрешённые расхождения/);
  assert.match(text, /Никаких правок кода, планов или других файлов, коммитов, релизов и пушей/);
  assert.doesNotMatch(text, /Pi реализует → Claude проверяет/);
});

test("the command reference documents each prompt separately and mentions no removed capability", async () => {
  const commandsDoc = await readFile(resolve(root, "docs/commands.md"), "utf8");
  const ralphexDoc = await readFile(resolve(root, "docs/ralphex.md"), "utf8");
  for (const section of ["Everyday work", "Code quality", "Context and interface", "Delivery", "Analytics and recovery"]) {
    assert.ok(commandsDoc.includes(`## ${section}`), `docs/commands.md must keep the ${section} capability group`);
  }
  for (const command of ["/commit", "/later", "/fleet", "/duo", "/discuss"]) {
    assert.ok(commandsDoc.includes(command), `docs/commands.md must preserve ${command}`);
  }
  assert.ok(ralphexDoc.includes("/ralphex-plan"), "docs/ralphex.md must preserve /ralphex-plan");
  for (const name of ["duo", "discuss"]) {
    assert.ok(commandsDoc.includes(`### \`/${name}\``));
    assert.match(commandsDoc, new RegExp(`/${name} (?:fix|investigate)`));
  }
  for (const doc of [commandsDoc, ralphexDoc]) {
    assert.doesNotMatch(doc, /\/duo (?:parallel|discuss) /);
    assert.doesNotMatch(
      doc,
      /`\/auto`|`\/parallel`|`\/fleet-work`|\/auto fix|\/parallel investigate|\/fleet-work/,
    );
    assert.doesNotMatch(doc, /`\/plan`|`\/plan-exit`|`\/implement-plan`|request_user_input|ask-claude|plan-state|plan-shell/);
  }
  const readme = await readFile(resolve(root, "README.md"), "utf8");
  assert.ok(readme.includes("/duo"), "README must advertise /duo");
  assert.ok(readme.includes("/discuss"), "README must advertise /discuss");
  assert.doesNotMatch(readme, /\/duo (?:parallel|discuss) /);
  assert.doesNotMatch(
    readme,
    /`\/auto`|`\/parallel`|`\/fleet-work`|\/auto fix|\/parallel investigate|\/fleet-work/,
  );
  assert.doesNotMatch(readme, /`\/plan`|`\/plan-exit`|`\/implement-plan`|request_user_input|ask-claude|plan-state|plan-shell/);
});
