# Your Diary

Use this diary as a persistent reminder for future code updates in this repository. Read it before making code changes and add a short dated entry after completing each code update.

## Code update checklist

- Understand the request and inspect the relevant code, existing patterns, and tests before editing.
- Make a focused change; preserve unrelated and pre-existing working-tree changes.
- Update directly related documentation and tests when appropriate.
- Run the smallest relevant tests and build/type checks, then review the final diff for errors and unrelated changes.
- Report what changed and which checks passed. Do not commit, push, or open a pull request unless explicitly asked.
- Never record credentials, secrets, or other sensitive data here.

## Update log

- 2026-12-26: Added optional per-question, total-test, and no-timer modes to the admin random test. Verified the production build and all 46 tests.
- 2026-12-26: Added pre-exam instructions and confirmation before timers start; selecting an answer now saves it and advances automatically. Updated the admin random-test documentation.
- 2026-12-26: Added staff-created subject exams with role-scoped student results, explicit video consent and 30-day Drive retention, plus a Drive-backed homework image form. Added the daily retention cron and bundled question banks for the exam dispatcher. Verified the production build, API syntax, config JSON, and all 51 tests.
