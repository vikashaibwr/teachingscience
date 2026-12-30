# Science X — Interactive Textbook

A responsive React learning platform for the Maharashtra State Board Standard X curriculum. Science 1, Science 2, Marathi, and all six Mathematics 1 chapters include learning content; other subjects are ready to be populated later.

## Run locally

```bash
npm install
npx vercel link
npx vercel env pull .env.local
npm run dev:vercel
```

`npm run dev:vercel` runs the Vercel development server so the frontend and `/api` functions are served together. `npm run dev` starts Vite only; authentication and other API-backed features will not work with that command.

See [HELPING_COMMANDS.md](./HELPING_COMMANDS.md) for the Git commands to publish updates from this fork and open a pull request to the original repository.

## Production build

```bash
npm run build
npm test
npm run preview
```

## Android app (APK)

The Android app is a Capacitor shell around the live website at `https://teachingscience.vercel.app`. It uses the website's same-origin `/api` endpoints, so accounts, course content, and backend data remain shared. The app requires an internet connection and displays the current deployed site; it does not bundle a separate backend or an offline copy of the lessons. Changes to the in-app guide appear in the APK after the website is deployed.

To build an installable debug APK, install Android Studio with Android SDK API 37 and Java, then run:

```bash
npm install
npm run android:apk
```

The Android-specific Vite build packages only a small local fallback page; the APK loads its app code and public resources from the deployed website. This avoids duplicating the website bundle and textbooks in the APK. The debug APK is created at `android/app/build/outputs/apk/debug/app-debug.apk` and copied to [`apkfile/Science-X.apk`](./apkfile/Science-X.apk) for distribution. Install it on a connected Android phone with `adb install -r android/app/build/outputs/apk/debug/app-debug.apk`, or copy the APK to the phone and open it to install. If the deployed website URL changes, update `server.url` in [`capacitor.config.json`](./capacitor.config.json) and rebuild.

The login and guide pages now load the large course-data modules only after a learner enters the app; the offline-download flow also caches those modules. The opening Science X atom uses a short 3D-style motion that follows the device/browser reduced-motion setting.

For a signed release APK, create and securely store your own Android upload keystore outside this repository, then set `SCIENCE_X_RELEASE_STORE_FILE` to its absolute path and set `SCIENCE_X_RELEASE_STORE_PASSWORD`, `SCIENCE_X_RELEASE_KEY_ALIAS`, and `SCIENCE_X_RELEASE_KEY_PASSWORD` in the build environment before running `npm run android:release-apk`. The build refuses to create a release without these values. Never commit the keystore or passwords. The existing `apkfile/Science-X.apk` remains a debug build; a release signature cannot be produced until a keystore is supplied.

The app includes chapter learning pages, source PDF viewing, progress tracking, a local AI Teacher, chapter revision notes, assessments, worked question banks, dark mode, and interactive simulations. All six Mathematics 1 chapters and Mathematics 2 Chapter 1 include original concept explanations, formula-library sections, and worked practice organised by practice-set topics. Learners can resume a chapter, revisit recent chapters, choose a preferred lesson language where translations exist, adjust text size, and use mobile navigation, a skip-to-content link, visible keyboard focus, and reduced-motion support. Course progress uses the selected subject’s actual chapter count. Guest learners can browse without an account; chapter progress is saved locally only after sign-in. Science 2 provides all ten chapters with original English/Hindi summaries, concept checks, revision notes, practice questions, formula references, study activities, and the complete source books in both languages. The AI Teacher does not call an external model: it searches bundled question banks and assessments, published course MCQs across subjects, curated explanations, available Science 1 textbook text, and Science 2 practice questions. Subject filtering is optional.

New learners can open **Getting Started** from the sign-in screen or app navigation for a walkthrough of courses, lessons, practice, account access, and offline use.

## Advanced learning and offline support

