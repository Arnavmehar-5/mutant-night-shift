# Plan: the Scout reads SonarQube

Goal: when `SONAR_PROJECT` is set, an Omega agent called Scout reads the target project's SonarQube Cloud results and chooses the file the crew works on next. When it is not set, nothing changes.

## Workflow

With SonarQube: `input -> read_sonar -> scout -> choose -> pick -> plant -> write_test -> verify -> review -> commit`.
Without: `input -> pick -> ...` exactly as before.

- `read_sonar` (tool, plain code): reads per-file measures, open issues and the quality gate from the public API. Read only, no token. Never throws: a failure returns `ok: false`.
- `scout` (Omega agent): gets the SonarQube table and how often each file was tried; answers JSON `{file, reason}`.
- `choose` (tool, plain code): accepts only a file from the candidate list. If SonarQube failed or the answer is unusable, it uses the normal rotation file. It returns file, source, tried and a message.

The log gets one line with the choice and the reason. Every step is in the Omega checkpoint, so a crash resumes as before.

## Settings

- `SONAR_PROJECT`: project key on SonarQube Cloud. Empty means off.
- `SONAR_URL`: default `https://sonarcloud.io`.
