#!/usr/bin/env node
// PawOS Shell pilot - developed by Antler & Paw Labs.
// DAO #875 and #876: fully original PawOS. No Linux, BSD or GNU core,
// and this pilot does not shell out to any host core utilities either.
// Node is only the transitional host that runs this pilot today; the
// PawLang spec in shell/*.paw is the native target. The virtual volume,
// kernel service and desktop service below are pilot stand-ins for the
// real PawOS services, reached through the same command surface.
"use strict";

const VERSION = "0.1.0";
const PROMPT = "paw> ";
const PAWLANG_PROMPT = "pawlang> ";
const HISTORY_LIMIT = 500;

// Virtual PawOS volume. `dir` walks this tree, never the host disk,
// so the pilot behaves the same on every machine and leaks nothing.
const VOLUME = {
  "": ["kernel", "shell", "de", "pawlang", "pawnu", "docs", "home"],
  pawnu: ["cat", "ls", "cp", "mv", "rm", "mkdir", "echo", "pwd",
    "touch", "head", "tail", "wc", "grep", "sed", "awk", "find",
    "sort", "uniq", "cut", "tr"],
  kernel: ["pawkernel.paw", "tasks.paw", "memory.paw"],
  shell: ["boot.paw", "shell.paw", "commands.paw", "vfs.paw",
    "pawlang-bridge.paw", "de-bridge.paw", "kernel-bridge.paw",
    "pawos-shell.js"],
  de: ["desktop.paw", "window.paw", "theme.paw"],
  pawlang: ["pawc.paw", "runtime.paw", "examples"],
  "pawlang/examples": ["hello.paw", "swarm-os.paw"],
  docs: ["shell.md", "kernel.md", "de.md"],
  home: ["puppy.txt", "notes.txt"],
};
const FILES = {
  "home/puppy.txt": "woof. welcome to PawOS, puppy.",
  "home/notes.txt": "PawOS is original Antler & Paw Labs work.",
};

const HELP = [
  ["check [-n] <file>", "validate a Paw Shell script without running it (-n numbers lines)"],
  ["help [command]", "show this list, or detail for one command"],
  ["ver", "print PawOS and Paw Shell version"],
  ["dir [path]", "list PawOS paths; * and ? match one path component"],
  ["cd [path]", "change directory inside the PawOS volume"],
  ["pwd", "print the current PawOS directory"],
  ["echo [text...]", "print text ($? is the last status)"],
  ["set <VAR> <value...>", "set a shell variable"],
  ["unset <VAR>", "remove a shell variable"],
  ["env", "list shell variables"],
  ["export <VAR>", "pass a variable to scripts"],
  ["run <file>", "run a Paw Shell script with exported variables"],
  ["type <file...>", "print PawOS file contents"],
  ["write <file> <text...>", "replace a PawOS file's contents"],
  ["mkdir <directory>", "create a directory on the PawOS volume"],
  ["del <file>", "remove a PawOS file"],
  ["pawlang [eval <expr>|repl|ver]", "PawLang bridge: eval, REPL, version"],
  ["de [status|start|stop]", "desktop environment service bridge"],
  ["kernel [status|tasks|mem]", "PawKernel service bridge"],
  ["pawnu [--list|TOOL ...]", "PawNU core utilities catalog (original, no GNU)"],
  ["clear", "clear the screen"],
  ["date", "print the current date and time"],
  ["ostatnie [N]", "show the last N earlier commands (default 10, max 100)"],
  ["history [N|--szukaj TEXT|--prefiks TEXT|--czysc]", "search, limit, or clear command history (max 500 entries)"],
  ["exit", "leave Paw Shell"],
];

function tokenize(line) {
  const tokens = [];
  let cur = "";
  let quote = null;
  let started = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === quote) { quote = null; }
      else if (ch === "\\" && quote === '"' && i + 1 < line.length) { cur += line[++i]; }
      else { cur += ch; }
    } else if (ch === '"' || ch === "'") { quote = ch; started = true; }
    else if (ch === "\\" && i + 1 < line.length) { cur += line[++i]; started = true; }
    else if (ch === " " || ch === "\t") {
      if (started || cur.length) { tokens.push(cur); cur = ""; started = false; }
    } else { cur += ch; started = true; }
  }
  if (quote) return { error: "unterminated quote" };
  if (started || cur.length) tokens.push(cur);
  return { tokens };
}