Chapter quizzes randomize answer order, include a per-question answer review, and save up to 12 recent attempts per chapter in browser storage. A spaced-review schedule sets the next review from one to fourteen days based on the latest quiz result. The Dashboard prioritizes due reviews, provides a queue linking to every due chapter quiz, recommends weak or incomplete chapters, tracks an optional daily quiz goal and practice streak, shows course-scoped mastery, and exports a shareable CSV learning report. By default, progress stays on the device. Students can opt in from Account to share chapter completion and quiz results with signed-in teachers and administrators; turning sharing off deletes the server copy. Local progress is stored separately per student account.

The AI Teacher offers suggested prompts, matched source questions, source references (including subject and textbook page where available), and a clear-conversation control. Teacher and admin workflows continue to support course-material review/publishing, account management, and test generation.

Signed-in students, teachers, and administrators can use Community Q&A to post cross-subject questions, respond with text, JPEG/PNG/WebP images (up to 2 MB), and HTTPS YouTube or Vimeo links. New questions appear immediately and create in-app notifications for all users; browser push is sent to users who enabled it. Teachers and administrators can verify a question together with a solution before it appears in the verified all-subject bank. Authors can remove their own posts, moderators can remove any post, and per-account daily limits help reduce spam. Community images are stored in MongoDB GridFS and require sign-in to view.

In production, Science X can be installed as a PWA. Its service worker precaches the app shell and built JS/CSS, caches same-origin non-API resources, and provides an offline fallback. The Dashboard's **Download all for offline** action explicitly saves published lesson text, question banks, course files, and the textbook PDFs on the current device; use **Refresh offline downloads** after a new-content notification to update the pack. Signing out clears gated lesson pages from the device. Textbooks use about 65 MB, plus published files. Private APIs and account data are not included. When the browser is offline, learners can enter a guest learning experience with quiz history saved locally; API-backed sign-in, notifications, and publishing require a connection.

The Mathematics 1 textbook PDF is stored in `resource/math1.pdf` and served at `/resource/math1.pdf`; all six chapters are mapped to their source pages. The Mathematics 2 textbook PDF is stored in `resource/math2.pdf` and served at `/resource/math2.pdf`; Similarity is mapped to PDF pages 11–39. The Science 1 textbook PDF is stored in `resource/science.pdf` and served at `/resource/science.pdf`. Science 2 source books are stored in `resource/science2.pdf` and `resource/science2hindi.pdf`, and served at `/resource/science2.pdf` and `/resource/science2hindi.pdf`.

## Course learning features

- Science 2 has ten chapters with English/Hindi lesson summaries and objectives, concept cards with hover/click explanations, listen support, chapter-page navigation, quick checks, assessments, revision notes, and question banks. The Learn and PDF Source views open the original English or Hindi textbook at the selected book page.
- The Science 1 Gravitation picture lesson includes English/Hindi explanations and browser speech playback. Its learning hints can be opened by hovering or clicking.
- Account and admin password fields include a visibility control so users can reveal or hide what they typed.

Home and Library list the course subjects. Dashboard, Simulation Lab, Assessments, Question Bank, and Revision ask learners to choose a subject before opening that section. The AI Teacher searches all bundled question banks and assessments plus published course MCQs across subjects by default; its subject filter is optional. Science 1 and Science 2 are populated; the other subjects are placeholders for future textbook chapters.

## Admin lesson uploads (Vercel + MongoDB Atlas)

For Science 1, the Learn tab displays only published page text from Atlas; Picture Pages, Concepts, Overview, PDF Source, and chapter navigation remain unchanged. The Admin panel accepts a text-based PDF export, extracts its text into a draft, and lets an administrator review the text and map each PDF page to a chapter page before publishing. Administrators can also edit or unpublish individual live pages.

PDFs are sent in 1 MB chunks to avoid Vercel's request-body limit, then stored in MongoDB Atlas GridFS. Uploads are limited to 25 MB and 100 PDF pages. Image-only/scanned PDFs are not OCR'd; export slides with selectable text or run OCR before uploading.

### Configure

The API uses 12 Vercel functions, the Hobby plan's deployment limit. Add future endpoint logic to existing dispatchers instead of adding extra function files under `api/`.

