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
- 2026-12-26: Made every subject available to staff, added validated exam-specific question JSON, and added future exam start scheduling with hidden pre-start questions and student/teacher notifications. The app polls for starts; daily Cron is the Hobby-plan fallback. Verified the production build, API syntax, and all 55 tests.
- 2026-12-26: Added the eight existing `science_x` homework folders as student destinations and an admin UI to add/remove destinations pointing to accessible Shared Drive folders. Uploads resolve the selected destination server-side, and removing a choice does not delete Drive content. Updated Drive setup instructions; verified all 59 tests, production build, API syntax, config JSON, and diff whitespace.
- 2026-12-26: Replaced the student Homework uploader with the user's Google Form embedded in-page; added an admin-only form-settings link and clarified that Form responses/uploads are managed by Google and do not route into app-selected folders. Preserved staff access to older in-app Drive uploads. Updated setup guidance.
- 2026-12-26: Updated the embedded Homework iframe to use the exact published responder URL provided by the user (distinct from the form editor ID). Documented the form's configured category selection, 10 MB image limit, and Google-account identity recording.
- 2026-12-26: Updated the embedded responder URL to include the user's `storage_access_granted=true` parameter so the Google Form's category and file-upload controls can access the required Google storage session in the iframe.
- 2026-12-27: Added a Practice mode to the AI Teacher that shows a saved question first and reveals the answer with explanation on demand. Added generic practice-question fallback and a Practice prompt. Verified the teacher test suite and production build.
- 2026-12-27: Fixed curated AI Teacher explanations bypassing Practice mode; curated responses now show the matched question first and hide the worked answer until reveal. Added regression coverage for the mass, weight, g, and G question.
- 2026-12-27: Updated AI Teacher replies to show the question and answer together immediately for student requests, including Practice mode; removed the extra answer-reveal click.
- 2026-12-27: AI Teacher Q&A cards now use the question matched from the curated guide or course source, rather than echoing the student's wording. Source matches are returned across standard, detailed, quick-revision, and Practice modes.
- 2026-12-27: Added subject-aware AI Teacher source labels, student opt-in progress sharing with teacher/admin review and deletion on opt-out/account removal, and an explicit offline download/refresh pack for published learning resources and textbooks. New-content notifications point to refresh; gated lesson pages are cleared on sign-out. Expanded access to bundled subject question banks and documented setup/use.