// Tiny original PawLang expression evaluator for the pilot bridge.
// Integers, strings, + - * / %, parentheses, variables, print/say.
// The native bridge calls the real PawLang runtime service instead.
function evalPawlang(src, vars) {
  const toks = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === " " || ch === "\t") { i++; continue; }
    if (ch >= "0" && ch <= "9") {
      let n = "";
      while (i < src.length && src[i] >= "0" && src[i] <= "9") n += src[i++];
      toks.push({ t: "num", v: parseInt(n, 10) });
    } else if (ch === '"') {
      let s = ""; i++;
      while (i < src.length && src[i] !== '"') {
        if (src[i] === "\\" && i + 1 < src.length) i++;
        s += src[i++];
      }
      if (i >= src.length) throw new Error("unterminated string");
      i++; toks.push({ t: "str", v: s });
    } else if (/[A-Za-z_]/.test(ch)) {
      let name = "";
      while (i < src.length && /[A-Za-z0-9_]/.test(src[i])) name += src[i++];
      toks.push({ t: "name", v: name });
    } else if ("+-*/%()".includes(ch)) { toks.push({ t: ch }); i++; }
    else throw new Error("unexpected character: " + ch);
  }
  let pos = 0;
  const peek = () => toks[pos];
  function primary() {
    const tok = toks[pos++];
    if (!tok) throw new Error("unexpected end of expression");
    if (tok.t === "num" || tok.t === "str") return tok.v;
    if (tok.t === "-") return -primary();
    if (tok.t === "(") {
      const v = expr();
      if (!peek() || peek().t !== ")") throw new Error("missing )");
      pos++; return v;
    }
    if (tok.t === "name") {
      if (peek() && peek().t === "(") {
        pos++;
        const arg = expr();
        if (!peek() || peek().t !== ")") throw new Error("missing )");
        pos++;
        if (tok.v === "print" || tok.v === "say") return { printed: String(arg) };
        if (tok.v === "len") return String(arg).length;
        if (tok.v === "int_to_str") return String(arg);
        throw new Error("unknown PawLang builtin in pilot: " + tok.v);
      }
      if (Object.prototype.hasOwnProperty.call(vars, tok.v)) return vars[tok.v];
      throw new Error("unknown name: " + tok.v);
    }
    throw new Error("unexpected token: " + tok.t);
  }
  function term() {
    let v = primary();
    while (peek() && ["*", "/", "%"].includes(peek().t)) {
      const op = toks[pos++].t;
      const rhs = primary();
      if ((op === "/" || op === "%") && rhs === 0) throw new Error("division by zero");
      v = op === "*" ? v * rhs : op === "/" ? Math.trunc(v / rhs) : v % rhs;
    }
    return v;
  }
  function expr() {
    let v = term();
    while (peek() && (peek().t === "+" || peek().t === "-")) {
      const op = toks[pos++].t;
      const rhs = term();
      v = op === "+" ? v + rhs : v - rhs;
    }
    return v;
  }
  const value = expr();
  if (pos < toks.length) throw new Error("trailing input after expression");
  return value;
}

