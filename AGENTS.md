# Working in this project

- Read text files with the shell, for example `cat PLAN.md` or `sed -n '1,120p' src/git.ts`.
  The `read_slice` tool is turned off.
- If a tool call fails twice with the same error, use a different tool.
- Write complete files. Keep functions small.
- This folder's path contains spaces. In the shell, use relative paths such as `src/git.ts`, or quote the path.
