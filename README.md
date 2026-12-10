# Science X — Interactive Textbook

A responsive React learning platform for the Maharashtra State Board Standard X curriculum. Science 1 currently has chapter content; other subjects are ready to be populated later.

## Run locally

```bash
npm install
npm run dev
```

`npm run dev` starts the Vite frontend only. Authentication, account management, and course uploads require an API backend. The API source is preserved in `api/`, but Vite does not execute those handlers.

## Production build

```bash
npm run build
npm test
npm run preview
```

The app includes chapter learning pages, source PDF viewing, progress tracking, keyword-grounded AI teacher chat, chapter revision notes, assessments, a Gravitation question bank with worked explanations, dark mode, and interactive simulations.

Home and Library list the course subjects. Dashboard, AI Teacher, Simulation Lab, Assessments, Question Bank, and Revision ask learners to choose a subject before opening that section. Science 1 is populated; the other subjects are placeholders for future content.

## Admin lesson uploads (MongoDB Atlas)

The Learn tab displays only published page text from Atlas. Picture Pages, Concepts, Overview, PDF Source, and chapter navigation remain unchanged. The Admin panel accepts a text-based PDF export, extracts its text into a draft, and lets an administrator review the text and map each PDF page to a chapter page before publishing. Administrators can also edit or unpublish individual live pages.

PDFs are sent in 1 MB chunks, then stored in MongoDB Atlas GridFS. Uploads are limited to 25 MB and 100 PDF pages. Image-only/scanned PDFs are not OCR'd; export slides with selectable text or run OCR before uploading.

### Configure

The API handlers live in `api/`. A backend host must support serverless functions and provide route rewrites for the `/api` endpoints. No deployment configuration is included; configure your chosen host when ready.

1. Create a MongoDB Atlas database user with access only to the app database, and configure Atlas network access for your chosen backend host. Do not expose the database to all IP addresses unless you knowingly accept that risk.
2. Configure the backend with these server-side environment variables:

   | Variable | Purpose |
   | --- | --- |
   | `MONGODB_URI` | Atlas connection string; keep it server-only |
   | `MONGODB_DB` | Optional database name; defaults to `science_x` |
   | `ADMIN_USERNAME` | The single admin account name |
   | `ADMIN_PASSWORD` | A strong, unique admin password |
   | `ADMIN_SESSION_SECRET` | Random secret of at least 32 bytes, used to sign admin, student, and teacher sessions |

   Generate a session secret with `openssl rand -base64 48`. Do not prefix these values with `VITE_`, commit them, or paste them into the app's client code.
3. After configuring the frontend and API backend, open `/admin`, sign in, choose a chapter, upload a PDF, review and map its extracted pages, then explicitly publish. The admin page is intentionally omitted from the site navigation.

Published page text is available to the Learn tab; uploaded PDF files remain private in GridFS. Unpublished drafts are visible only to the authenticated admin.

## Student, teacher, and course-content accounts

The administrator creates student and teacher accounts at `/admin`. Each new account starts pending and gets a one-time setup link that expires after 30 minutes. The admin panel displays the link once so it can be copied and shared securely. Admins can issue a fresh setup/reset link later; generating a new link invalidates the previous one. Users choose a password of at least 12 characters. Passwords are stored as scrypt hashes, and reset/setup tokens are stored only as hashes.

Students and teachers sign in from the **Account** item in the app. There is no public self-registration. Teachers can publish PDF and MCQ content immediately; administrators can edit and delete these materials in addition to managing accounts. Published course materials remain publicly readable for compatibility with the existing lessons.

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

The frontend dev server does not run API handlers. API-backed features require a compatible local API host configured to use the environment variables above.

Never use production credentials in a shared or untrusted development environment, and never commit environment files.