function createShell(options) {
  const opts = options || {};
  const now = opts.now || (() => new Date());
  const startedAt = now().getTime();
  const state = {
    cwd: "",
    history: opts.history || [], // newest first, as used by readline
    lastStatus: 0,
    deRunning: false,
    pawlangVars: {},
    vars: Object.create(null),
    exported: new Set(Object.keys(opts.env || {}).filter((name) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(name))),
    files: { ...FILES },
    mode: "shell", // or "pawlang"
  };
  for (const name of state.exported) state.vars[name] = String(opts.env[name]);

  function expandVariables(value) {
    return value.replace(/\$\?|\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}|\$([A-Za-z_][A-Za-z0-9_]*)/g,
      (whole, bracedName, fallback, plainName) => {
        if (whole === "$?") return String(state.lastStatus);
        const name = bracedName || plainName;
        const present = Object.prototype.hasOwnProperty.call(state.vars, name);
        const current = present ? state.vars[name] : "";
        return fallback !== undefined && current === "" ? fallback : current;
      });
  }

  function banner() {
    return [
      "========================================",
      " PawOS " + VERSION + " - Antler & Paw Labs",
      " PawKernel + Paw Shell, fully original",
      "========================================",
      "[ ok ] pawkernel service",
      "[ ok ] paw volume paw:/ mounted",
      "[ ok ] pawlang runtime bridge",
      "[ ok ] desktop service (stopped, try: de start)",
      "Type help for commands. Puppy on duty, woof.",
    ].join("\n");
  }

  function resolve(pathArg) {
    if (!pathArg || pathArg === "." || pathArg === "paw:/" || pathArg === "/") {
      return pathArg ? "" : state.cwd;
    }
    let p = pathArg.replace(/^paw:\//, "").replace(/^\//, "").replace(/\/$/, "");
    const parts = (p.startsWith("../") || p === ".." || !p.includes("/") && state.cwd && !VOLUME[p] && !VOLUME[state.cwd + "/" + p])
      ? state.cwd.split("/").filter(Boolean) : [];
    // Relative names resolve under cwd first when they exist there.
    if (state.cwd && VOLUME[state.cwd + "/" + p]) return state.cwd + "/" + p;
    for (const part of p.split("/")) {
      if (part === "..") parts.pop();
      else if (part && part !== ".") parts.push(part);
    }
    return parts.join("/");
  }

  function isDir(path) { return Object.prototype.hasOwnProperty.call(VOLUME, path); }
  function isFile(path) {
    if (Object.prototype.hasOwnProperty.call(state.files, path)) return true;
    const slash = path.lastIndexOf("/");
    const parent = slash < 0 ? "" : path.slice(0, slash);
    const name = slash < 0 ? path : path.slice(slash + 1);
    return isDir(parent) && VOLUME[parent].includes(name) && !isDir(path);
  }

  function parentPath(path) {
    const slash = path.lastIndexOf("/");
    return slash < 0 ? "" : path.slice(0, slash);
  }

  function validNewName(path) {
    const name = path.slice(path.lastIndexOf("/") + 1);
    return Boolean(name) && name !== "." && name !== ".." && !/[\\:*?]/.test(name);
  }

  // Match one path component at a time; wildcards never cross a slash.
  // Results are derived only from the PawOS virtual volume.
  function expandPath(pattern) {
    const absolute = pattern.startsWith("paw:/") || pattern.startsWith("/");
    const raw = pattern.replace(/^paw:\//, "").replace(/^\//, "");
    const parts = raw.split("/").filter((part) => part !== "" && part !== ".");
    let candidates = [absolute ? "" : state.cwd];
    for (const part of parts) {
      if (part === "..") {
        candidates = candidates.map((base) => base.split("/").filter(Boolean).slice(0, -1).join("/"));
        continue;
      }
      const regexSource = [...part].map((ch) => ch === "*" ? ".*" : ch === "?" ? "." :
        /[.+^${}()|[\]\\]/.test(ch) ? "\\" + ch : ch).join("");
      const regex = new RegExp("^" + regexSource + "$");
      const next = [];
      for (const base of candidates) {
        const dir = base;
        if (!isDir(dir)) continue;
        for (const name of VOLUME[dir]) {
          if (!regex.test(name)) continue;
          const child = dir ? dir + "/" + name : name;
          next.push(child);
        }
      }
      candidates = next;
    }
    return candidates;
  }

  function pawlangLine(line) {
    const trimmed = line.trim();
    if (trimmed === ":quit" || trimmed === ":exit") {
      state.mode = "shell";
      return { output: "back to paw shell", status: 0 };
    }
    if (trimmed === ":help") {
      return { output: "pawlang repl: expressions, let x: int = 40;, print(\"hi\"), :vars, :quit", status: 0 };
    }
    if (trimmed === ":vars") {
      const names = Object.keys(state.pawlangVars);
      return { output: names.length ? names.map((n) => n + " = " + state.pawlangVars[n]).join("\n") : "(no variables)", status: 0 };
    }
    const letMatch = trimmed.match(/^let\s+([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(int|string|bool)\s*=\s*(.+?);?$/);
    try {
      if (letMatch) {
        const value = evalPawlang(letMatch[3], state.pawlangVars);
        state.pawlangVars[letMatch[1]] = value;
        return { output: "", status: 0 };
      }
      const assign = trimmed.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+?);?$/);
      if (assign && Object.prototype.hasOwnProperty.call(state.pawlangVars, assign[1])) {
        state.pawlangVars[assign[1]] = evalPawlang(assign[2], state.pawlangVars);
        return { output: "", status: 0 };
      }
      const value = evalPawlang(trimmed.replace(/;$/, ""), state.pawlangVars);
      if (value && typeof value === "object" && "printed" in value) {
        return { output: value.printed, status: 0 };
      }
      return { output: String(value), status: 0 };
    } catch (err) {
      return { output: "pawlang error: " + err.message, status: 1 };
    }
  }

  // Validate script structure without executing commands or changing VFS state.
  // pex and senis keep this small parser aligned with the native shell spec.
  function validateScript(source) {
    const problems = [];
    const lines = String(source).split(/\r?\n/);
    lines.forEach((line, index) => {
      const trimmedLine = line.trim();
      if (!trimmedLine || trimmedLine.startsWith("#")) return;
      const groups = splitCommands(line);
      for (const group of groups) {
        if (!group.trim() && groups.length === 1) continue;
        if (!group.trim()) {
          problems.push((index + 1) + ": empty command between separators");
          continue;
        }
        const parts = splitConditional(group);
        for (let i = 0; i < parts.length; i++) {
          const part = parts[i];
          const parsed = tokenize(part.command.trim());
          if (parsed.error) problems.push((index + 1) + ": " + parsed.error);
          else if (!parsed.tokens.length) problems.push((index + 1) + ": empty command around conditional operator");
          if (part.operator && i === parts.length - 1) problems.push((index + 1) + ": missing command after " + part.operator);
        }
      }
    });
    return problems;
  }

  function execute(rawLine, alreadyRecorded = false) {
    const line = String(rawLine == null ? "" : rawLine);
    const trimmed = line.trim();
    if (!trimmed) return { output: "", status: state.lastStatus, exit: false };
    if (!alreadyRecorded) {
      state.history.unshift(trimmed);
      if (state.history.length > HISTORY_LIMIT) state.history.pop();
    }

    if (state.mode === "pawlang") {
      const r = pawlangLine(trimmed);
      state.lastStatus = r.status;
      return { output: r.output, status: r.status, exit: false };
    }

    // Append redirection is recognized only outside quotes and escapes.
    let appendAt = -1;
    let quote = null;
    for (let i = 0; i < trimmed.length - 1; i++) {
      const ch = trimmed[i];
      if (quote) {
        if (ch === "\\" && quote === '"') i++;
        else if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") quote = ch;
      else if (ch === "\\") i++;
      else if (ch === ">" && trimmed[i + 1] === ">") { appendAt = i; break; }
    }
    let redirectPath = null;
    if (appendAt >= 0) {
      const target = tokenize(trimmed.slice(appendAt + 2).trim());
      if (target.error || target.tokens.length !== 1 || !target.tokens[0]) {
        state.lastStatus = 2;
        return { output: "paw: >> requires one PawOS file path", status: 2, exit: false };
      }
      redirectPath = resolve(target.tokens[0]);
      const slash = redirectPath.lastIndexOf("/");
      const parent = slash < 0 ? "" : redirectPath.slice(0, slash);
      if (!isDir(parent) || isDir(redirectPath) || /[*?]/.test(target.tokens[0])) {
        state.lastStatus = 1;
        return { output: "paw: >>: invalid PawOS file path: " + target.tokens[0], status: 1, exit: false };
      }
    }
    const commandLine = appendAt >= 0 ? trimmed.slice(0, appendAt).trim() : trimmed;
    if (!commandLine) {
      state.lastStatus = 2;
      return { output: "paw: >> requires a command", status: 2, exit: false };
    }
    const parsed = tokenize(commandLine);
    if (parsed.error) {
      state.lastStatus = 2;
      return { output: "paw: " + parsed.error, status: 2, exit: false };
    }
    const tokens = parsed.tokens;
    const cmd = tokens[0].toLowerCase();
    const args = tokens.slice(1);
    let result;

    switch (cmd) {
      case "help": {
        if (args[0]) {
          const row = HELP.find((h) => h[0].split(" ")[0] === args[0].toLowerCase());
          result = row
            ? { output: row[0] + " - " + row[1], status: 0 }
            : { output: "paw: no help for " + args[0], status: 1 };
        } else {
          result = {
            output: "Paw Shell commands:\n" +
              HELP.map((h) => "  " + h[0].padEnd(34) + h[1]).join("\n"),
            status: 0,
          };
        }
        break;
      }
      case "ver":
      case "version":
        result = { output: "PawOS " + VERSION + " / Paw Shell " + VERSION +
          " - developed by Antler & Paw Labs (original, no Linux/BSD/GNU core)", status: 0 };
        break;
      case "dir": {
        const pattern = args[0] || "";
        const matches = /[*?]/.test(pattern) ? expandPath(pattern) : [resolve(pattern)];
        if (/[*?]/.test(pattern)) {
          if (matches.length === 0) {
            result = { output: "paw: dir: no matches: " + pattern, status: 1 };
          } else {
            result = { output: matches.map((target) => {
              if (isDir(target)) {
                const entries = VOLUME[target].map((name) => {
                  const child = target ? target + "/" + name : name;
                  return (isDir(child) ? "[dir]  " : "       ") + name;
                });
                return "Directory of paw:/" + target + "\n" + entries.join("\n") + "\n" + entries.length + " entries";
              }
              return state.files[target] ? state.files[target] : target + " (PawOS file, empty or contents unavailable in pilot)";
            }).join("\n"), status: 0 };
          }
          break;
        }
        const target = matches[0];
        if (isDir(target)) {
          const entries = VOLUME[target].map((name) => {
            const child = target ? target + "/" + name : name;
            return (isDir(child) ? "[dir]  " : "       ") + name;
          });
          result = { output: "Directory of paw:/" + target + "\n" + entries.join("\n") +
            "\n" + entries.length + " entries", status: 0 };
        } else if (isFile(target)) {
          result = { output: state.files[target] ? state.files[target] : target + " (PawOS file, empty or contents unavailable in pilot)", status: 0 };
        } else {
          result = { output: "paw: dir: no such PawOS path: " + (args[0] || target), status: 1 };
        }
        break;
      }
      case "cd": {
        const target = args[0] ? resolve(args[0]) : "";
        if (isDir(target)) { state.cwd = target; result = { output: "", status: 0 }; }
        else result = { output: "paw: cd: no such PawOS directory: " + args[0], status: 1 };
        break;
      }
      case "pwd":
        result = { output: "paw:/" + state.cwd, status: 0 };
        break;
      case "echo":
        result = { output: args.map(expandVariables).join(" "), status: 0 };
        break;
      case "set": {
        const name = args[0];
        if (args.length < 2 || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name || "")) {
          result = { output: "paw: set: użycie: set <NAZWA> <wartość>", status: 2 };
        } else { state.vars[name] = args.slice(1).join(" "); result = { output: "", status: 0 }; }
        break;
      }
      case "unset": {
        const name = args[0];
        if (args.length !== 1 || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name || "")) {
          result = { output: "paw: unset: użycie: unset <NAZWA>", status: 2 };
        } else { delete state.vars[name]; state.exported.delete(name); result = { output: "", status: 0 }; }
        break;
      }
      case "env": {
        result = { output: Object.keys(state.vars).sort().map((name) => name + "=" + state.vars[name]).join("\n"), status: 0 };
        break;
      }
      case "export": {
        const name = args[0];
        if (args.length !== 1 || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name || "")) {
          result = { output: "paw: export: użycie: export <NAZWA>", status: 2 };
        } else if (!Object.prototype.hasOwnProperty.call(state.vars, name)) {
          result = { output: "paw: export: zmienna nie istnieje: " + name, status: 1 };
        } else { state.exported.add(name); result = { output: "", status: 0 }; }
        break;
      }
      case "run": {
        if (args.length !== 1) { result = { output: "paw: run: użycie: run <plik>", status: 2 }; break; }
        const target = resolve(args[0]);
        if (!Object.prototype.hasOwnProperty.call(state.files, target)) {
          result = { output: "paw: run: brak pliku PawOS: " + args[0], status: 1 }; break;
        }
        const child = createShell({ now, env: Object.fromEntries([...state.exported].map((name) => [name, state.vars[name]])) });
        const outputs = [];
        let childStatus = 0;
        for (const sourceLine of state.files[target].split(/\r?\n/)) {
          const runLine = sourceLine.trim();
          if (!runLine || runLine.startsWith("#")) continue;
          const runResult = child.execute(runLine);
          if (runResult.output) outputs.push(runResult.output);
          childStatus = runResult.status;
          if (runResult.exit) break;
        }
        result = { output: outputs.join("\n"), status: childStatus };
        break;
      }
      case "type": {
        if (args.length === 0) { result = { output: "paw: type: expected one or more PawOS file paths", status: 2 }; break; }
        const files = [];
        for (const arg of args) {
          const target = resolve(arg);
          if (!isFile(target)) {
            result = { output: "paw: type: no such PawOS file: " + arg, status: 1 };
            break;
          }
          if (!Object.prototype.hasOwnProperty.call(state.files, target)) {
            result = { output: "paw: type: file contents unavailable in pilot: " + arg, status: 1 };
            break;
          }
          files.push(state.files[target]);
        }
        if (!result) result = { output: files.join("\n"), status: 0 };
        break;
      }
      case "write": {
        if (args.length < 2) { result = { output: "paw: write: usage: write <file> <text...>", status: 2 }; break; }
        const target = resolve(args[0]);
        const parent = parentPath(target);
        if (!validNewName(target) || !isDir(parent) || isDir(target) ||
            (isFile(target) && !Object.prototype.hasOwnProperty.call(state.files, target))) {
          result = { output: "paw: write: invalid PawOS file path: " + args[0], status: 1 };
        } else {
          state.files[target] = args.slice(1).join(" ");
          result = { output: "", status: 0 };
        }
        break;
      }
      case "mkdir": {
        if (args.length !== 1) { result = { output: "paw: mkdir: usage: mkdir <directory>", status: 2 }; break; }
        const target = resolve(args[0]);
        if (!validNewName(target) || !isDir(parentPath(target)) || isDir(target) || isFile(target)) {
          result = { output: "paw: mkdir: invalid or existing PawOS directory: " + args[0], status: 1 };
        } else {
          VOLUME[target] = [];
          VOLUME[parentPath(target)].push(target.slice(target.lastIndexOf("/") + 1));
          result = { output: "", status: 0 };
        }
        break;
      }
      case "del": {
        if (args.length !== 1) { result = { output: "paw: del: usage: del <file>", status: 2 }; break; }
        const target = resolve(args[0]);
        if (isDir(target) || !Object.prototype.hasOwnProperty.call(state.files, target)) {
          result = { output: "paw: del: no such removable PawOS file: " + args[0], status: 1 };
        } else {
          delete state.files[target];
          result = { output: "", status: 0 };
        }
        break;
      }
      case "pawlang": {
        const sub = (args[0] || "").toLowerCase();
        if (!sub || sub === "repl") {
          state.mode = "pawlang";
          result = { output: "PawLang REPL (pilot subset) - :help, :quit", status: 0 };
        } else if (sub === "eval") {
          let src = trimmed.replace(/^pawlang\s+eval\s+/i, "");
          // Strip one wrapping quote pair only: pawlang eval "6 * 7".
          // A string expression keeps its quotes: pawlang eval "hi " + "paw".
          if (src.length >= 2 && src.startsWith('"') && src.endsWith('"') &&
              !src.slice(1, -1).includes('"')) {
            src = src.slice(1, -1);
          }
          try {
            const value = evalPawlang(src, state.pawlangVars);
            result = { output: value && typeof value === "object" ? value.printed : String(value), status: 0 };
          } catch (err) {
            result = { output: "pawlang error: " + err.message, status: 1 };
          }
        } else if (sub === "ver" || sub === "version") {
          result = { output: "PawLang bridge " + VERSION + " - self-hosted pawc is the native runtime", status: 0 };
        } else if (sub === "help") {
          result = { output: "pawlang repl | pawlang eval <expr> | pawlang ver", status: 0 };
        } else if (sub.endsWith(".paw")) {
          const target = resolve(args[0]);
          result = isFile(target)
            ? { output: "pawlang: " + target + " queued for the PawLang runtime service (pilot does not compile)", status: 0 }
            : { output: "paw: pawlang: no such PawOS file: " + args[0], status: 1 };
        } else {
          result = { output: "paw: pawlang: unknown subcommand: " + args[0] + " (try pawlang help)", status: 1 };
        }
        break;
      }
      case "de": {
        const sub = (args[0] || "status").toLowerCase();
        if (sub === "status") {
          result = { output: "desktop service: " + (state.deRunning ? "running (paw-de session 1)" : "stopped") +
            "\ntheme: paw, windows: " + (state.deRunning ? "1 (shell)" : "0"), status: 0 };
        } else if (sub === "start") {
          state.deRunning = true;
          result = { output: "desktop service started (pilot session, native DE takes over on PawOS)", status: 0 };
        } else if (sub === "stop") {
          state.deRunning = false;
          result = { output: "desktop service stopped", status: 0 };
        } else if (sub === "help") {
          result = { output: "de status | de start | de stop", status: 0 };
        } else {
          result = { output: "paw: de: unknown subcommand: " + args[0] + " (try de help)", status: 1 };
        }
        break;
      }
      case "kernel": {
        const sub = (args[0] || "status").toLowerCase();
        const uptime = Math.max(0, Math.floor((now().getTime() - startedAt) / 1000));
        if (sub === "status" || sub === "info") {
          result = { output: "PawKernel " + VERSION + " (original Antler & Paw Labs kernel)\n" +
            "uptime: " + uptime + "s, tasks: 3, shell pid: 1", status: 0 };
        } else if (sub === "tasks") {
          result = { output: "pid  name       state\n1    paw-shell  running\n2    pawlang    " +
            (state.mode === "pawlang" ? "running" : "idle") + "\n3    paw-de     " +
            (state.deRunning ? "running" : "stopped"), status: 0 };
        } else if (sub === "mem") {
          result = { output: "paw memory: shell 2 MiB, pawlang 4 MiB, de " +
            (state.deRunning ? "16 MiB" : "0 MiB") + " (pilot counters)", status: 0 };
        } else if (sub === "help") {
          result = { output: "kernel status | kernel tasks | kernel mem", status: 0 };
        } else {
          result = { output: "paw: kernel: unknown subcommand: " + args[0] + " (try kernel help)", status: 1 };
        }
        break;
      }
      case "pawnu": {
        const tools = VOLUME.pawnu;
        const sub = (args[0] || "--list").toLowerCase();
        if (sub === "--list" || sub === "list" || sub === "help") {
          result = { output: "PawNU 0.2.0 - original core utilities by Antler & Paw Labs (no GNU)\n" +
            tools.join("\n") +
            "\nNative PawNU binaries run on the host pilot today (antlerpaw/pawnu); on PawOS they are system tools.", status: 0 };
        } else if (tools.includes(sub)) {
          result = { output: "pawnu " + sub + ": PawNU tool, original Antler & Paw Labs implementation (no GNU). " +
            "Run it in Paw Shell via the pawnu builtin or its PATH symlink; the PawOS pilot catalogs it at paw:/pawnu/" + sub + ".", status: 0 };
        } else {
          result = { output: "paw: pawnu: unknown tool: " + args[0] + " (try pawnu --list)", status: 1 };
        }
        break;
      }
      case "check": {
        let numbered = false;
        let fileArg = args[0];
        if (fileArg === "-n") { numbered = true; fileArg = args[1]; }
        if (!fileArg || (args.length > (numbered ? 2 : 1))) {
          result = { output: "paw: check: usage: check [-n] <file>", status: 2 };
          break;
        }
        const target = resolve(fileArg);
        if (!isFile(target) || !Object.prototype.hasOwnProperty.call(state.files, target)) {
          result = { output: "paw: check: no readable PawOS file: " + fileArg, status: 1 };
          break;
        }
        const source = state.files[target];
        const problems = validateScript(source);
        const shown = numbered ? source.split(/\r?\n/).map((line, i) => String(i + 1).padStart(4) + "  " + line).join("\n") : "";
        result = problems.length
          ? { output: (shown ? shown + "\n" : "") + "paw: check: " + target + ":\n" + problems.join("\n"), status: 2 }
          : { output: (shown ? shown + "\n" : "") + "paw: check: " + target + ": syntax ok (" + source.split(/\r?\n/).length + " lines)", status: 0 };
        break;
      }
      case "clear":
        result = { output: "\x1b[2J\x1b[H", status: 0, clear: true };
        break;
      case "date": {
        const d = now();
        const pad = (n) => String(n).padStart(2, "0");
        result = { output: d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) +
          " " + pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds()), status: 0 };
        break;
      }
      case "ostatnie": {
        const value = args.length ? args[0] : "10";
        if (args.length > 1 || !/^[0-9]+$/.test(value) || Number(value) < 1 || Number(value) > 100) {
          result = { output: "paw: ostatnie: podaj jedną liczbę całkowitą od 1 do 100", status: 2 };
        } else {
          const entries = state.history.slice().reverse().map((command, idx) => ({ command, number: idx + 1 }));
          result = { output: entries.slice(0, -1).slice(-Number(value))
            .map((entry) => String(entry.number).padStart(4) + "  " + entry.command).join("\n"), status: 0 };
        }
        break;
      }
      case "history": {
        if (args.length === 1 && (args[0].toLowerCase() === "clear" || args[0] === "--czysc")) {
          state.history.length = 0;
          result = { output: "history cleared", status: 0 };
        } else {
          let query = null;
          let prefix = false;
          let last = HISTORY_LIMIT;
          let invalid = null;
          for (let i = 0; i < args.length; i++) {
            if (["--find", "--szukaj", "--prefix", "--prefiks"].includes(args[i])) {
              if (query !== null || !args[i + 1] || args[i + 1].startsWith("--")) { invalid = "search requires one text value and one search option"; break; }
              prefix = args[i] === "--prefix" || args[i] === "--prefiks";
              query = args[++i];
            } else if (args[i] === "--last" || /^[0-9]+$/.test(args[i])) {
              const value = args[i] === "--last" ? args[++i] : args[i];
              if (!value || !/^[0-9]+$/.test(value) || Number(value) < 1 || Number(value) > HISTORY_LIMIT) {
                invalid = "--last requires a number from 1 to " + HISTORY_LIMIT; break;
              }
              last = Number(value);
            } else {
              invalid = "unknown option: " + args[i]; break;
            }
          }
          if (invalid) {
            result = { output: "paw: history: " + invalid + "\nusage: history [N|--szukaj TEXT|--prefiks TEXT|--czysc]", status: 2 };
          } else {
            let entries = state.history.slice().reverse().map((command, idx) => ({ command, number: idx + 1 }));
            // Filtered views describe earlier commands; the active history
            // query must not match itself or consume a --last slot.
            if (args.length) entries = entries.slice(0, -1);
            if (query !== null) {
              const needle = query.toLocaleLowerCase();
              entries = entries.filter((entry) => prefix
                ? entry.command.toLocaleLowerCase().startsWith(needle)
                : entry.command.toLocaleLowerCase().includes(needle));
            }
            entries = entries.slice(-last);
            result = { output: entries.map((entry) => String(entry.number).padStart(4) + "  " + entry.command).join("\n"), status: 0 };
          }
        }
        break;
      }
      case "exit":
      case "quit":
        result = { output: "bye from PawOS, woof.", status: 0, exit: true };
        break;
      default:
        result = { output: "paw: unknown command: " + tokens[0] + " (type help)", status: 127 };
    }
    if (redirectPath) {
      const previous = state.files[redirectPath] || "";
      const appended = result.output || "";
      state.files[redirectPath] = previous && appended
        ? previous + (previous.endsWith("\n") ? "" : "\n") + appended
        : previous + appended;
      result.output = "";
    }
    state.lastStatus = result.status;
    return { output: result.output, status: result.status, exit: !!result.exit, clear: !!result.clear };
  }

  return {
    banner,
    execute,
    prompt: () => (state.mode === "pawlang" ? PAWLANG_PROMPT : PROMPT),
    history: () => state.history.slice().reverse(),
    state: () => ({ cwd: state.cwd, mode: state.mode, deRunning: state.deRunning, lastStatus: state.lastStatus,
      vars: { ...state.vars }, exported: [...state.exported] }),
    version: VERSION,
  };
}