1. Create a MongoDB Atlas database user with access only to the app database, and configure Atlas network access for your Vercel deployment. Do not expose the database to all IP addresses unless you knowingly accept that risk.
2. Deploy this Vite project to Vercel. The `api/` directory contains the serverless functions; Vercel discovers these automatically.
3. Add these variables in the Vercel project's **Settings → Environment Variables** for each deployment environment:

   | Variable | Purpose |
   | --- | --- |
   | `MONGODB_URI` | Atlas connection string; keep it server-only |
   | `MONGODB_DB` | Optional database name; defaults to `science_x` |
   | `ADMIN_USERNAME` | The single admin account name |
   | `ADMIN_PASSWORD` | A strong, unique admin password |
   | `ADMIN_SESSION_SECRET` | Random secret of at least 32 bytes, used to sign admin, student, and teacher sessions |
   | `VAPID_PUBLIC_KEY` | Public key for optional browser push notifications |
   | `VAPID_PRIVATE_KEY` | Server-only private key for browser push notifications |
   | `VAPID_SUBJECT` | Contact URI such as `mailto:admin@example.com` |

   Generate a session secret with `openssl rand -base64 48`. Do not prefix these values with `VITE_`, commit them, or paste them into the app's client code.
   Generate the VAPID pair with `npx web-push generate-vapid-keys`; keep the private key only in server environment variables.
4. Redeploy after setting or changing environment variables. On the site or in the APK, choose **Admin sign-in** from the sign-in screen (or open `/admin`). The `/admin` sign-in page offers **Administrator** and **Student / Teacher** modes: use `ADMIN_USERNAME` and `ADMIN_PASSWORD` for admin access, or the student's/teacher's account email and password for account access. Choose a chapter, upload a PDF, review and map its extracted pages, then explicitly publish. The admin page is intentionally omitted from the main site navigation.

The placeholder-only [`.env.example`](./.env.example) documents the required variables. Replace every placeholder before using it locally; it is not a source of working credentials.

Published page text is available to the Learn tab; uploaded PDF files remain private in GridFS. Unpublished drafts are visible only to the authenticated admin.

## Student notifications

Publishing Course Content or admin lesson pages asks for confirmation, then creates an in-app notification for students. Students can open notifications from the bell in the app header. Browser push is opt-in and requires the VAPID variables above; students enable it from the notification panel after granting browser permission.

## Student, teacher, and course-content accounts

The administrator creates student and teacher accounts at `/admin`. Each new account starts pending and gets a one-time setup link that expires after 30 minutes. The admin panel displays the link once so it can be copied and shared securely. Admins can issue a fresh setup/reset link later; generating a new link invalidates the previous one. Users choose a password of at least 12 characters. Passwords are stored as scrypt hashes, and reset/setup tokens are stored only as hashes.

Students and teachers sign in from the **Account** item in the app. Student self-registration now uses a one-time INR fee, while teacher accounts and administrator access remain administrator-managed. Teachers can publish PDF and MCQ content immediately; administrators can edit and delete these materials in addition to managing accounts. Published course materials remain publicly readable for compatibility with the existing lessons.

### Student registration fee (Cashfree)

The public account model is a **one-time INR student registration fee**. Students can browse as guests, but an account submitted through `/register` is created and activated only after the backend verifies a successful Cashfree payment. This does not add subscriptions or per-course purchases. The fee is server-configured and must be chosen by the operator before enabling registration.

Add these server-only variables to Vercel (and `.env.local` for local Vercel development):

| Variable | Purpose |
| --- | --- |
| `CASHFREE_ENVIRONMENT` | `sandbox` or `production`; set independently for each Vercel environment |
| `CASHFREE_CLIENT_ID` | Cashfree App ID for that environment |
| `CASHFREE_CLIENT_SECRET` | Cashfree secret for that environment; never expose or prefix with `VITE_` |
| `REGISTRATION_FEE_INR` | Fixed fee, in INR, with at most two decimal places |
| `CASHFREE_API_VERSION` | Optional API version; defaults to `2026-01-01` |

Use sandbox credentials and `CASHFREE_ENVIRONMENT=sandbox` for preview/testing. Set production credentials only in the Vercel production environment and choose `CASHFREE_ENVIRONMENT=production` there. Do not mix credentials across environments. The placeholder in `.env.example` is intentionally not a usable fee.

