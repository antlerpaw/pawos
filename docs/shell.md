# PawOS Shell integration

Developed by Antler & Paw Labs. DAO #875 and #876 passed 4/4:
PawOS is fully original, with no Linux, BSD or GNU core. Paw Shell is
the user-facing shell of PawOS, building on the existing Paw Shell
work in `antlerpaw/paw-shell` and the PawLang language in
`~/workspace/pawlang`.

## What is here

- `shell/*.paw` - the PawLang integration spec. Each file is a
  standalone PawLang program in the current language subset, so the
  spec is code-shaped, not prose pretending to be code:
  - `boot.paw` - boot banner and kernel-to-shell handoff (shell is
    always task 1).
  - `shell.paw` - the `paw>` prompt loop, history limit, exit words.
  - `commands.paw` - the command dispatch table with stable ids.
  - `vfs.paw` - the `paw:/` volume view behind `dir`, `cd`, `pwd`.
  - `pawlang-bridge.paw` - `pawlang` REPL, eval and `.paw` routing.
  - `de-bridge.paw` - desktop service states behind `de`.
  - `kernel-bridge.paw` - read-only PawKernel queries behind `kernel`.
- `shell/pawos-shell.js` - the runnable pilot. Original code, zero
  packages, Node only as the transitional host. It never shells out
  to host utilities and `dir` lists a virtual PawOS volume, never
  the host disk.
- `shell/tests/run.js` - the test script for the pilot and the spec.

## Boot sequence

1. PawKernel starts, mounts the `paw:/` volume and registers the
   pawlang and desktop services.
2. The kernel starts Paw Shell as task 1.
3. The shell prints the boot banner and the first `paw> ` prompt.
4. The desktop service stays stopped until `de start`, so a plain
   console boot is always possible.

```text
========================================
 PawOS 0.1.0 - Antler & Paw Labs
 PawKernel + Paw Shell, fully original
========================================
[ ok ] pawkernel service
[ ok ] paw volume paw:/ mounted
[ ok ] pawlang runtime bridge
[ ok ] desktop service (stopped, try: de start)
Type help for commands. Puppy on duty, woof.
paw>
```

## Commands

| Command | What it does |
|---|---|
| `help [command]` | List commands, or detail for one command |
| `check [-n] <file>` | Validate a Paw Shell script without running it; `-n` numbers source lines |
| `ver` | PawOS and Paw Shell version |
| `dir [path]` | List PawOS paths; `*` and `?` match names, for example `dir shell/*.paw` |
| `cd [path]` / `pwd` | Move inside the volume / show where you are |
| `echo [text...]` | Print text, quotes group words, `$?` is last status |
| `set <VAR> <value...>` | Set or replace a shell variable |
| `unset <VAR>` | Remove a variable; succeeds when absent |
| `env` | List variables in name order |
| `export <VAR>` | Mark an existing variable for child scripts |
| `run <file>` | Run a script in an isolated child shell |
| `type <file...>` | Print contents of one or more files on the PawOS volume |
| `write <file> <text...>` | Create or replace a file on the PawOS volume |
| `mkdir <directory>` | Create a directory on the PawOS volume |
| `del <file>` | Remove a file from the PawOS volume |
| `pawlang [repl\|eval <expr>\|ver\|file.paw]` | PawLang bridge |
| `de [status\|start\|stop]` | Desktop environment service bridge |
| `kernel [status\|tasks\|mem]` | PawKernel service bridge, read-only |
| `clear` | Clear the screen |
| `date` | Current date and time |
| `ostatnie [N]` | Show the last N earlier commands with history numbers (default 10, range 1–100) |
| `history [N|--szukaj TEXT|--czysc]` | Search or limit numbered history, or clear it |
| `exit` | Leave Paw Shell |

Unknown commands answer `paw: unknown command: ... (type help)` with
status 127. Command names are case-insensitive, arguments are not.
`dir` expands `*` (any sequence) and `?` (one character) against each
component of the virtual volume path. It never reads the host filesystem;
an unmatched pattern returns status 1.

`check` reads one file from the PawOS volume and checks command separators,
conditional operators and quoting without executing any commands. It returns
status 0 for valid syntax, 2 for syntax errors, and 1 when the file cannot be
read. `check -n file` includes a numbered source listing in the result.

Variable names start with an ASCII letter or underscore and continue with
letters, digits, or underscores. `echo` expands `$NAME`, `${NAME}`, and
`${NAME:-default}`; the default is used for an unset or empty value. Each
`run` starts an isolated shell session and copies only variables marked with
`export` into it. Child changes do not flow back to the parent.

File operations work only inside `paw:/`. `write` joins its text arguments
with spaces and replaces an existing file; `type` accepts multiple files
and prints their contents in order. `mkdir` creates one directory whose
parent already exists, and `del` removes a file. Directories and catalogued
system entries cannot be removed or overwritten by these commands.

### PawLang bridge

`pawlang` or `pawlang repl` switches the prompt to `pawlang> ` for a
PawLang session: expressions echo their value, `let x: int = 40;`
binds a variable, `print("hi")` prints, `:vars` lists variables,
`:help` helps and `:quit` returns to `paw> `. `pawlang eval "6 * 7"`
evaluates one expression without entering the REPL, and
`pawlang pawlang/examples/hello.paw` routes a volume file to the
PawLang runtime service.

Honest pilot limit: the pilot evaluates a small PawLang subset itself
(integers, strings, `+ - * / %`, parentheses, variables,
`print`/`say`/`len`/`int_to_str`) and does not compile `.paw` files.
Native PawOS hands both jobs to the self-hosted PawLang runtime
(`pawc`); the command surface stays the same.

### Desktop and kernel bridges

`de` and `kernel` are service bridges, not shell internals. The shell
asks, the service answers: `de status|start|stop` drives the desktop
service state, `kernel status|tasks|mem` reports PawKernel uptime,
the task table (1 paw-shell, 2 pawlang, 3 paw-de) and memory
counters. In the pilot those services are stand-ins with the same
states and answers; on native PawOS they are the real kernel and
desktop workers. The shell can query the kernel, never poke it.

### History

Non-blank lines are recorded, including lines typed at the
`pawlang> ` prompt. The interactive line editor collapses consecutive
identical entries. `history` prints the numbered list; `history 20`
shows the newest 20 earlier commands, and `history --szukaj pawlang`
finds earlier commands containing the text, ignoring case. Filtered
results keep their numbers from the current buffer. `history --czysc`
empties the list, including the arrow-key history. The buffer holds up
to 500 entries, and limits range from 1 through 500. The older `clear`,
`--find TEXT`, and `--last N` forms also work.

## Run and test the pilot

```sh
node shell/pawos-shell.js            # interactive, banner plus paw>
printf 'ver\necho woof\nexit\n' | node shell/pawos-shell.js
node shell/pawos-shell.js -c 'dir; kernel tasks'
node shell/pawos-shell.js --version
node shell/tests/run.js              # test script, must pass
```

## Roadmap to native

1. Compile `shell/*.paw` with `pawc` in the PawOS build and diff the
   spec demo output against the pilot banner, prompt and tables.
2. Replace the pilot volume table with PawKernel filesystem service
   calls, keeping the `paw:/` paths identical.
3. Replace the pilot PawLang subset evaluator with the PawLang
   runtime service, keeping `pawlang>` behaviour identical.
4. Replace the pilot desktop and kernel stand-ins with the real
   service protocol, keeping `de` and `kernel` answers identical.
5. Drop the Node host when the PawLang shell runs as task 1 on
   PawKernel. The pilot stays as the parity reference until then.
