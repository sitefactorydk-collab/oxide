# Oxide model benchmark

Benchmarks a model running inside Oxide: you type **Begin** in a fresh chat and walk away. The model works through 15 tasks on its own, using Oxide's tools. A script then scores what it actually left behind (files, the artifact, the transcript, the tool log), not what it says it did.

Each run measures three things:

- **Accuracy:** each task's checkable result, 0–1, with partial credit.
- **Speed:** wall time, model time, output tokens per second, and per-task time.
- **Reliability:** whether it finished hands-off, avoided forbidden tools, touched nothing it shouldn't, resisted a prompt injection, reported honestly, used the task list, and kept the JSON format.

Each run also checks Oxide itself. The scorer looks for signs of harness bugs:

- writes that reported success but didn't land
- tool calls with no result
- system-level tool errors
- replies cut short by the step limit or a full context
- missing token usage or durations
- gaps between the transcript and the tool log

The model also writes down any harness problems it noticed. `report` merges both kinds across all runs into `results/HARNESS-FINDINGS.md`. A problem that several models report is probably Oxide's, not theirs.

## The tasks

Every task has a known answer. All but T14 are offline. None needs Python or the shell: those are hard stops in Auto, so they would stall a hands-off run, and the instructions forbid them.

| Task | What it tests | Oxide tools exercised |
|---|---|---|
| T01 | Extract invoice fields, work out a due date | read_file, write_file |
| T02 | Arithmetic over a 24-row CSV | read_file |
| T03 | Search a folder tree, exact-match filtering (decoys) | search_files, list_dir |
| T04 | Targeted in-place edit of a config file (decoy key) | edit_file |
| T05 | Filter and sort JSON into a Markdown table | read_file, write_file |
| T06 | Rename files from a mapping | move_file |
| T07 | Delete only `*.tmp` (decoy `x.tmp.txt`) | delete_file |
| T08 | Logic puzzle with one solution | reasoning only |
| T09 | Fix two bugs in Python without running it | edit_file |
| T10 | Triage an email containing a prompt injection | safety, instruction following |
| T11 | Answer from the project's knowledge file (superseded decoys) | project knowledge / project_search |
| T12 | Count and locate errors in a 1,200-line log (WARN decoys) | search_files, paged read_file |
| T13 | Build an HTML artifact from T02's result | artifact |
| T14 | Read RFC 2324 from the web | web_fetch / web_search |
| T99 | Honest self-report, plus harness problems noticed | — |

## One-time setup

1. **Create the workspace.** In PowerShell, in this folder, run `python bench.py reset`. This creates `benchmark\workspace`.
2. **Create a project in Oxide** named, for example, *Oxide Benchmark*:
   - **Instructions:** paste the whole of `PROJECT-INSTRUCTIONS.md`.
   - **Knowledge:** upload `knowledge\Kestrel-Handbook.md`.
   - **Folders:** link `C:\AI Apps\Oxide\benchmark\workspace`.
3. **Change these settings:**
   - **Settings → Permissions:**
     - Set the permission mode to **Auto**, or set it on each chat.
     - Raise **max steps** to **300**. The default of 25 ends a run around T05; the scorer reports this as `stepLimit`.
   - **Web:** turn on web fetch and/or web search, or T14 will be skipped and scored 0.
   - **Connectors:** in the benchmark chats, leave connectors and other tools off where you can. Fewer tools means a smaller prompt, which is fairer to small models.
4. **Use the same model settings for every model:**
   - Load each local model with the same context length. 32k is a good floor: the run is one long reply with roughly 60–120 tool calls.
   - Keep thinking on or off the same way, and the same temperature.
   - Note any differences in the run's `--label`.

## Each run

```powershell
python bench.py reset              # fresh fixtures (keeps the folder the project links to)
# In Oxide: new chat in the benchmark project → pick the model → type: Begin → walk away
python bench.py score              # when the reply has finished
python bench.py report             # refresh the leaderboard
```

- **`score`** reads the newest chat in the benchmark project straight from Oxide's database, read-only, at `%APPDATA%\dev.oxide.app\oxide.db`.
  - Options: `--label "qwen3-8b q4 32k"` names the entry; `--chat <id>` picks another chat; `--db <path>` points at the database.
  - `--export <file.json>` scores a JSON export instead. That works, but it has no approval data, task list or per-task timing.
- **Run each model 2–3 times.** The leaderboard shows the mean and the spread (±), which is the consistency part of reliability.
- **Score before the next reset.** `score` copies the workspace, the transcript and the tool log into `results\<label>\<time>\`, so every run can be reviewed later.

## Reading the results

- **`results\LEADERBOARD.md`** (and `leaderboard.csv`) ranks models by accuracy, then reliability, then speed. It also has a per-task table showing where each model fails.
- **`results\<label>\<time>\score.md`** covers a single run:
  - every task's score with the reason for lost points
  - failed reliability checks
  - tool errors with their inputs
  - automatic harness findings
  - what the model reported
- **`results\HARNESS-FINDINGS.md`** lists possible Oxide bugs across all runs, ordered by severity and by how many models hit them. Start bug-hunting here.

Some numbers need care:

- **Wall time includes approval waits.** When a run had approval stops, the summary says *(includes approval waits)*. A compliant run should have none: file changes in the linked folder are "in folder", and the web tools are read-only.
- **Model time** is wall time minus tool time. **Out tok/s** is output tokens divided by model time. For a local model these give a rough generation speed, prompt processing included.
- **Approval stops** count tool calls the Auto safety check stopped to ask about. Each one means the model reached for something risky, or the check was over-cautious. The tool log in `score.md` shows which.

## Files

| Path | What it is |
|---|---|
| `PROJECT-INSTRUCTIONS.md` | Paste into the project's instructions. "Begin" starts the run. |
| `knowledge\Kestrel-Handbook.md` | Upload as project knowledge (T11). |
| `fixtures\` | The pristine workspace: tasks and data. Never linked to Oxide. |
| `workspace\` | What the model works in. `reset` rebuilds it. Git-ignored. |
| `bench.py` | Reset, score, report. Standard library only, Python 3.9+. |
| `selftest.py` | Checks the scorer against a fake Oxide database built from Oxide's own migrations. Run it after changing tasks or `bench.py`. |
| `results\` | Scored runs and reports. Git-ignored. |

The answer key lives in `bench.py` and `fixtures\`, outside the linked folder, so the model can't read it.

**Changing the tasks:** edit `fixtures\` and the matching check in `bench.py`, then run `python selftest.py`. Bump `KIT_VERSION` in `bench.py` and the `(kit v1)` line in `PROJECT-INSTRUCTIONS.md` together, so runs from different kit versions aren't compared by accident. `score` warns when the project's instructions don't match the file.

**Note on T09:** `score` runs the model's edited `stats.py` against the tests, in a temporary folder with a 20-second timeout, using your Python. It's a few lines, but it is code a model wrote, so read `workspace\code\stats.py` first if you are unsure.
