#!/usr/bin/env node
// PawOS Shell pilot tests - Antler & Paw Labs.
// Run: node shell/tests/run.js   (from the pawos directory)
"use strict";

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const shellDir = path.join(__dirname, "..");
const { createShell, splitCommands, splitConditional, PROMPT, HISTORY_LIMIT } = require(path.join(shellDir, "pawos-shell.js"));

let pass = 0;
let fail = 0;
function check(name, fn) {
  try {
    fn();
    pass++;
    console.log("ok - " + name);
  } catch (err) {
    fail++;
    console.log("FAIL - " + name + ": " + err.message);
  }
}
function fixedShell() {
  return createShell({ now: () => new Date(2026, 11, 26, 23, 30, 5) });
}

check("boot banner", () => {
  const b = fixedShell().banner();
  assert.match(b, /PawOS 0\.1\.0 - Antler & Paw Labs/);
  assert.match(b, /pawkernel service/);
  assert.match(b, /Type help/);
});
check("prompt is paw>", () => {
  assert.strictEqual(PROMPT, "paw> ");
  assert.strictEqual(fixedShell().prompt(), "paw> ");
});
check("help lists every required command", () => {
  const out = fixedShell().execute("help").output;
  for (const cmd of ["help", "check", "ver", "dir", "echo", "pawlang", "de", "kernel", "clear", "date", "history"]) {
    assert.ok(out.includes(cmd), "help missing " + cmd);
  }
});
check("check validates Paw Shell scripts and can number source without executing", () => {
  const s = fixedShell();
  s.execute('write home/good.pawsh "echo hello && ver\\necho \"pex senis\" >> home/log.txt"');
  const good = s.execute("check home/good.pawsh");
  assert.strictEqual(good.status, 0);
  assert.match(good.output, /syntax ok/);
  const numbered = s.execute("check -n home/good.pawsh");
  assert.match(numbered.output, /^\s*1  echo hello/m);
  assert.strictEqual(s.execute("type home/log.txt").status, 1);
  s.execute('write home/bad.pawsh "echo ok && || echo nope"');
  const bad = s.execute("check home/bad.pawsh");
  assert.strictEqual(bad.status, 2);
  assert.match(bad.output, /empty command|missing command/);
  assert.strictEqual(s.execute("check home/missing.pawsh").status, 1);
  assert.strictEqual(s.execute("help check").status, 0);
});
check("help for one command and unknown help", () => {
  const s = fixedShell();
  assert.match(s.execute("help dir").output, /dir \[path\]/);
  assert.strictEqual(s.execute("help nope").status, 1);
});
check("ver", () => {
  const r = fixedShell().execute("ver");
  assert.strictEqual(r.status, 0);
  assert.match(r.output, /PawOS 0\.1\.0 \/ Paw Shell 0\.1\.0/);
  assert.match(r.output, /no Linux\/BSD\/GNU core/);
});
check("dir lists paw volume root", () => {
  const out = fixedShell().execute("dir").output;
  assert.match(out, /Directory of paw:\//);
  for (const entry of ["kernel", "shell", "de", "pawlang", "docs", "home"]) {
    assert.ok(out.includes(entry), "dir missing " + entry);
  }
});
check("dir subdir, cd, pwd, dir file, bad path", () => {
  const s = fixedShell();
  assert.match(s.execute("dir shell").output, /pawos-shell\.js/);
  assert.strictEqual(s.execute("cd shell").status, 0);
  assert.strictEqual(s.execute("pwd").output, "paw:/shell");
  assert.strictEqual(s.execute("cd ..").status, 0);
  assert.strictEqual(s.execute("pwd").output, "paw:/");
  assert.match(s.execute("dir home/puppy.txt").output, /woof/);
  assert.strictEqual(s.execute("dir nope").status, 1);
  assert.strictEqual(s.execute("cd nope").status, 1);
});
check("dir glob matches virtual files and directories", () => {
  const s = fixedShell();
  const files = s.execute("dir home/*.txt");
  assert.strictEqual(files.status, 0);
  assert.match(files.output, /woof\. welcome to PawOS/);
  assert.match(files.output, /PawOS is original/);
  const pawFiles = s.execute("dir shell/*.paw");
  assert.strictEqual(pawFiles.status, 0);
  assert.match(pawFiles.output, /shell\/boot\.paw/);
  assert.match(pawFiles.output, /shell\/kernel-bridge\.paw/);
  assert.doesNotMatch(pawFiles.output, /pawos-shell\.js/);
  assert.match(s.execute("dir shell/paw?*.paw").output, /pawlang-bridge\.paw/);
  assert.match(s.execute("dir paw:/pawnu/g?ep").output, /grep/);
  const miss = s.execute("dir home/*.missing");
  assert.strictEqual(miss.status, 1);
  assert.match(miss.output, /no matches/);
});
check("echo plain, quoted and status", () => {
  const s = fixedShell();
  assert.strictEqual(s.execute("echo hello paw").output, "hello paw");
  assert.strictEqual(s.execute('echo "hi there" puppy').output, "hi there puppy");
  s.execute("nope-cmd");
  assert.strictEqual(s.execute("echo $?").output, "127");
});
check("shell variables set, overwrite, unset, expand, defaults, and empty values", () => {
  const s = fixedShell();
  assert.strictEqual(s.execute("set PET puppy").status, 0);
  assert.strictEqual(s.execute("set PET paw").status, 0);
  assert.strictEqual(s.execute("echo $PET ${PET}").output, "paw paw");
  assert.strictEqual(s.execute("echo ${MISSING:-fallback}").output, "fallback");
  assert.strictEqual(s.execute("set EMPTY \"\"").status, 0);
  assert.strictEqual(s.execute("echo ${EMPTY:-fallback}").output, "fallback");
  assert.match(s.execute("env").output, /PET=paw/);
  assert.strictEqual(s.execute("unset PET").status, 0);
  assert.strictEqual(s.execute("unset ABSENT").status, 0);
  assert.strictEqual(s.execute("echo ${PET:-gone}").output, "gone");
  assert.strictEqual(s.execute("set 9BAD nope").status, 2);
  assert.match(s.execute("set 9BAD nope").output, /paw: set:/);
});
check("scripts inherit exported variables in isolated shell sessions", () => {
  const s = fixedShell();
  s.execute("set PUBLIC visible");
  s.execute("export PUBLIC");
  s.execute("set PRIVATE hidden");
  s.execute('write home/env.pawsh "echo $PUBLIC ${PRIVATE:-isolated}"');
  assert.strictEqual(s.execute("run home/env.pawsh").output, "visible isolated");
  assert.strictEqual(s.execute("echo $PRIVATE").output, "hidden");
  const other = fixedShell();
  assert.strictEqual(other.execute("env").output, "");
});
check("append redirection writes and appends within the PawOS volume", () => {
  const s = fixedShell();
  assert.strictEqual(s.execute("echo first >> home/notes.txt").output, "");
  assert.strictEqual(s.execute('echo "second >> safely quoted" >> home/notes.txt').output, "");
  const contents = s.execute("dir home/notes.txt").output;
  assert.match(contents, /PawOS is original Antler & Paw Labs work\.\nfirst\nsecond >> safely quoted/);
  assert.strictEqual(s.execute("echo >> home/new.txt").output, "");
  assert.match(s.execute("dir home/new.txt").output, /home\/new\.txt \(PawOS file/);
});
check("append redirection rejects missing target and invalid destinations", () => {
  const s = fixedShell();
  assert.strictEqual(s.execute("echo hi >>").status, 2);
  assert.strictEqual(s.execute("echo hi >> home/missing/file.txt").status, 1);
  assert.strictEqual(s.execute("echo hi >> nope/*").status, 1);
});
check("VFS file and directory commands create, read, replace and remove files", () => {
  const s = fixedShell();
  assert.strictEqual(s.execute("mkdir home/work").status, 0);
  assert.match(s.execute("dir home").output, /work/);
  assert.strictEqual(s.execute('write home/work/brief.txt "pex i senis"').status, 0);
  assert.strictEqual(s.execute("type home/work/brief.txt").output, "pex i senis");
  assert.strictEqual(s.execute("write home/work/brief.txt revised notes").status, 0);
  assert.strictEqual(s.execute("dir home/work/brief.txt").output, "revised notes");
  assert.strictEqual(s.execute("del home/work/brief.txt").status, 0);
  assert.strictEqual(s.execute("type home/work/brief.txt").status, 1);
});
check("VFS commands handle multiple reads and reject invalid operations", () => {
  const s = fixedShell();
  assert.strictEqual(s.execute("type home/puppy.txt home/notes.txt").output,
    "woof. welcome to PawOS, puppy.\nPawOS is original Antler & Paw Labs work.");
  assert.strictEqual(s.execute("type").status, 2);
  assert.strictEqual(s.execute("write home/missing/file.txt nope").status, 1);
  assert.strictEqual(s.execute("mkdir home").status, 1);
  assert.strictEqual(s.execute("mkdir home/nope/child").status, 1);
  assert.strictEqual(s.execute("del home").status, 1);
  assert.strictEqual(s.execute("del pawnu/grep").status, 1);
  assert.strictEqual(s.execute("write home/*.txt blocked").status, 1);
  assert.strictEqual(s.execute("help type").status, 0);
  for (const cmd of ["type", "write", "mkdir", "del"]) assert.match(s.execute("help").output, new RegExp("\\b" + cmd + "\\b"));
});
check("pawlang eval arithmetic and strings", () => {
  const s = fixedShell();
  assert.strictEqual(s.execute('pawlang eval "6 * 7"').output, "42");
  assert.strictEqual(s.execute('pawlang eval "(40 + 2) % 10"').output, "2");
  assert.strictEqual(s.execute('pawlang eval "hi " + "paw"').output, "hi paw");
  assert.strictEqual(s.execute('pawlang eval "1 / 0"').status, 1);
  assert.match(s.execute("pawlang ver").output, /PawLang bridge/);
});
check("pawlang repl mode, let, vars, quit back to paw>", () => {
  const s = fixedShell();
  s.execute("pawlang repl");
  assert.strictEqual(s.prompt(), "pawlang> ");
  s.execute("let x: int = 40;");
  assert.strictEqual(s.execute("x + 2").output, "42");
  assert.match(s.execute(":vars").output, /x = 42|x = 40/);
  assert.match(s.execute('print("woof")').output, /woof/);
  assert.match(s.execute("nope + 1").output, /pawlang error/);
  s.execute(":quit");
  assert.strictEqual(s.prompt(), "paw> ");
});
check("pawlang file routing and bad subcommand", () => {
  const s = fixedShell();
  assert.match(s.execute("pawlang pawlang/examples/hello.paw").output, /queued for the PawLang runtime/);
  assert.strictEqual(s.execute("pawlang nope.paw").status, 1);
  assert.strictEqual(s.execute("pawlang frobnicate").status, 1);
});
check("de status start stop", () => {
  const s = fixedShell();
  assert.match(s.execute("de status").output, /stopped/);
  assert.match(s.execute("de start").output, /started/);
  assert.match(s.execute("de").output, /running/);
  assert.match(s.execute("de stop").output, /stopped/);
  assert.strictEqual(s.execute("de nope").status, 1);
});
check("kernel status tasks mem", () => {
  const s = fixedShell();
  assert.match(s.execute("kernel").output, /PawKernel 0\.1\.0/);
  const tasks = s.execute("kernel tasks").output;
  assert.match(tasks, /paw-shell/);
  assert.match(tasks, /paw-de/);
  assert.match(s.execute("kernel mem").output, /paw memory/);
  assert.strictEqual(s.execute("kernel nope").status, 1);
});
check("clear emits ansi clear", () => {
  const r = fixedShell().execute("clear");
  assert.strictEqual(r.clear, true);
  assert.ok(r.output.includes("\x1b[2J"));
});
check("date uses injected clock", () => {
  assert.strictEqual(fixedShell().execute("date").output, "2026-12-26 23:30:05");
});
check("ostatnie displays earlier commands with their history numbers", () => {
  const s = createShell();
  assert.strictEqual(s.execute("ostatnie").output, "");
  s.execute("echo first");
  s.execute("ver");
  assert.strictEqual(s.execute("ostatnie 1").output, "   3  ver");
  assert.strictEqual(s.execute("ostatnie 100").output,
    "   1  ostatnie\n   2  echo first\n   3  ver\n   4  ostatnie 1");
  for (let i = 0; i < 12; i++) s.execute("echo " + i);
  const lines = s.execute("ostatnie").output.split("\n");
  assert.strictEqual(lines.length, 10);
  assert.match(lines[0], /echo 2$/);
  assert.match(lines[9], /echo 11$/);
});
check("ostatnie rejects invalid limits and extra arguments in Polish", () => {
  const s = createShell();
  for (const command of ["ostatnie 0", "ostatnie 101", "ostatnie -1", "ostatnie 1.5",
    "ostatnie abc", "ostatnie 1 2", 'ostatnie ""']) {
    const result = s.execute(command);
    assert.strictEqual(result.status, 2);
    assert.match(result.output, /podaj jedną liczbę całkowitą od 1 do 100/);
  }
});
check("ostatnie works in the command-line shell", () => {
  const output = execFileSync(process.execPath, [path.join(shellDir, "pawos-shell.js"), "-c", "echo one; ver; ostatnie 2"], { encoding: "utf8" });
  assert.match(output, /1  echo one\n\s*2  ver/);
});
check("history records, numbers and clears", () => {
  const s = fixedShell();
  s.execute("ver");
  s.execute("echo hi");
  const out = s.execute("history").output;
  assert.match(out, /1 {2}ver/);
  assert.match(out, /2 {2}echo hi/);
  assert.match(out, /3 {2}history/);
  s.execute("history clear");
  assert.deepStrictEqual(s.history(), []);
});
check("history Polish options number, limit, search and clear the shared buffer", () => {
  const buffer = [];
  const s = createShell({ history: buffer });
  s.execute("echo First");
  s.execute("ver");
  s.execute("echo fIRST again");
  assert.deepStrictEqual(buffer, ["echo fIRST again", "ver", "echo First"]);
  const limited = s.execute("history 2");
  assert.match(limited.output, /^\s*2  ver\n\s*3  echo fIRST again$/);
  const found = s.execute("history --szukaj FIRST");
  assert.match(found.output, /^\s*1  echo First$/m);
  assert.match(found.output, /^\s*3  echo fIRST again$/m);
  assert.doesNotMatch(found.output, /history --szukaj|\bver\b/);
  assert.strictEqual(s.execute("history --czysc").status, 0);
  assert.deepStrictEqual(buffer, []);
  assert.deepStrictEqual(s.history(), []);
  assert.match(s.execute("history").output, /^\s*1  history$/);
});
check("history retains only the newest 500 commands", () => {
  const s = fixedShell();
  for (let i = 0; i < HISTORY_LIMIT + 3; i++) s.execute("echo item" + i);
  const entries = s.history();
  assert.strictEqual(entries.length, HISTORY_LIMIT);
  assert.strictEqual(entries[0], "echo item3");
  assert.strictEqual(entries[entries.length - 1], "echo item502");
  const displayed = s.execute("history").output;
  assert.match(displayed, /^\s*1\s+echo item4/m);
  assert.match(displayed, new RegExp("^\\s*" + HISTORY_LIMIT + "  history$", "m"));
});
check("history searches case-insensitively and preserves buffer numbers", () => {
  const s = fixedShell();
  s.execute("ver");
  s.execute("echo first");
  s.execute("pwd");
  s.execute("echo second");
  const found = s.execute("history --find ECHO");
  assert.strictEqual(found.status, 0);
  assert.match(found.output, /^\s*2  echo first$/m);
  assert.match(found.output, /^\s*4  echo second$/m);
  assert.doesNotMatch(found.output, /\bver\b|\bpwd\b/);
});
check("history --last limits results, including after search", () => {
  const s = fixedShell();
  s.execute("echo match one");
  s.execute("ver");
  s.execute("echo match two");
  s.execute("pwd");
  const all = s.execute("history --last 2");
  assert.match(all.output, /echo match two/);
  assert.match(all.output, /^\s*4  pwd$/m);
  assert.doesNotMatch(all.output, /match one|\bver\b/);
  const filtered = s.execute("history --find match --last 1");
  assert.match(filtered.output, /echo match two/);
  assert.doesNotMatch(filtered.output, /echo match one/);
});
check("history filters by prefix before applying the limit", () => {
  const s = fixedShell();
  s.execute("echo first");
  s.execute("ver");
  s.execute("ECHO second");
  s.execute("echo third");
  const found = s.execute('history --prefiks "echo " --last 2');
  assert.strictEqual(found.status, 0);
  assert.match(found.output, /^\s*3  ECHO second\n\s*4  echo third$/);
  assert.strictEqual(s.execute("history --prefix missing").output, "");
  assert.match(s.execute("history --prefix ver").output, /^\s*2  ver$/);
  for (const command of ["history --prefix", 'history --prefix ""',
    "history --prefix --last 2", "history --find echo --prefix echo"]) {
    assert.strictEqual(s.execute(command).status, 2, command);
  }
});
check("history rejects malformed limits and unknown options", () => {
  const s = fixedShell();
  for (const command of ["history --last 0", "history --last 501", "history --last nope",
    "history --find", "history --what"]) {
    const result = s.execute(command);
    assert.strictEqual(result.status, 2, command);
    assert.match(result.output, /usage: history/);
  }
});
check("history search is available from the interactive CLI", () => {
  const out = execFileSync(process.execPath, [path.join(shellDir, "pawos-shell.js"), "-c",
    'echo needle; ver; history --find needle'], { encoding: "utf8" });
  assert.match(out, /^needle$/m);
  assert.match(out, /^\s*1  echo needle$/m);
  assert.doesNotMatch(out, /^\s*2  ver$/m);
});
check("unknown command is 127, blank line is quiet, exit flags", () => {
  const s = fixedShell();
  const bad = s.execute("frobnicate");
  assert.strictEqual(bad.status, 127);
  assert.match(bad.output, /unknown command/);
  assert.strictEqual(s.execute("   ").output, "");
  assert.strictEqual(s.execute("exit").exit, true);
});
check("unterminated quote is an error, not a crash", () => {
  assert.strictEqual(fixedShell().execute('echo "oops').status, 2);
});
check("paw spec files exist with main and key declarations", () => {
  const expected = {
    "boot.paw": ["boot_banner", "shell_task_id"],
    "shell.paw": ["paw> ", "history_limit", "history_usage"],
    "commands.paw": ["command_name", "command_id"],
    "vfs.paw": ["paw:/", "root_entry"],
    "pawlang-bridge.paw": ["pawlang> ", "is_paw_file"],
    "de-bridge.paw": ["de_state_name", "de_theme"],
    "kernel-bridge.paw": ["PawKernel", "task_name"],
  };
  for (const [file, needles] of Object.entries(expected)) {
    const text = fs.readFileSync(path.join(shellDir, file), "utf8");
    assert.match(text, /fn main\(\) -> int/, file + " has no main");
    for (const needle of needles) assert.ok(text.includes(needle), file + " missing " + needle);
    const open = (text.match(/\{/g) || []).length;
    const close = (text.match(/\}/g) || []).length;
    assert.strictEqual(open, close, file + " unbalanced braces");
  }
});
check("pilot shells out to nothing and needs no packages", () => {
  const src = fs.readFileSync(path.join(shellDir, "pawos-shell.js"), "utf8");
  assert.ok(!/child_process|execSync|spawnSync/.test(src), "pilot must not run host commands");
  const requires = [...src.matchAll(/require\("([^"]+)"\)/g)].map((m) => m[1]);
  assert.deepStrictEqual(requires, ["node:readline"]);
});
check("cli piped stdin shows banner, prompt and command output", () => {
  const out = execFileSync(process.execPath, [path.join(shellDir, "pawos-shell.js")], {
    input: "ver\necho woof from paw\nexit\n",
    encoding: "utf8",
  });
  assert.match(out, /PawOS 0\.1\.0/);
  assert.ok(out.includes("paw> "), "no paw> prompt in cli output");
  assert.match(out, /woof from paw/);
  assert.match(out, /bye from PawOS/);
});
check("cli -c and --version", () => {
  const oneShot = execFileSync(process.execPath,
    [path.join(shellDir, "pawos-shell.js"), "-c", "echo one; ver"], { encoding: "utf8" });
  assert.match(oneShot, /^one$/m);
  assert.match(oneShot, /Paw Shell 0\.1\.0/);
  const version = execFileSync(process.execPath,
    [path.join(shellDir, "pawos-shell.js"), "--version"], { encoding: "utf8" });
  assert.match(version, /PawOS 0\.1\.0/);
});

check("pawnu catalog lists text tools, no GNU", () => {
  const s = fixedShell();
  const out = s.execute("pawnu --list").output;
  for (const tool of ["grep", "sed", "awk", "find", "sort", "uniq", "cut", "tr"]) {
    assert.ok(out.split("\n").includes(tool), "pawnu missing " + tool);
  }
  assert.match(out, /no GNU/);
  assert.match(s.execute("dir pawnu").output, /grep/);
  assert.strictEqual(s.execute("pawnu grep").status, 0);
  assert.strictEqual(s.execute("pawnu nope").status, 1);
  assert.match(s.execute("help").output, /pawnu/);
});
check("cli -c keeps quoted and escaped semicolons in one command", () => {
  assert.deepStrictEqual(splitCommands('echo "a;b"; echo c'), ['echo "a;b"', " echo c"]);
  assert.deepStrictEqual(splitCommands("echo 'x;y'"), ["echo 'x;y'"]);
  assert.deepStrictEqual(splitCommands("echo a\\;b; ver"), ["echo a\\;b", " ver"]);
  const out = execFileSync(process.execPath,
    [path.join(shellDir, "pawos-shell.js"), "-c", 'echo "a;b"; echo done'], { encoding: "utf8" });
  assert.match(out, /^a;b$/m);
  assert.match(out, /^done$/m);
});
check("conditional parser ignores quoted and escaped operators", () => {
  assert.deepStrictEqual(splitConditional('echo "a && b" && ver'), [
    { command: 'echo "a && b" ', operator: "&&" }, { command: " ver", operator: null },
  ]);
  assert.deepStrictEqual(splitConditional("echo a\\||b || ver"), [
    { command: "echo a\\||b ", operator: "||" }, { command: " ver", operator: null },
  ]);
});
check("cli -c conditional execution short-circuits on command status", () => {
  const run = (script) => execFileSync(process.execPath,
    [path.join(shellDir, "pawos-shell.js"), "-c", script], { encoding: "utf8" });
  const success = run('nope || echo recovered && echo "a && b"');
  assert.match(success, /recovered/);
  assert.match(success, /a && b/);
  assert.doesNotMatch(success, /unknown command: echo/);
  const skipped = run("ver || echo skipped");
  assert.match(skipped, /Paw Shell 0\.1\.0/);
  assert.doesNotMatch(skipped, /skipped/);
  const status = require("node:child_process").spawnSync(process.execPath,
    [path.join(shellDir, "pawos-shell.js"), "-c", "nope && echo skipped"], { encoding: "utf8" });
  assert.strictEqual(status.status, 127);
  assert.doesNotMatch(status.stdout, /skipped/);
});
console.log("passed " + pass + ", failed " + fail);
process.exitCode = fail === 0 ? 0 : 1;