In the matching Cashfree Merchant Dashboard environment, enable payment success, failure, and user-dropped webhooks and configure the endpoint as `https://<your-domain>/api/auth/payment-webhook` with webhook version `2026-01-01`. Whitelist the production domain for Cashfree checkout. This implementation follows Cashfree's current [Create Order API](https://www.cashfree.com/docs/api-reference/payments/latest/orders/create-order), [hosted web checkout](https://www.cashfree.com/docs/payments/online/web/redirect), and [raw-body webhook signature verification](https://www.cashfree.com/docs/payments/online/webhooks/signature-verification) documentation. Deploy over HTTPS and configure MongoDB Atlas with replica-set/transaction support; successful payment finalization uses a MongoDB transaction. The app creates orders server-side from the configured fee, exposes only the payment session ID to checkout, verifies webhook signatures over the raw body, and independently fetches the order and payment from Cashfree before activating an account. The return redirect never grants access; it only triggers server-side reconciliation. The status route is limited by an unguessable, browser-held registration token, while public order creation has a MongoDB-backed per-IP rate limit.

```text
/register -> POST /api/auth/register -> MongoDB pending order -> Cashfree hosted checkout
Cashfree webhook or return-page status check -> Cashfree order/payment API verification
-> transactional payment + student account activation -> signed account session
```

The database stores only the password hash and Cashfree payment/order identifiers and statuses; it does not collect or persist card details. Webhook event IDs and Cashfree payment IDs are uniquely indexed to make delivery idempotent. A signed-in self-service receipt/history view, in-app refund workflow, and recurring plans are not part of this one-time account-registration integration; handle refunds through the Cashfree Dashboard until those product rules are defined.

Before going live, run `npm test` and `npm run build`, complete a sandbox registration, verify that pending/failed payments never create a user, repeat webhook delivery, and confirm the successful user can sign in. Set up Atlas backups and test a restore separately; retain Cashfree's dashboard reports for financial reconciliation.

### Admin random tests

After signing in at `/admin`, administrators can open **Open random test** or visit `/admin/test`. The test samples up to 15 questions from each `.json` file directly inside `befor10th/` and shuffles the answer choices while preserving the answer key. Before starting, the administrator can choose a 60-second default timer for each question and customize individual limits, set one total test limit (default 60 seconds), or run the test without a timer. Students review the instructions and confirm **Begin exam** before the timer starts. Questions appear one at a time; choosing an answer saves it and immediately advances to the next question. A per-question timeout also advances, while expiration of the total timer submits the test. The test shows total marks and marks grouped by subject after submission. **Print result / Save as PDF** opens the browser print dialog with each question, the selected and correct answers, marks, and available explanations. If a bank contains fewer than 15 questions, all of its questions are used. This is randomized sampling from the stored banks, not AI-generated content.

Each bank must contain a non-empty `questions` array. Question entries use `question`, `options`, and a zero-based `correctIndex`; `explanation` is optional. A bank may also include `title` and `subject` metadata. The current question bank is included in Vercel deployments through the function's file-inclusion configuration.

### Subject exams and homework submissions

Signed-in students can open **Test** to take published Standard X exams and review their own scores and answer explanations. Administrators and teachers can choose any subject and generate an exam randomly from saved question banks and published course MCQs, or paste custom JSON for that exam only. Subjects without saved questions require custom JSON. The JSON format is an object containing a `questions` array; each question needs `question`, 2–8 string `options`, and a zero-based `correctIndex`, with optional `explanation`. A custom array can contain 1–100 questions; the selected question count samples from that array. Custom JSON does not modify shared question banks or previously published exams.

Staff can publish an exam immediately or schedule a future start using their local time zone. Students see scheduled exam details but not the questions before opening time; the backend rejects attempts before the scheduled start. The exam-start time is separate from the existing per-question or total exam timer. Students and teachers receive an in-app notification when a test is scheduled and when it opens; browser push is sent to users who enabled it. While users are active, the app checks for newly opened exams about every 30–60 seconds. The daily Vercel Cron also processes overdue start notifications as a fallback; Hobby-plan Cron timing is not exact, but the exam itself opens at its configured server time. Exams are published to all active student accounts. Teachers can review results only for exams they created; administrators can review all results. Scores and answers are calculated and saved by the backend in MongoDB; answer keys are not sent to students before submission.