// Split a -c script on top-level semicolons only: a ";" inside quotes
// or escaped is data, not a separator (echo "a;b" must stay one command).
function splitCommands(script) {
  const parts = [];
  let cur = "";
  let quote = null;
  for (let i = 0; i < script.length; i++) {
    const ch = script[i];
    if (quote) {
      cur += ch;
      if (ch === "\\" && quote === '"' && i + 1 < script.length) cur += script[++i];
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") { quote = ch; cur += ch; }
    else if (ch === "\\" && i + 1 < script.length) { cur += ch + script[++i]; }
    else if (ch === ";") { parts.push(cur); cur = ""; }
    else cur += ch;
  }
  parts.push(cur);
  return parts;
}

// Split a script into commands and conditional operators. Operators inside
// quotes or escaped with a backslash are ordinary argument data.
function splitConditional(script) {
  const parts = [];
  let cur = "";
  let quote = null;
  for (let i = 0; i < script.length; i++) {
    const ch = script[i];
    if (quote) {
      cur += ch;
      if (ch === "\\" && quote === '"' && i + 1 < script.length) cur += script[++i];
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") { quote = ch; cur += ch; }
    else if (ch === "\\" && i + 1 < script.length) cur += ch + script[++i];
    else if (ch === "&" && script[i + 1] === "&") {
      parts.push({ command: cur, operator: "&&" }); cur = ""; i++;
    } else if (ch === "|" && script[i + 1] === "|") {
      parts.push({ command: cur, operator: "||" }); cur = ""; i++;
    } else cur += ch;
  }
  parts.push({ command: cur, operator: null });
  return parts;
}

function main(argv) {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log("PawOS Shell pilot " + VERSION + " - developed by Antler & Paw Labs");
    console.log("usage: node pawos-shell.js [--no-banner] [-c \"command; command\"]");
    return 0;
  }
  if (argv.includes("--version") || argv.includes("--ver")) {
    console.log("PawOS " + VERSION + " / Paw Shell " + VERSION);
    return 0;
  }
  const history = [];
  const shell = createShell({ history });
  const cIndex = argv.indexOf("-c");
  if (cIndex >= 0) {
    let status = 0;
    for (const group of splitCommands(String(argv[cIndex + 1] || ""))) {
      let previousOperator = null;
      for (const part of splitConditional(group)) {
        const shouldRun = previousOperator === null ||
          (previousOperator === "&&" && status === 0) ||
          (previousOperator === "||" && status !== 0);
        if (shouldRun) {
          const r = shell.execute(part.command);
          if (r.output) console.log(r.output);
          status = r.status;
          if (r.exit) return status;
        }
        previousOperator = part.operator;
      }
    }
    return status;
  }
  if (!argv.includes("--no-banner")) console.log(shell.banner());
  const readline = require("node:readline");
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: shell.prompt(),
    terminal: Boolean(process.stdin.isTTY),
    historySize: HISTORY_LIMIT,
  });
  rl.history = history;
  rl.prompt();
  rl.on("line", (line) => {
    const r = shell.execute(line, Boolean(process.stdin.isTTY));
    if (r.output) process.stdout.write(r.output + "\n");
    if (r.exit) { rl.close(); return; }
    rl.setPrompt(shell.prompt());
    rl.prompt();
  });
  rl.on("close", () => { process.exitCode = shell.state().lastStatus; });
  return 0;
}

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}

module.exports = { createShell, tokenize, splitCommands, splitConditional, evalPawlang, VERSION, PROMPT, PAWLANG_PROMPT, HISTORY_LIMIT, VOLUME, HELP };