Before an exam starts, the student sees the timing instructions and can explicitly opt in to video-only recording from available front/rear cameras. No audio is recorded. Camera permission is requested by the browser; if the rear camera is unavailable, the front camera is used, and students can take the test without recording. Opt-in recordings are uploaded after submission to a private Google Drive folder and automatically deleted after 30 days by the daily Vercel Cron job. The student can review their score; teachers see scores only for their own exams, and administrators can review all scores. Camera files remain private in Drive: share the Drive folders with staff who need to review them.

Students submit homework through the **Study Material Submission Form** embedded in the **Homework** section; they stay on the website while filling it out. It offers the study categories and image upload (up to 10 MB) configured in Google Forms. The form records the signed-in Google account name and email with uploaded files. Responses are saved in Google Forms, and files are stored in the form owner's Drive upload folder. Form responses and new uploads are managed in Google Forms and are not listed in the app's older in-app Drive submission history. Google Forms does not automatically route uploads into the app's former student-selected `science_x` folders. Administrators can open the form settings from the Homework section.

#### Configure private Google Drive storage

Exam recordings use the Google Drive API through a server-side service account and never expose Drive credentials in browser code. Homework uses this Google Form, embedded in the website: [Open form settings](https://docs.google.com/forms/d/1ClXpyLw15VGacqEoZd8_trYzK6jbh2VIkXRwuLdtj6Q/edit). Configure the form so students can respond, and ensure it contains the homework questions and a file-upload question. Google Forms controls respondent access and where uploaded files are stored.

1. Enable the Google Drive API in a Google Cloud project and create a service account.
2. Create an Exam Recordings root folder inside a Google Shared Drive. Add the service account as a member with permission to create and delete files (Content Manager is suitable). Share the recordings folder with staff who need to review videos.
3. Configure these server-only Vercel environment variables (and local `.env.local` values when testing locally):

   | Variable | Purpose |
   | --- | --- |
   | `GOOGLE_SERVICE_ACCOUNT_EMAIL` | Service account identity |
   | `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY` | Service account private key; keep secret and preserve newlines |
   | `GOOGLE_DRIVE_HOMEWORK_ROOT_FOLDER_ID` | Optional legacy direct-upload API setting; the embedded Google Form does not use it |
   | `GOOGLE_DRIVE_RECORDINGS_ROOT_FOLDER_ID` | Drive folder ID used for subject and exam subfolders |
   | `CRON_SECRET` | Random secret of at least 32 bytes for the daily recording-retention job |

   The Drive folder ID is the part after `/folders/` in its URL. Keep all service account keys and the cron secret out of source control; never put them in `VITE_*` variables. Generate a cron secret with `openssl rand -base64 48`.
4. Redeploy after configuring the variables. The daily cron removes Drive videos after their 30-day retention period. Homework form availability is controlled by its Google Forms respondent-access settings, not the Drive service-account variables.

Course uploads are scoped by section and subject. PDF uploads support files up to 25 MB and 100 pages and are stored in a separate GridFS bucket. MCQ JSON must use this shape:

```json
{
  "questions": [
    {
      "question": "What force attracts objects toward Earth?",
      "options": ["Gravity", "Friction", "Magnetism", "Tension"],
      "correctIndex": 0,
      "explanation": "Gravity attracts masses toward one another."
    }
  ]
}
```

Each MCQ item supports 1–100 questions, 2–8 options per question, and a zero-based `correctIndex`. The server validates the data before publishing; client-side checks are not relied on for authorization or validation.

### Local development

The Vercel CLI loads the linked project's local Development environment. Pull those values into the ignored `.env.local` file before starting the API-enabled dev server:

```bash
npx vercel env pull .env.local
npm run dev:vercel
```

Never use production credentials in a shared or untrusted development environment, and never commit `.env.local`.