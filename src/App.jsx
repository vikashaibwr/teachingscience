import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Atom, Bell, BookOpen, Calculator, Check, ChevronRight, CircleUserRound, ClipboardList, FileUp, FlaskConical,
  CircleHelp, Eye, EyeOff, GraduationCap, Home, Languages, LayoutDashboard, LogOut, Menu, MessageCircle, Moon, Play,
  RotateCcw, Search, Send, Sparkles, Sun, Trophy, X, ZoomIn, ZoomOut
} from 'lucide-react'
import contentSections from './contentSections.json'
import {
  DAILY_PRACTICE_GOAL_KEY,
  getAverageMastery,
  getChapterMastery,
  getDailyPracticeSummary,
  getDueReviews,
  getQuizAttemptCount,
  getReviewIntervalDays,
  getRecommendedChapter,
  QUIZ_HISTORY_KEY,
  readQuizHistory,
  recordQuizAttempt,
} from './learningInsights.mjs'
import { shuffleAnswers } from './quizUtils.mjs'
import subjects from './subjects'
import './account-content.css'

const ChapterPage = lazy(() => import('./ChapterPage'))
const EnglishResourcePage = lazy(() => import('./EnglishResourcePage'))
const FasterDocumentViewer = lazy(() => import('./FasterDocumentViewer'))
const DocxPreview = lazy(() => import('./FasterDocumentViewer').then(module => ({ default: module.DocxPreview })))
const TestPage = lazy(() => import('./TestPage'))
const HomeworkPage = lazy(() => import('./HomeworkPage'))
const Science2ChapterPage = lazy(() => import('./Science2ChapterPage'))
const Science2ActivityPage = lazy(() => import('./Science2ChapterPage').then(module => ({ default: module.Science2ActivityPage })))
const Science2QuestionBankPage = lazy(() => import('./Science2ChapterPage').then(module => ({ default: module.Science2QuestionBankPage })))
const Science2QuizPage = lazy(() => import('./Science2ChapterPage').then(module => ({ default: module.Science2QuizPage })))

const navItems = [
  ['home', 'Home', Home],
  ['guide', 'Getting Started', CircleHelp],
  ['library', 'Library', BookOpen],
  ['formulas', 'Formulas', Calculator],
  ['dashboard', 'Dashboard', LayoutDashboard],
  ['teacher', 'AI Teacher', Sparkles],
  ['lab', 'Simulation Lab', FlaskConical],
  ['quiz', 'Assessments', Trophy],
  ['tests', 'Test', ClipboardList],
  ['homework', 'Homework', FileUp],
  ['question-bank', 'Question Bank', BookOpen],
  ['community', 'Community Q&A', MessageCircle],
  ['revision', 'Revision', GraduationCap],
  ['account', 'Account', CircleUserRound],
]

const CONTENT_SECTION_IDS = new Set(contentSections.map(section => section.id))
const OFFLINE_SCIENCE1_CHAPTERS_KEY = 'science-offline-science1-chapters'
let curriculum = { chapters: [] }
let marathiCurriculum = { chapters: [] }
let science2Chapters = []
let math1Chapters = []
let math2Chapters = []
let allCourseChapters = []
let chaptersForSubject = () => []
let subjectIdForChapter = () => 'science1'
let courseDataPromise
let loadScience1Chapter = async () => { throw new Error('Science 1 lesson data is not ready yet.') }
let loadAllScience1Chapters = async () => { throw new Error('Science 1 lesson data is not ready yet.') }
const guestChaptersForSubject = subjectId => chaptersForSubject(subjectId).slice(0, 1)

function readOfflineScience1ChapterIds() {
  try {
    const saved = JSON.parse(localStorage.getItem(OFFLINE_SCIENCE1_CHAPTERS_KEY))
    return Array.isArray(saved) ? saved.filter(id => typeof id === 'string') : []
  } catch {
    return []
  }
  const saveScience1ChapterOffline = async id => {
    setSavingOfflineChapterId(id)
    setOfflineChapterError('')
    try {
      if (!navigator.onLine) throw new Error('Connect to the internet before saving a chapter for offline use.')
      if (!('serviceWorker' in navigator) || !navigator.serviceWorker.controller || !('caches' in window)) {
        throw new Error('Offline storage is not ready. Reload the app while online, then try again.')
      }
      await loadScience1Chapter(id)
      const url = `/api/content?chapterId=${encodeURIComponent(id)}`
      const response = await fetch(url, { credentials: 'same-origin' })
      const result = await readApiJson(response)
      if (!response.ok) throw new Error(result.error || 'Could not save this chapter’s published lesson text.')
      const cache = await caches.open('science-x-offline-content-v1')
      await cache.put(new Request(url), new Response(JSON.stringify(result), {
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      }))
      const next = [...new Set([...offlineScience1ChapterIds, id])]
      localStorage.setItem(OFFLINE_SCIENCE1_CHAPTERS_KEY, JSON.stringify(next))
      setOfflineScience1ChapterIds(next)
    } catch (error) {
      console.error(`Science X could not save chapter ${id} for offline use`, error)
      setOfflineChapterError(error.message)
    } finally {
      setSavingOfflineChapterId('')
    }
  }
}

const localized = (language, english, hindi, marathi) => language === 'Hindi'
  ? (hindi || english)
  : language === 'Marathi'
    ? (marathi || english)
    : english

function readResumeLocation() {
  try {
    const saved = JSON.parse(localStorage.getItem('science-resume-location'))
    if (typeof saved?.subjectId !== 'string' || typeof saved?.chapterId !== 'string') return null
    return {
      subjectId: saved.subjectId,
      chapterId: saved.chapterId,
      pageIndex: Number.isInteger(saved.pageIndex) ? Math.max(0, saved.pageIndex) : 0,
    }
  } catch {
    return null
  }
}

function readRecentChapters() {
  try {
    const saved = JSON.parse(localStorage.getItem('science-recent-chapters'))
    return Array.isArray(saved)
      ? saved.filter(item => chaptersForSubject(item.subjectId).some(chapter => chapter.id === item.chapterId)).slice(0, 4)
      : []
  } catch {
    return []
  }
}

function readPreferredLanguage() {
  try {
    const saved = localStorage.getItem('science-language') || localStorage.getItem('science2-language')
    return ['English', 'Hindi', 'Marathi'].includes(saved) ? saved : 'English'
  } catch {
    return 'English'
  }
}

function readPreferredTextSize() {
  try {
    const saved = localStorage.getItem('science-text-size')
    return ['normal', 'large', 'largest'].includes(saved) ? saved : 'normal'
  } catch {
    return 'normal'
  }
}

let quizData = {
  gravitation: [
    ['The force that attracts every object towards Earth is called?', 'Gravitational force', 'Magnetic force', 'Friction', 'Nuclear force'],
    ['Escape velocity is the velocity needed to?', 'Escape Earth’s gravitational field', 'Orbit the Moon', 'Fall freely', 'Float in air'],
    ['Kepler’s laws describe the motion of?', 'Planets', 'Atoms', 'Electric charges', 'Chemical molecules'],
  ],
  'math1-linear-equations': [
    ['Which ordered pair satisfies 2x + y = 8?', '(3, 2)', '(2, 2)', '(1, 4)', '(0, 7)'],
    ['What is the x-intercept of 2x + 3y = 12?', '(6, 0)', '(0, 4)', '(3, 2)', '(12, 0)'],
    ['The lines x + y = 5 and x − y = 1 intersect at?', '(3, 2)', '(2, 3)', '(5, 1)', '(1, 5)'],
    ['When the determinant of a pair of linear equations is non-zero, the pair has?', 'One unique solution', 'No solution', 'Infinitely many solutions', 'Only y = 0 as a solution'],
    ['In elimination, why do we add equations after making coefficients opposite?', 'One variable cancels', 'Both variables cancel', 'The constants become zero', 'The equations become quadratic'],
  ],
  'math1-quadratic-equations': [
    ['Which is the standard form of a quadratic equation?', 'ax² + bx + c = 0, a ≠ 0', 'ax + b = 0', 'ax³ + bx² + c = 0', 'ax² + bx + c = 1 only'],
    ['What are the roots of x² − 5x + 6 = 0?', '2 and 3', '−2 and −3', '1 and 6', '−1 and −6'],
    ['The discriminant of x² + 2x + 5 = 0 is?', '−16', '16', '0', '−4'],
    ['If D = 0, a quadratic has?', 'One repeated real root', 'Two distinct real roots', 'No real roots', 'Three real roots'],
    ['For ax² + bx + c = 0, the product of the roots is?', 'c/a', '−b/a', '−c/a', 'b/c'],
  ],
  'math1-arithmetic-progression': [
    ['What is the common difference of 7, 11, 15, 19, …?', '4', '3', '−4', '11'],
    ['Which is the nth-term formula for an A.P.?', 'a + (n − 1)d', 'a + nd', 'n/2(a + l)', 'a × dⁿ'],
    ['Find the 10th term of 3, 7, 11, 15, ….', '39', '35', '40', '43'],
    ['Which formula gives the sum when the last term is known?', 'Sₙ = n/2(a + l)', 'Sₙ = a + (n − 1)d', 'Sₙ = nd', 'Sₙ = a × l'],
    ['How many equal steps are there when four means are inserted between two endpoints?', '5', '4', '3', '6'],
  ],
  'math1-financial-planning': [
    ['GST on a taxable value of ₹1,000 at 5% is?', '₹50', '₹5', '₹100', '₹1,050'],
    ['For an intra-state supply, total GST is split into?', 'CGST and SGST equally', 'IGST only', 'CGST only', 'SGST only'],
    ['Net GST payable after ITC is calculated as?', 'Output tax − eligible ITC', 'Output tax + eligible ITC', 'ITC − taxable value', 'Invoice value × GST rate'],
    ['Investment in shares before charges uses the share’s?', 'Market value', 'Dividend rate', 'GST rate', 'Face value only'],
    ['Units purchased in a mutual fund are found by?', 'Investment amount ÷ NAV', 'NAV ÷ investment amount', 'Investment amount × NAV', 'NAV + investment amount'],
  ],
  'math1-probability': [
    ['The set of all possible outcomes is called the?', 'Sample space', 'Event', 'Frequency', 'Complement'],
    ['Two coin tosses have how many ordered outcomes?', '4', '2', '3', '8'],
    ['For equally likely outcomes, P(E) equals?', 'n(E)/n(S)', 'n(S)/n(E)', 'n(E) + n(S)', '1 − n(S)'],
    ['If P(E) = 0.3, what is P(E′)?', '0.7', '0.3', '1.3', '0'],
    ['A probability must be in which interval?', '0 to 1 inclusive', '−1 to 1', '0 to 100 only', 'Greater than 1'],
  ],
  'math1-statistics': [
    ['The class mark of 10–20 is?', '15', '10', '20', '30'],
    ['The grouped direct mean is calculated as?', 'Σfᵢxᵢ/Σfᵢ', 'Σxᵢ/Σfᵢ', 'Σfᵢ/Σxᵢ', 'Σfᵢxᵢ'],
    ['In the assumed-mean method, dᵢ is?', 'xᵢ − A', 'xᵢ + A', 'A/xᵢ', 'fᵢ − xᵢ'],
    ['The median class is located using?', 'Cumulative frequency and N/2', 'The greatest class mark', 'The smallest frequency', 'The sum of class marks'],
    ['A frequency polygon plots class marks against?', 'Frequencies', 'Cumulative class widths', 'The mean', 'The median'],
  ],
  'math2-similarity': [
    ['The area of a triangle is?', '½ × base × perpendicular height', 'base × height', 'base + height', '2 × base × height'],
    ['If DE ∥ BC in triangle ABC, which ratio follows from the basic proportionality theorem?', 'AD/DB = AE/EC', 'AD/AB = EC/AC', 'AB/DB = AC/EC', 'AD/EC = DB/AE'],
    ['Which is a valid test for triangle similarity?', 'AA', 'AAA only', 'SSA in every case', 'Equal perimeters only'],
    ['An angle bisector divides the opposite side in the ratio of?', 'The adjacent sides', 'The triangle areas', 'The two angles', 'The altitudes'],
    ['If similar triangles have side ratio 2:5, their area ratio is?', '4:25', '2:5', '5:2', '4:10'],
  ],
  periodic: [
    ['Modern periodic table is arranged by?', 'Atomic number', 'Atomic mass only', 'Date of discovery', 'Density'],
    ['Elements in a group have similar?', 'Valence electrons', 'Atomic mass', 'Melting point only', 'Number of shells'],
    ['Metallic character generally from left to right?', 'Decreases', 'Increases', 'Does not change', 'Becomes zero'],
  ],
  reactions: [
    ['A reaction in which heat is released is?', 'Exothermic', 'Endothermic', 'Displacement', 'Neutralization'],
    ['Corrosion of iron is commonly called?', 'Rusting', 'Rancidity', 'Reduction', 'Sublimation'],
    ['A balanced equation has equal numbers of?', 'Atoms on both sides', 'Products only', 'Molecules only', 'Coefficients only'],
  ],
  electric: [
    ['Electric power is measured in?', 'Watts', 'Volts', 'Amperes', 'Ohms'],
    ['A motor converts electrical energy into?', 'Mechanical energy', 'Light only', 'Chemical energy', 'Heat only'],
    ['The heating effect follows Joule’s law and is proportional to?', 'I²Rt', 'IR', 'V/R²', 'P/t²'],
  ],
  heat: [
    ['Heat required to change state without temperature change is?', 'Latent heat', 'Specific heat', 'Conduction', 'Radiation'],
    ['Specific heat capacity depends on the?', 'Substance', 'Shape only', 'Location', 'Time of day'],
  ],
  refraction: [
    ['Light bends when it changes medium because of?', 'A change in speed', 'A change in colour', 'A change in mass', 'Gravity'],
    ['Snell’s law relates angles and?', 'Refractive indices', 'Colours', 'Wavelength only', 'Current'],
  ],
  lenses: [
    ['A convex lens is?', 'Converging', 'Diverging', 'Flat', 'Opaque'],
    ['The near point for a normal human eye is approximately?', '25 cm', '1 cm', '100 m', '1 m'],
  ],
  metallurgy: [
    ['A pure metal coated with a less reactive metal can be protected by?', 'Electroplating', 'Calcination', 'Leaching', 'Roasting'],
    ['Ionic compounds conduct electricity when?', 'Molten or dissolved', 'Dry and solid', 'Powdered but dry', 'In vacuum'],
  ],
  carbon: [
    ['A carbon atom normally forms?', 'Four covalent bonds', 'Two ionic bonds', 'One metallic bond', 'No bonds'],
    ['Ethanoic acid is commonly found in?', 'Vinegar', 'Petrol', 'Table salt', 'Bleach'],
  ],
  space: [
    ['A satellite in orbit remains in motion due to?', 'Gravity and tangential velocity', 'Magnetism', 'Air pressure', 'Solar electricity'],
    ['A launching base in India mentioned in the book is?', 'Sriharikota', 'Mumbai', 'Delhi', 'Pune'],
  ],
}

const localQuestionBankModules = import.meta.glob('../befor10th/*.json', { import: 'default' })

function getQuestionBankSubjectIds(bank = {}, filePath) {
  const source = `${bank.subject || ''} ${bank.title || ''} ${filePath}`.toLocaleLowerCase()
  if (/hindi|हिंदी/.test(source)) return /grammar|व्याकरण/.test(source) ? ['hindi-grammar', 'hindi'] : ['hindi']
  if (/english|अंग्रेज़ी/.test(source)) return /grammar/.test(source) ? ['english-grammar', 'english'] : ['english']
  if (/marathi|मराठी/.test(source)) return /grammar/.test(source) ? ['marathi-grammar', 'marathi'] : ['marathi']
  if (/math|गणित/.test(source)) return ['math1', 'math2']
  if (/science[\s_-]*(?:part[\s_-]*)?1/.test(source)) return ['science1']
  if (/science[\s_-]*(?:part[\s_-]*)?2/.test(source)) return ['science2']
  if (/history/.test(source)) return ['history']
  if (/civics/.test(source)) return ['civics']
  if (/geography/.test(source)) return ['geography']
  return []
}

const localQuestionBankCatalog = Object.entries(localQuestionBankModules).map(([filePath, load]) => ({
  filePath,
  load,
  subjectIds: getQuestionBankSubjectIds({}, filePath),
  questionCount: Number(filePath.match(/_(\d+)_mcqs\.json$/)?.[1] || 0),
}))

async function loadLocalQuestionBankMaterials(subjectId) {
  const banks = localQuestionBankCatalog.filter(bank => !subjectId || bank.subjectIds.includes(subjectId))
  return Promise.all(banks.map(async ({ filePath, load }) => {
    const bank = await load()
    const subjectIds = getQuestionBankSubjectIds(bank, filePath)
    return {
      subjectId: subjectIds[0],
      subjectIds,
      title: bank.title || filePath.split('/').pop(),
      subjectName: subjects.find(subject => subject.id === subjectIds[0])?.name,
      payload: bank,
    }
  }))
}

let builtInTeacherMaterials = []

function loadCourseData() {
  if (!courseDataPromise) {
    courseDataPromise = Promise.all([
      import('./science1CourseData.mjs'),
      import('./science2CourseData.mjs'),
      import('./mathCourseData.mjs'),
      import('./marathiCourseData.mjs'),
    ])
      .then(([science1, science2, math, marathi]) => {
        curriculum = science1.default
        loadScience1Chapter = science1.loadScience1Chapter
        loadAllScience1Chapters = science1.loadAllScience1Chapters
        marathiCurriculum = marathi.default
        science2Chapters = science2.default
        math1Chapters = math.math1Chapters
        math2Chapters = math.math2Chapters
        chaptersForSubject = subjectId => subjectId === 'science2'
          ? science2Chapters
          : subjectId === 'math1'
            ? math1Chapters
            : subjectId === 'math2'
              ? math2Chapters
              : subjectId === 'science1'
                ? curriculum.chapters
                : subjectId === 'marathi'
                  ? marathiCurriculum.chapters
                  : []
        allCourseChapters = [...curriculum.chapters, ...science2Chapters, ...marathiCurriculum.chapters, ...math1Chapters, ...math2Chapters]
        subjectIdForChapter = id =>
          math1Chapters.some(chapter => chapter.id === id)
            ? 'math1'
            : math2Chapters.some(chapter => chapter.id === id)
              ? 'math2'
              : marathiCurriculum.chapters.some(chapter => chapter.id === id)
                ? 'marathi'
                : science2Chapters.some(chapter => chapter.id === id)
                  ? 'science2'
                  : 'science1'
        for (const chapter of marathiCurriculum.chapters) {
          quizData[chapter.id] = chapter.questions.map(question => [
            question.question,
            question.answer,
            ...['अपूर्ण माहिती', 'योग्य पर्याय नाही', 'विरुद्ध अर्थ'].filter(option => option !== question.answer),
          ])
        }
        builtInTeacherMaterials = [
          ...Object.entries(quizData).map(([chapterId, questions]) => {
            const chapter = allCourseChapters.find(item => item.id === chapterId)
            return {
              subjectId: subjectIdForChapter(chapterId),
              title: `${chapter?.title || chapterId} assessment`,
              payload: {
                questions: questions.map(([question, answer, ...otherOptions]) => ({
                  question,
                  options: [answer, ...otherOptions],
                  correctIndex: 0,
                })),
              },
            }
          }),
          ...science2Chapters.map(chapter => ({
            subjectId: 'science2',
            title: `${chapter.title} assessment`,
            payload: {
              questions: chapter.topics.map(topic => ({
                question: topic.question,
                options: [topic.answer, ...topic.distractors],
                correctIndex: 0,
                explanation: topic.explanation,
              })),
            },
          })),
        ]
        return { curriculum, chaptersForSubject }
      })
      .catch(error => {
        courseDataPromise = null
        throw error
      })
  }
  return courseDataPromise
}

function readProgress() {
  try { return JSON.parse(localStorage.getItem('science-progress')) || {} } catch { return {} }
}

function readAccountProgress(accountId) {
  const accountKey = `science-progress:${accountId}`
  try {
    const saved = localStorage.getItem(accountKey)
    if (saved !== null) return JSON.parse(saved) || {}
    const owner = localStorage.getItem('science-local-progress-owner')
    if (owner && owner !== accountId) return {}
    const legacy = readProgress()
    localStorage.setItem(accountKey, JSON.stringify(legacy))
    localStorage.setItem('science-local-progress-owner', accountId)
    return legacy
  } catch {
    return {}
  }
}

function readAccountQuizHistory(accountId) {
  const accountKey = `${QUIZ_HISTORY_KEY}:${accountId}`
  try {
    const saved = localStorage.getItem(accountKey)
    if (saved !== null) return readQuizHistory({ getItem: () => saved })
    const owner = localStorage.getItem('science-local-progress-owner')
    if (owner && owner !== accountId) return {}
    const legacy = readQuizHistory()
    localStorage.setItem(accountKey, JSON.stringify(legacy))
    localStorage.setItem('science-local-progress-owner', accountId)
    return legacy
  } catch {
    return {}
  }
}

async function readApiJson(response) {
  const contentType = response.headers.get('content-type') || ''
  const text = await response.text()
  try {
    return JSON.parse(text)
  } catch {
    if (text.includes('DEPLOYMENT_NOT_FOUND')) {
      throw new Error('Vercel has no deployment assigned to this domain. Deploy the latest commit and check the project domain settings.')
    }
    if (!contentType.includes('application/json')) {
      const hostname = new URL(response.url).hostname
      if (['localhost', '127.0.0.1', '0.0.0.0'].includes(hostname)) {
        throw new Error('The Vite dev server does not run API functions. Start local development with `npm run dev:vercel`.')
      }
      if (contentType.includes('javascript')) {
        throw new Error('This API route was served as JavaScript instead of running as a function. Restart with `npm run dev:vercel` locally, or check that Vercel deployed the API functions.')
      }
      throw new Error(`Expected JSON from the API but received ${contentType || 'a non-JSON response'} (HTTP ${response.status}). Check the Vercel deployment logs and API functions.`)
    }
    throw new Error(`The API returned invalid JSON (${response.status}).`)
  }
}

async function clearPrivateOfflineLessons() {
  const cacheName = 'science-x-offline-content-v1'
  if (!('caches' in window) || !await caches.has(cacheName)) return
  const cache = await caches.open(cacheName)
  const requests = await cache.keys()
  await Promise.all(requests.filter(request => {
    const url = new URL(request.url)
    return url.pathname === '/api/content' && url.searchParams.has('chapterId')
  }).map(request => cache.delete(request)))
}

function getNotificationDeliveryMessage(delivery) {
  if (!delivery?.inApp) return 'Published, but the in-app student notification could not be saved.'
  const push = delivery.push
  if (push?.error) return `In-app notification saved. Browser push issue: ${push.error}`
  if (!push?.configured) return 'In-app notification saved. Browser push needs VAPID keys configured in Vercel.'
  if (!push.subscribers) return 'In-app notification saved. No students have enabled browser push yet.'
  if (push.failed) return `In-app notification saved. Browser push sent to ${push.sent} device(s); ${push.failed} delivery failed.`
  return `In-app notification saved. Browser push sent to ${push.sent} device(s).`
}

function applicationServerKey(value) {
  const padding = '='.repeat((4 - value.length % 4) % 4)
  const binary = window.atob((value + padding).replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(binary, character => character.charCodeAt(0))
}

function getInitialPage() {
  if (new URLSearchParams(window.location.search).get('open') === 'community') return 'community'
  return ({
    '/admin': 'admin',
    '/admin/test': 'admin-test',
    '/tests': 'tests',
    '/homework': 'homework',
    '/guide': 'guide',
    '/login': 'account',
    '/register': 'account',
    '/reset-password': 'reset-password',
  })[window.location.pathname] || 'home'
}

function PublicPage({ children }) {
  return <div className="public-shell">
    <a className="skip-link" href="#main-content">Skip to main content</a>
    <header className="public-brand"><span className="brand-mark" aria-hidden="true"><Atom size={21} /></span><span><strong>Science<span>X</span></strong><small>Learning platform</small></span></header>
    <main id="main-content" className="public-main" tabIndex={-1}>{children}</main>
  </div>
}

function AuthAccessPage({ account, adminSession, authError, setAccount, setAdminSession, onGuestAccess, navigate }) {
  return <div className="auth-access">
    <div className="auth-sign-in-label">SIGN IN</div>
    {authError && <p className="admin-error auth-system-error" role="alert">{authError}</p>}
    <AccountPage
      account={account}
      adminSession={adminSession}
      setAccount={setAccount}
      setAdminSession={setAdminSession}
      navigate={navigate}
    />
    <section className="guest-preview">
      <h2>Just looking around?</h2>
      <p>Browse the available lessons and textbooks without an account. Sign in to save chapter progress on this device.</p>
      <button className="secondary" type="button" onClick={onGuestAccess}>Explore as guest</button>
      <button className="text-button guide-link" type="button" onClick={() => navigate('guide')}>
        <CircleHelp size={15} /> New to Science X? Read the quick guide
      </button>
    </section>
  </div>
}

function GettingStartedPage({ guestMode = false, onGuestAccess, onSignIn, navigate }) {
  return (
    <div className="content getting-started">
      <PageHeading
        eyebrow="WELCOME TO SCIENCE X"
        title="A quick guide to learning"
        text="Find a subject, learn a chapter, and practise at your own pace."
      />
      <div className="guide-grid">
        <section className="panel guide-card">
          <span className="guide-number">01</span>
          <h2>Choose how to begin</h2>
          <p>Explore as a guest to preview lessons, or sign in with your student or teacher account. You can create a student account from the sign-in screen. Ask your administrator for a teacher account or setup link.</p>
        </section>
        <section className="panel guide-card">
          <span className="guide-number">02</span>
          <h2>Find a course</h2>
          <p>Open Home or Library, choose a subject, then select an available chapter. Science 1, Science 2, Mathematics 1, Mathematics 2 Chapter 1, and English resources currently have learning materials; other subjects may be coming soon.</p>
        </section>
        <section className="panel guide-card">
          <span className="guide-number">03</span>
          <h2>Learn and keep your place</h2>
          <p>Work through the chapter lessons and source materials, then mark the chapter complete. Use Continue to return to your recent lesson. Sign in to save chapter progress to your account on this device.</p>
        </section>
        <section className="panel guide-card">
          <span className="guide-number">04</span>
          <h2>Practise and review</h2>
          <p>Choose a subject to open Assessments, Question Bank, Revision, or the Formula Library. Quiz results help you review topics and follow your learning progress from the Dashboard.</p>
        </section>
        <section className="panel guide-card">
          <span className="guide-number">05</span>
          <h2>Ask the AI Teacher</h2>
          <p>Ask a study question or try a suggested prompt. The AI Teacher searches the learning materials available in Science X and can show source references; it does not use an external AI model.</p>
        </section>
        <section className="panel guide-card">
          <span className="guide-number">06</span>
          <h2>Use Science X offline</h2>
          <p>The Android APK is an app wrapper for the live website and needs an internet connection. In the website app, while online, use Download all for offline on the Dashboard to save supported lessons and textbooks for offline study. Sign-in and account features need internet.</p>
        </section>
      </div>
      <section className="panel guide-preferences">
        <h2>Make it comfortable</h2>
        <p>Use the language and text-size controls in the navigation, and the moon/sun button in the top bar to switch themes. Translations are available only for some lessons.</p>
      </section>
      <div className="guide-actions">
        {guestMode
          ? <button className="primary" type="button" onClick={() => navigate('library')}>Browse courses</button>
          : <button className="primary" type="button" onClick={onGuestAccess}>Explore as guest</button>}
        <button className="secondary" type="button" onClick={onSignIn}>{guestMode ? 'Sign in' : 'Sign in or create an account'}</button>
      </div>
    </div>
  )
}

function StudentNotificationCenter({ account, openSubject, openChapter, navigate }) {
  const [notifications, setNotifications] = useState([])
  const [open, setOpen] = useState(false)
  const [error, setError] = useState('')
  const [pushMessage, setPushMessage] = useState('')
  const [pushEnabled, setPushEnabled] = useState(false)
  const [busy, setBusy] = useState(false)
  const unreadCount = notifications.filter(notification => !notification.read).length
  const latestUnreadNotifications = notifications.filter(notification => !notification.read).slice(0, 5)

  const loadNotifications = useCallback(async () => {
    try {
      const response = await fetch('/api/notifications', { credentials: 'same-origin' })
      const result = await readApiJson(response)
      if (!response.ok) throw new Error(result.error || 'Could not load notifications.')
      setNotifications(result.notifications || [])
      setError('')
    } catch (loadError) {
      setError(loadError.message)
    }
  }, [])

  useEffect(() => {
    void loadNotifications()
    const timer = window.setInterval(() => { void loadNotifications() }, 60_000)
    return () => window.clearInterval(timer)
  }, [account.id, loadNotifications])

  useEffect(() => {
    let active = true
    async function checkSubscription() {
      if (!('serviceWorker' in navigator)) return
      try {
        const registration = await navigator.serviceWorker.getRegistration('/')
        const subscription = await registration?.pushManager.getSubscription()
        if (active) setPushEnabled(Boolean(subscription))
      } catch {
        if (active) setPushMessage('Could not check browser notification status.')
      }
    }
    void checkSubscription()
    return () => { active = false }
  }, [])

  async function markAsRead(notificationIds) {
    if (!notificationIds.length) return
    const response = await fetch('/api/notifications', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ notificationIds }),
    })
    const result = await readApiJson(response)
    if (!response.ok) throw new Error(result.error || 'Could not update notification status.')
    setNotifications(current => current.map(notification => notificationIds.includes(notification.id)
      ? { ...notification, read: true }
      : notification))
  }

  async function openNotification(notification) {
    try {
      await markAsRead([notification.id])
    } catch (markError) {
      setError(markError.message)
    }
    setOpen(false)
    if (notification.type === 'exam') navigate('tests')
    else if (notification.questionId || notification.section === 'community') navigate('community')
    else if (notification.chapterId) openChapter(notification.chapterId)
    else if (notification.subjectId && notification.section) {
      openSubject(notification.subjectId, notification.section)
    }
  }

  async function enablePush() {
    setBusy(true)
    setPushMessage('')
    try {
      if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) {
        throw new Error('Browser push notifications are not supported on this device.')
      }
      const keyResponse = await fetch('/api/notifications/key', { credentials: 'same-origin' })
      const keyResult = await readApiJson(keyResponse)
      if (!keyResponse.ok) throw new Error(keyResult.error || 'Could not prepare browser notifications.')
      if (!keyResult.enabled || !keyResult.publicKey) {
        throw new Error('Browser push is not configured yet. Contact the administrator.')
      }

      const permission = Notification.permission === 'granted'
        ? 'granted'
        : await Notification.requestPermission()
      if (permission !== 'granted') throw new Error('Allow browser notifications to receive course updates.')

      const registration = await navigator.serviceWorker.register('/service-worker.js')
      let subscription = await registration.pushManager.getSubscription()
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: applicationServerKey(keyResult.publicKey),
        })
      }
      const response = await fetch('/api/notifications/subscription', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(subscription),
      })
      const result = await readApiJson(response)
      if (!response.ok) throw new Error(result.error || 'Could not enable browser notifications.')
      setPushEnabled(true)
      setPushMessage('Browser notifications are enabled.')
    } catch (pushError) {
      setPushMessage(pushError.message)
    } finally {
      setBusy(false)
    }
  }

  async function disablePush() {
    setBusy(true)
    setPushMessage('')
    try {
      const registration = await navigator.serviceWorker.getRegistration('/')
      const subscription = await registration?.pushManager.getSubscription()
      if (subscription) {
        const response = await fetch('/api/notifications/subscription', {
          method: 'DELETE',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ endpoint: subscription.endpoint }),
        })
        const result = await readApiJson(response)
        if (!response.ok) throw new Error(result.error || 'Could not disable browser notifications.')
        await subscription.unsubscribe()
      }
      setPushEnabled(false)
      setPushMessage('Browser notifications are disabled.')
    } catch (pushError) {
      setPushMessage(pushError.message)
    } finally {
      setBusy(false)
    }
  }

  return <div className="notification-center">
    <button
      className="icon-button notification-toggle"
      type="button"
      aria-label={unreadCount ? `Notifications, ${unreadCount} unread` : 'Notifications'}
      aria-expanded={open}
      onClick={() => { setOpen(value => !value); if (!open) void loadNotifications() }}
    >
      <Bell size={18} />
      {unreadCount > 0 && <span className="notification-badge">{unreadCount > 99 ? '99+' : unreadCount}</span>}
    </button>
    {open && <section className="notification-popover" aria-label="Student notifications">
      <div className="notification-popover-heading">
        <strong>Notifications</strong>
        <button className="icon-button" type="button" aria-label="Close notifications" onClick={() => setOpen(false)}><X size={15} /></button>
      </div>
      {error && <p className="notification-error" role="alert">{error}</p>}
      {!notifications.length && !error && <p className="notification-empty">No notifications yet.</p>}
      {notifications.length > 0 && !latestUnreadNotifications.length && !error && <p className="notification-empty">You’re all caught up.</p>}
      {latestUnreadNotifications.length > 0 && <div className="notification-list">
        {latestUnreadNotifications.map(notification => <button
          className="notification-item unread"
          key={notification.id}
          type="button"
          onClick={() => void openNotification(notification)}
        >
          <strong>{notification.title}</strong>
          <span>{notification.body}</span>
          <small>{new Date(notification.createdAt).toLocaleString()}</small>
        </button>)}
      </div>}
      {pushEnabled
        ? <button className="secondary notification-push-button" type="button" onClick={() => void disablePush()} disabled={busy}>
          {busy ? 'Updating…' : 'Disable browser notifications'}
        </button>
        : <button className="secondary notification-push-button" type="button" onClick={() => void enablePush()} disabled={busy}>
          {busy ? 'Enabling…' : 'Enable browser notifications'}
        </button>}
      {pushMessage && <p className="notification-error" role="status">{pushMessage}</p>}
    </section>}
  </div>
}

function App() {
  const [initialStudyLocation] = useState(readResumeLocation)
  const [page, setPage] = useState(getInitialPage)
  const [subjectId, setSubjectId] = useState(initialStudyLocation?.subjectId || 'science1')
  const [sectionToOpen, setSectionToOpen] = useState('dashboard')
  const [chapterId, setChapterId] = useState(initialStudyLocation?.chapterId || 'gravitation')
  const [resumeLocation, setResumeLocation] = useState(initialStudyLocation)
  const [recentChapters, setRecentChapters] = useState(readRecentChapters)
  const [progress, setProgress] = useState(readProgress)
  const [quizHistory, setQuizHistory] = useState(() => readQuizHistory())
  const [progressSharing, setProgressSharing] = useState(false)
  const [progressSharingAccountId, setProgressSharingAccountId] = useState('')
  const [progressSharingStatus, setProgressSharingStatus] = useState('loading')
  const [progressSyncStatus, setProgressSyncStatus] = useState('')
  const [language, setLanguage] = useState(readPreferredLanguage)
  const [textSize, setTextSize] = useState(readPreferredTextSize)
  const [sidebar, setSidebar] = useState(false)
  const [dark, setDark] = useState(false)
  const [guestMode, setGuestMode] = useState(false)
  const [search, setSearch] = useState('')
  const [account, setAccount] = useState(null)
  const [adminSession, setAdminSession] = useState(false)
  const [authStatus, setAuthStatus] = useState('checking')
  const [courseDataReady, setCourseDataReady] = useState(false)
  const [courseDataError, setCourseDataError] = useState('')
  const [courseDataRetry, setCourseDataRetry] = useState(0)
  const [science1Chapter, setScience1Chapter] = useState(null)
  const [science1ChapterLoadStatus, setScience1ChapterLoadStatus] = useState('idle')
  const [science1ChapterLoadError, setScience1ChapterLoadError] = useState('')
  const [science1ChapterRetry, setScience1ChapterRetry] = useState(0)
  const [offlineScience1ChapterIds, setOfflineScience1ChapterIds] = useState(readOfflineScience1ChapterIds)
  const [savingOfflineChapterId, setSavingOfflineChapterId] = useState('')
  const [offlineChapterError, setOfflineChapterError] = useState('')
  const [authError, setAuthError] = useState('')
  const [signingOut, setSigningOut] = useState(false)
  const [signOutError, setSignOutError] = useState('')
  const [offline, setOffline] = useState(() => navigator.onLine === false)
  const [installPrompt, setInstallPrompt] = useState(null)
  const [pwaError, setPwaError] = useState('')

  useEffect(() => {
    let active = true
    const updateConnection = () => setOffline(navigator.onLine === false)
    const captureInstallPrompt = event => {
      event.preventDefault()
      setInstallPrompt(event)
    }
    const clearInstallPrompt = () => setInstallPrompt(null)

    window.addEventListener('online', updateConnection)
    window.addEventListener('offline', updateConnection)
    window.addEventListener('beforeinstallprompt', captureInstallPrompt)
    window.addEventListener('appinstalled', clearInstallPrompt)
    if (import.meta.env.PROD && 'serviceWorker' in navigator) {
      navigator.serviceWorker.register('/service-worker.js').catch(error => {
        console.error('Science X offline support could not start', error)
        if (active) setPwaError('Offline support could not be enabled. Check your connection and reload.')
      })
    }
    return () => {
      active = false
      window.removeEventListener('online', updateConnection)
      window.removeEventListener('offline', updateConnection)
      window.removeEventListener('beforeinstallprompt', captureInstallPrompt)
      window.removeEventListener('appinstalled', clearInstallPrompt)
    }
  }, [])

  useEffect(() => {
    if (authStatus === 'authenticated' && !guestMode) {
      const progressKey = account?.role === 'student' && account.id
        ? `science-progress:${account.id}`
        : 'science-progress'
      localStorage.setItem(progressKey, JSON.stringify(progress))
    }
  }, [account?.id, account?.role, progress, authStatus, guestMode])
  useEffect(() => {
    if (authStatus !== 'authenticated' || guestMode || !account?.id ||
      !['student', 'teacher', 'admin'].includes(account.role)) return

    let active = true
    const sendPresence = async () => {
      if (!active || document.visibilityState !== 'visible' || navigator.onLine === false) return
      try {
        const response = await fetch('/api/auth?action=presence', {
          method: 'POST',
          credentials: 'same-origin',
        })
        if (!response.ok) {
          const result = await readApiJson(response)
          throw new Error(result.error || 'Could not update account activity.')
        }
      } catch (error) {
        console.error('Science X could not update account activity', error)
      }
    }
    const timer = window.setInterval(() => { void sendPresence() }, 60_000)
    const updatePresence = () => { void sendPresence() }
    document.addEventListener('visibilitychange', updatePresence)
    window.addEventListener('online', updatePresence)
    void sendPresence()
    return () => {
      active = false
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', updatePresence)
      window.removeEventListener('online', updatePresence)
    }
  }, [account?.id, account?.role, authStatus, guestMode])
  useEffect(() => {
    if (authStatus !== 'authenticated' || account?.role !== 'student') {
      setProgressSharing(false)
      setProgressSharingAccountId('')
      setProgressSharingStatus('ready')
      return
    }

    let active = true
    setProgressSharing(false)
    setProgressSharingAccountId('')
    setProgressSharingStatus('loading')
    fetch('/api/course-content?action=progress', { credentials: 'same-origin' })
      .then(async response => {
        const result = await readApiJson(response)
        if (!response.ok) throw new Error(result.error || 'Could not load progress-sharing settings.')
        return result
      })
      .then(result => {
        if (!active) return
        setProgressSharing(Boolean(result.sharing))
        setProgressSharingAccountId(account.id)
        setProgressSharingStatus('ready')
      })
      .catch(error => {
        if (!active) return
        setProgressSharingStatus(error.message)
      })
    return () => { active = false }
  }, [account?.id, account?.role, authStatus])
  useEffect(() => {
    if (offline || !progressSharing || progressSharingAccountId !== account?.id || account?.role !== 'student') return
    let active = true
    const timer = window.setTimeout(async () => {
      setProgressSyncStatus('syncing')
      try {
        const response = await fetch('/api/course-content?action=progress', {
          method: 'PUT',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sharing: true, progress, quizHistory }),
        })
        const result = await readApiJson(response)
        if (!response.ok) throw new Error(result.error || 'Could not sync learning progress.')
        if (active) setProgressSyncStatus('synced')
      } catch (error) {
        if (active) setProgressSyncStatus(error.message)
      }
    }, 600)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [account?.id, account?.role, offline, progress, progressSharing, progressSharingAccountId, quizHistory])
  useEffect(() => {
    try { localStorage.setItem('science-language', language) } catch { /* Optional preference storage. */ }
  }, [language])
  useEffect(() => {
    try { localStorage.setItem('science-text-size', textSize) } catch { /* Optional preference storage. */ }
    document.documentElement.dataset.textSize = textSize
  }, [textSize])
  useEffect(() => {
    if (resumeLocation) {
      try { localStorage.setItem('science-resume-location', JSON.stringify(resumeLocation)) } catch { /* Optional preference storage. */ }
    }
  }, [resumeLocation])
  useEffect(() => {
    try { localStorage.setItem('science-recent-chapters', JSON.stringify(recentChapters)) } catch { /* Optional preference storage. */ }
  }, [recentChapters])
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  }, [dark])
  useEffect(() => {
    let active = true
    const readSession = async path => {
      const response = await fetch(path, { credentials: 'same-origin' })
      const result = await readApiJson(response)
      if (!response.ok) throw new Error(result.error || `Could not check sign-in (${response.status}).`)
      return result
    }

    Promise.allSettled([readSession('/api/auth/session'), readSession('/api/admin/session')])
      .then(([accountResult, adminResult]) => {
        if (!active) return
        const signedInAccount = accountResult.status === 'fulfilled' && accountResult.value.authenticated
          ? accountResult.value.account
          : null
        const signedInAdmin = adminResult.status === 'fulfilled' && Boolean(adminResult.value.authenticated)
        setAccount(signedInAccount)
        setAdminSession(signedInAdmin)
        if (signedInAccount || signedInAdmin) {
          if (signedInAccount?.role === 'student') {
            setProgress(readAccountProgress(signedInAccount.id))
            setQuizHistory(readAccountQuizHistory(signedInAccount.id))
          } else {
            setProgress({})
            setQuizHistory({})
          }
          setAuthStatus('authenticated')
          return
        }
        setProgress({})
        const failures = [accountResult, adminResult].filter(result => result.status === 'rejected')
        if (failures.length) {
          if (navigator.onLine === false) {
            setProgress({})
            setGuestMode(true)
            setAuthStatus('unauthenticated')
            return
          }
          setAuthError([...new Set(failures.map(result => result.reason?.message).filter(Boolean))].join(' '))
          setAuthStatus('error')
        } else {
          setAuthStatus('unauthenticated')
        }
      })
    return () => { active = false }
  }, [])

  const offlineGuest = guestMode && offline
  const chapters = guestMode && !offlineGuest ? guestChaptersForSubject(subjectId) : chaptersForSubject(subjectId)
  const chapter = chapters.find(c => c.id === chapterId) || chapters[0] || curriculum.chapters[0]
  const subject = subjects.find(item => item.id === subjectId) || subjects.find(item => item.id === 'science1')
  const subjectHasContent = chapters.length > 0
  const lessonLanguage = subjectId === 'marathi'
    ? (language === 'Hindi' ? 'Hindi' : 'Marathi')
    : (language === 'Marathi' ? 'English' : language)
  const completed = chapters.filter(item => progress[item.id]).length
  const completionPercent = chapters.length ? Math.round(completed / chapters.length * 100) : 0
  const saveQuizAttempt = (id, score, total) => {
    const nextHistory = recordQuizAttempt(quizHistory, { chapterId: id, score, total })
    setQuizHistory(nextHistory)
    try {
      const historyKey = account?.role === 'student'
        ? `${QUIZ_HISTORY_KEY}:${account.id}`
        : QUIZ_HISTORY_KEY
      localStorage.setItem(historyKey, JSON.stringify(nextHistory))
      return true
    } catch (error) {
      console.error('Science X could not save quiz history', error)
      return false
    }
  }
  const installApp = async () => {
    if (!installPrompt) return
    try {
      await installPrompt.prompt()
      await installPrompt.userChoice
      setInstallPrompt(null)
    } catch (error) {
      console.error('Science X install prompt failed', error)
      setPwaError('The app could not be installed. Try again from your browser menu.')
    }
  }
  const authenticated = Boolean(account || adminSession)
  const canSaveProgress = authenticated && !guestMode
  useEffect(() => {
    const needsCourseData = authenticated || guestMode || ['admin', 'admin-test'].includes(page)
    if (courseDataReady || !needsCourseData) return
    let active = true
    setCourseDataError('')
    loadCourseData()
      .then(data => {
        if (!active) return
        const savedLocation = initialStudyLocation
        const savedChapter = savedLocation
          ? data.chaptersForSubject(savedLocation.subjectId).find(item => item.id === savedLocation.chapterId)
          : null
        if (savedChapter) {
          setResumeLocation({
            ...savedLocation,
            pageIndex: Math.min(savedLocation.pageIndex, savedChapter.pages.length - 1),
          })
          setSubjectId(savedLocation.subjectId)
          setChapterId(savedChapter.id)
        } else if (savedLocation) {
          setResumeLocation(null)
          setSubjectId('science1')
          setChapterId(data.curriculum.chapters[0]?.id || 'gravitation')
        }
        setRecentChapters(readRecentChapters())
        setCourseDataReady(true)
      })
      .catch(error => {
        console.error('Science X course data could not load', error)
        if (active) setCourseDataError(error.message)
      })
    return () => { active = false }
  }, [authenticated, guestMode, courseDataReady, courseDataRetry, initialStudyLocation, page])
  useEffect(() => {
    if (!courseDataReady || page !== 'chapter' || subjectId !== 'science1') return
    let active = true
    setScience1Chapter(null)
    setScience1ChapterLoadStatus('loading')
    setScience1ChapterLoadError('')
    loadScience1Chapter(chapterId)
      .then(loadedChapter => {
        if (!active) return
        setScience1Chapter(loadedChapter)
        setScience1ChapterLoadStatus('ready')
      })
      .catch(error => {
        console.error('Science X Science 1 chapter pages could not load', error)
        if (!active) return
        setScience1ChapterLoadError(error.message)
        setScience1ChapterLoadStatus('error')
      })
    return () => { active = false }
  }, [courseDataReady, page, subjectId, chapterId, science1ChapterRetry])
  const resumeChapter = allCourseChapters.find(item => item.id === resumeLocation?.chapterId)
  const navigate = useCallback((next) => {
    setPage(next)
    setSidebar(false)
    const route = {
      admin: '/admin',
      'admin-test': '/admin/test',
      tests: '/tests',
      homework: '/homework',
      guide: '/guide',
    }[next]
    if (route) {
      window.history.replaceState(null, '', route)
    } else if (window.location.pathname !== '/' || window.location.search) {
      window.history.replaceState(null, '', '/')
    }
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }, [])
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return
    const handleServiceWorkerMessage = event => {
      if (event.data?.type !== 'science-navigate') return
      if (event.data.section === 'community') navigate('community')
      else if (event.data.section === 'tests') navigate('tests')
    }
    navigator.serviceWorker.addEventListener('message', handleServiceWorkerMessage)
    return () => navigator.serviceWorker.removeEventListener('message', handleServiceWorkerMessage)
  }, [navigate])
  async function signOutFromTopbar() {
    setSigningOut(true)
    setSignOutError('')
    try {
      await clearPrivateOfflineLessons()
      const endpoint = adminSession || account?.role === 'admin'
        ? '/api/admin/logout'
        : '/api/auth/logout'
      const response = await fetch(endpoint, { method: 'POST', credentials: 'same-origin' })
      const result = await readApiJson(response)
      if (!response.ok) throw new Error(result.error || 'Sign-out failed.')
      setAccount(null)
      setAdminSession(false)
      setAuthStatus('unauthenticated')
      setAuthError('')
    } catch (error) {
      setSignOutError(error.message)
    } finally {
      setSigningOut(false)
    }
  }
  const saveResumePage = useCallback((id, pageIndex) => {
    const owner = subjectIdForChapter(id)
    setResumeLocation({ subjectId: owner, chapterId: id, pageIndex })
  }, [])
  const openChapter = (id, pageIndex = 0) => {
    const owner = subjectIdForChapter(id)
    if (guestMode && !offline) {
      const firstChapter = guestChaptersForSubject(owner)[0]
      if (!firstChapter || firstChapter.id !== id) {
        openSignIn()
        return
      }
    }
    setSubjectId(owner)
    setChapterId(id)
    setResumeLocation({ subjectId: owner, chapterId: id, pageIndex })
    setRecentChapters(current => [{ subjectId: owner, chapterId: id }, ...current.filter(item => item.chapterId !== id)].slice(0, 4))
    navigate('chapter')
  }
  const openQuizChapter = id => {
    const owner = subjectIdForChapter(id)
    if (guestMode && !offline && guestChaptersForSubject(owner)[0]?.id !== id) {
      openSignIn()
      return
    }
    setSubjectId(owner)
    setChapterId(id)
    navigate('quiz')
  }
  const openSubject = (id, destination = 'subject') => {
    setSubjectId(id)
    const firstChapter = chaptersForSubject(id)[0]
    if (firstChapter) setChapterId(firstChapter.id)
    navigate(destination)
  }
  const openSection = (section) => {
    if (guestMode && !offline && !['home', 'guide', 'library', 'subject', 'chapter'].includes(section)) {
      openSignIn()
      return
    }
    if (section === 'community' && !account && !adminSession) {
      openSignIn()
      return
    }
    if (section === 'teacher') {
      navigate(section)
      return
    }
    if (['dashboard', 'lab', 'quiz', 'question-bank', 'revision'].includes(section)) {
      setSectionToOpen(section)
      navigate('subject-picker')
      return
    }
    navigate(section)
  }
  const sectionTitle = navItems.find(([id]) => id === sectionToOpen)?.[1] || 'this section'
  const continueLearning = () => {
    if (resumeLocation) openChapter(resumeLocation.chapterId, resumeLocation.pageIndex)
    else openChapter(chapter.id)
  }
  const enterGuestMode = () => {
    setGuestMode(true)
    setProgress({})
    setSubjectId('science1')
    setChapterId('gravitation')
    setResumeLocation({ subjectId: 'science1', chapterId: 'gravitation', pageIndex: 0 })
    navigate('home')
  }
  const openSignIn = () => {
    setGuestMode(false)
    navigate('account')
  }
  const updateAccount = nextAccount => {
    setAccount(nextAccount)
    if (nextAccount) {
      setProgressSharing(false)
      setProgressSharingAccountId('')
      setProgressSyncStatus('')
      setGuestMode(false)
      setAuthStatus('authenticated')
      if (nextAccount.role === 'student') {
        setProgress(readAccountProgress(nextAccount.id))
        setQuizHistory(readAccountQuizHistory(nextAccount.id))
      } else {
        setProgress({})
        setQuizHistory({})
      }
    } else {
      setProgressSharing(false)
      setProgressSharingAccountId('')
      setAuthStatus('unauthenticated')
    }
  }
  const changeTextSize = direction => {
    const sizes = ['normal', 'large', 'largest']
    const currentIndex = sizes.indexOf(textSize)
    const nextIndex = Math.max(0, Math.min(sizes.length - 1, currentIndex + direction))
    setTextSize(sizes[nextIndex])
  }

  if (authStatus === 'checking' && !['admin', 'admin-test', 'reset-password'].includes(page)) {
    return <PublicPage><div className="auth-loading">Checking your sign-in…</div></PublicPage>
  }
  if (!authenticated && !guestMode && !['admin', 'admin-test'].includes(page)) {
    if (page === 'reset-password') {
      return <PublicPage><PasswordSetupPage navigate={navigate} /></PublicPage>
    }
    if (page === 'guide') {
      return <PublicPage>
        <GettingStartedPage onGuestAccess={enterGuestMode} onSignIn={() => navigate('account')} />
      </PublicPage>
    }
    return <PublicPage>
      <AuthAccessPage
        account={account}
        adminSession={adminSession}
        authError={authError}
        setAccount={updateAccount}
        setAdminSession={setAdminSession}
        onGuestAccess={enterGuestMode}
        navigate={navigate}
      />
    </PublicPage>
  }

  if ((authenticated || guestMode || ['admin', 'admin-test'].includes(page)) && !courseDataReady) {
    return <PublicPage>
      <section className="course-data-loading" aria-live="polite">
        {courseDataError
          ? <>
              <p role="alert">Learning content could not be loaded: {courseDataError}</p>
              <button className="primary" type="button" onClick={() => setCourseDataRetry(attempt => attempt + 1)}>Retry loading lessons</button>
            </>
          : <p role="status">Preparing your learning space…</p>}
      </section>
    </PublicPage>
  }

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">Skip to main content</a>
      <aside id="primary-sidebar" className={`sidebar ${sidebar ? 'open' : ''}`}>
        <button className="brand" onClick={() => navigate('home')}>
          <span className="brand-mark"><Atom size={21} /></span>
          <span><strong>Science<span>X</span></strong><small>Learning platform</small></span>
        </button>
        <nav aria-label="Main navigation">
          <p className="nav-label">LEARNING</p>
          {(guestMode
            ? offlineGuest
              ? navItems.filter(([id]) => !['account', 'community', 'tests', 'homework'].includes(id))
              : navItems.filter(([id]) => ['home', 'guide', 'library'].includes(id))
            : navItems).map(([id, label, Icon]) => (
            <button key={id} className={page === id || (page === 'subject-picker' && sectionToOpen === id) ? 'active' : ''} onClick={() => openSection(id)}>
              <Icon size={18} /><span>{label}</span>
            </button>
          ))}
        </nav>
        <AppPreferences
          className="sidebar-preferences"
          language={lessonLanguage}
          subjectId={subjectId}
          setLanguage={setLanguage}
          textSize={textSize}
          changeTextSize={changeTextSize}
        />
        <div className="sidebar-progress">
          <div className="progress-head"><span>{guestMode ? 'Sign in to save progress' : 'Course progress'}</span><b>{completionPercent}%</b></div>
          <div
            className="track"
            role="progressbar"
            aria-label={`${subject.name} progress`}
            aria-valuemin="0"
            aria-valuemax="100"
            aria-valuenow={completionPercent}
            aria-valuetext={`${completed} of ${chapters.length} chapters completed`}
          ><div style={{ width: `${completionPercent}%` }} /></div>
        </div>
        <button className="profile" onClick={guestMode ? openSignIn : () => navigate('account')}>
          <span className="avatar"><CircleUserRound size={22} /></span>
          <span><strong>{account?.name || (adminSession ? 'Administrator' : guestMode ? 'Guest learner' : 'Science Student')}</strong><small>{account?.role || (adminSession ? 'Admin' : guestMode ? 'Preview mode' : 'Std X learner')}</small></span>
          <ChevronRight size={16} />
        </button>
      </aside>
      {sidebar && <button className="backdrop" aria-label="Close menu" onClick={() => setSidebar(false)} />}

      <main>
        <header className="topbar">
          <button
            className="icon-button menu-button"
            type="button"
            aria-label="Open navigation menu"
            aria-controls="primary-sidebar"
            aria-expanded={sidebar}
            onClick={() => setSidebar(true)}
          ><Menu size={20} /></button>
          <div className="global-search">
            <Search size={17} />
            <input aria-label="Search subjects and chapters" value={search} onChange={e => setSearch(e.target.value)} onKeyDown={e => e.key === 'Enter' && navigate('library')} placeholder="Search subjects and chapters..." />
            <kbd>⌘ K</kbd>
          </div>
          <AppPreferences
            className="topbar-preferences"
            language={lessonLanguage}
            subjectId={subjectId}
            setLanguage={setLanguage}
            textSize={textSize}
            changeTextSize={changeTextSize}
          />
          {signOutError && <span className="topbar-signout-error" role="alert">{signOutError}</span>}
          <div className="top-actions">
            <button className="icon-button" type="button" aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'} onClick={() => setDark(v => !v)}>{dark ? <Sun size={18} /> : <Moon size={18} />}</button>
            <button className="continue-button" onClick={continueLearning} aria-label={resumeChapter ? `Continue ${resumeChapter.title}` : 'Start learning'}><Play size={15} fill="currentColor" /> Continue</button>
            {(account || adminSession) && <StudentNotificationCenter
              account={account || { id: 'environment-admin' }}
              openSubject={openSubject}
              openChapter={openChapter}
              navigate={navigate}
            />}
            {guestMode && <span className="guest-mode-badge">Guest · progress not saved</span>}
            {guestMode && <button className="secondary top-sign-out" onClick={openSignIn}>Sign in</button>}
            {authenticated && <button className="secondary top-sign-out" onClick={signOutFromTopbar} disabled={signingOut}>
              <LogOut size={15} />{signingOut ? 'Signing out…' : 'Sign out'}
            </button>}
          </div>
        </header>
        {(offline || installPrompt || pwaError) && <div className={`app-status-banner ${offline ? 'offline' : ''}`} role="status">
          <span>
            {offline
              ? 'You’re offline. Previously loaded lessons and practice may still be available.'
              : pwaError || 'Install Science X for faster access to your lessons and practice.'}
          </span>
          {offline && <button className="secondary" type="button" onClick={() => window.location.reload()}>Retry connection</button>}
          {installPrompt && <button className="secondary" type="button" onClick={() => void installApp()}>Install app</button>}
        </div>}

        <div id="main-content" tabIndex={-1}>
        {page === 'home' && <HomePage
          completed={completed}
          progress={progress}
          navigate={navigate}
          subjects={subjects}
          openSubject={openSubject}
          openChapter={openChapter}
          continueLearning={continueLearning}
          resumeChapter={resumeChapter}
          resumeLocation={resumeLocation}
          recentChapters={recentChapters}
          allChapters={guestMode && !offlineGuest ? allCourseChapters.filter(chapter => chapter.number === 1) : allCourseChapters}
          guestMode={guestMode}
        />}
        {page === 'library' && <LibraryPage subjects={subjects} search={search} setSearch={setSearch} openSubject={openSubject} />}
        {page === 'subject' && (subject.id === 'english'
          ? <Suspense fallback={<div className="content" role="status">Loading English resources…</div>}>
              <EnglishResourcePage navigate={navigate} canManageResources={account?.role === 'teacher' || account?.role === 'admin' || adminSession} />
            </Suspense>
          : <SubjectPage
              subject={subject}
              navigate={navigate}
              openChapter={openChapter}
              guestMode={guestMode}
              language={lessonLanguage}
              offline={offline}
              savedOfflineChapterIds={offlineScience1ChapterIds}
              savingOfflineChapterId={savingOfflineChapterId}
              offlineChapterError={offlineChapterError}
              onSaveScience1Chapter={saveScience1ChapterOffline}
            />)}
        {page === 'english-resources' && <Suspense fallback={<div className="content" role="status">Loading English resources…</div>}>
          <EnglishResourcePage navigate={navigate} canManageResources={account?.role === 'teacher' || account?.role === 'admin' || adminSession} />
        </Suspense>}
        {page === 'english-faster' && <Suspense fallback={<div className="content" role="status">Loading English resources…</div>}>
          <EnglishResourcePage resource="faster" navigate={navigate} canManageResources={account?.role === 'teacher' || account?.role === 'admin' || adminSession} />
        </Suspense>}
        {page === 'english-faster-document' && <Suspense fallback={<div className="content" role="status">Loading Faster.docx…</div>}>
          <FasterDocumentViewer navigate={navigate} canManageResources={account?.role === 'teacher' || account?.role === 'admin' || adminSession} />
        </Suspense>}
        {page === 'subject-picker' && <SubjectPicker subjects={subjects} sectionTitle={sectionTitle} openSubject={openSubject} destination={sectionToOpen} guestMode={guestMode} />}
        {page !== 'home' && page !== 'guide' && page !== 'library' && page !== 'formulas' && page !== 'subject' && page !== 'subject-picker' && page !== 'teacher' && page !== 'community' && page !== 'tests' && page !== 'homework' && <CourseContext subject={subject} navigate={navigate} />}
        {page === 'guide' && <GettingStartedPage guestMode={guestMode} onGuestAccess={enterGuestMode} onSignIn={openSignIn} navigate={navigate} />}
        {page === 'dashboard' && (subjectHasContent ? <DashboardPage chapters={chapters} openChapter={openChapter} openQuizChapter={openQuizChapter} progress={progress} completed={completed} quizHistory={quizHistory} canViewSharedProgress={['teacher', 'admin'].includes(account?.role) || adminSession} /> : <SubjectComingSoon subject={subject} navigate={navigate} />)}
        {page === 'chapter' && subjectHasContent && (subject.id === 'science2'
          ? <Suspense fallback={<div className="content" role="status">Loading chapter…</div>}>
              <Science2ChapterPage
                key={chapter.id}
                chapter={chapter}
                chapters={chapters}
                complete={!!progress[chapter.id]}
                canSaveProgress={canSaveProgress}
                initialPageIndex={resumeLocation?.chapterId === chapter.id ? resumeLocation.pageIndex : 0}
                onPageChange={saveResumePage}
                onComplete={() => {
                  if (canSaveProgress) setProgress(current => ({ ...current, [chapter.id]: true }))
                  else openSignIn()
                }}
                openChapter={openChapter}
                navigate={navigate}
                openSection={openSection}
                language={lessonLanguage}
                setLanguage={setLanguage}
              />
            </Suspense>
          : <Suspense fallback={<div className="content" role="status">Loading chapter…</div>}>
              <ChapterPage
                key={chapter.id}
                chapter={chapter}
                chapters={chapters}
                openChapter={openChapter}
                progress={progress}
                setProgress={setProgress}
                canSaveProgress={canSaveProgress}
                onRequireSignIn={openSignIn}
                initialPageIndex={resumeLocation?.chapterId === chapter.id ? resumeLocation.pageIndex : 0}
                onPageChange={saveResumePage}
                language={lessonLanguage}
                setLanguage={setLanguage}
                navigate={navigate}
                openSection={openSection}
              />
            </Suspense>)}
        {page === 'formulas' && <FormulaLibraryPage subjects={subjects} guestMode={guestMode} />}
        {page === 'teacher' && <TeacherPage />}
        {page === 'community' && <CommunityPage account={account || { id: 'environment-admin', name: 'Administrator', role: 'admin' }} />}
        {page === 'lab' && (subject.id === 'science2'
          ? <Suspense fallback={<div className="content" role="status">Loading activities…</div>}>
              <Science2ActivityPage chapters={chapters} openChapter={openChapter} language={lessonLanguage} setLanguage={setLanguage} />
            </Suspense>
          : subject.id === 'math1'
            ? <div className="content"><PageHeading eyebrow="SIMULATION LAB" title="Math simulations coming soon" text="The Math 1 Chapter 1 lessons, worked practice, and formulas are available from the Library and Formula section." /></div>
            : subjectHasContent ? <LabPage /> : <SubjectComingSoon subject={subject} navigate={navigate} />)}
        {page === 'quiz' && (subject.id === 'science2'
          ? <Suspense fallback={<div className="content" role="status">Loading quiz…</div>}>
              <Science2QuizPage chapter={chapter} language={lessonLanguage} setLanguage={setLanguage} onQuizComplete={saveQuizAttempt} />
            </Suspense>
          : subjectHasContent ? <QuizPage chapter={chapter} language={lessonLanguage} onQuizComplete={saveQuizAttempt} /> : <SubjectComingSoon subject={subject} navigate={navigate} />)}
        {page === 'tests' && !guestMode && <Suspense fallback={<div className="content" role="status">Loading tests…</div>}>
          <TestPage account={account || { name: 'Administrator', role: 'admin' }} />
        </Suspense>}
        {page === 'homework' && !guestMode && <Suspense fallback={<div className="content" role="status">Loading homework…</div>}>
          <HomeworkPage account={account || { name: 'Administrator', role: 'admin' }} />
        </Suspense>}
        {page === 'question-bank' && (subject.id === 'science2'
          ? <Suspense fallback={<div className="content" role="status">Loading questions…</div>}>
              <Science2QuestionBankPage chapter={chapter} language={lessonLanguage} setLanguage={setLanguage} />
            </Suspense>
          : subjectHasContent
            ? <QuestionBankPage chapter={chapter} openChapter={openChapter} language={lessonLanguage} />
            : localQuestionBankCatalog.some(material => material.subjectIds.includes(subject.id))
              ? <SubjectQuestionBankPage subject={subject} />
              : <SubjectComingSoon subject={subject} navigate={navigate} />)}
        {page === 'revision' && (subjectHasContent ? <RevisionPage chapters={chapters} openChapter={openChapter} language={lessonLanguage} setLanguage={setLanguage} /> : <SubjectComingSoon subject={subject} navigate={navigate} />)}
        {page === 'account' && !guestMode && <AccountPage
          account={account}
          adminSession={adminSession}
          setAccount={updateAccount}
          setAdminSession={setAdminSession}
          navigate={navigate}
          progress={progress}
          quizHistory={quizHistory}
          progressSharing={progressSharing}
          progressSharingStatus={progressSharingStatus}
          progressSyncStatus={progressSyncStatus}
          onProgressSharingChange={enabled => {
            setProgressSharing(enabled)
            setProgressSharingAccountId(enabled ? account?.id || '' : '')
            setProgressSyncStatus('')
          }}
        />}
        {page === 'reset-password' && <PasswordSetupPage navigate={navigate} />}
        {CONTENT_SECTION_IDS.has(page === 'chapter' ? 'library' : page) && (
          <CourseContentPanel
            key={`${page === 'chapter' ? 'library' : page}-${subjectId}`}
            currentSection={page === 'chapter' ? 'library' : page}
            currentSubject={subjectId}
            account={guestMode ? null : account}
            adminSession={guestMode ? false : adminSession}
            guestMode={guestMode}
          />
        )}
        {page === 'admin' && <AdminPage onAdminSessionChange={setAdminSession} adminSession={adminSession} account={account} setAccount={updateAccount} navigate={navigate} />}
        {page === 'admin-test' && (adminSession
          ? <AdminTestPage navigate={navigate} />
          : <AdminPage onAdminSessionChange={setAdminSession} adminSession={adminSession} account={account} setAccount={updateAccount} navigate={navigate} />)}
        </div>
      </main>
      <nav className="mobile-bottom-nav" aria-label="Primary navigation">
        <button className={page === 'home' ? 'active' : ''} onClick={() => navigate('home')}><Home size={18} /><span>Home</span></button>
        <button className={page === 'library' || page === 'subject' ? 'active' : ''} onClick={() => navigate('library')}><BookOpen size={18} /><span>Courses</span></button>
        <button onClick={continueLearning}><Play size={18} /><span>Continue</span></button>
        <button className={page === 'dashboard' ? 'active' : ''} onClick={() => openSection('dashboard')}><LayoutDashboard size={18} /><span>Progress</span></button>
      </nav>
    </div>
  )
}

function HomePage({
  completed,
  progress,
  navigate,
  subjects,
  openSubject,
  openChapter,
  continueLearning,
  resumeChapter,
  resumeLocation,
  recentChapters,
  allChapters,
  guestMode,
}) {
  const recent = recentChapters
    .map(item => ({
      ...item,
      chapter: allChapters.find(chapter => chapter.id === item.chapterId),
      subject: subjects.find(subject => subject.id === item.subjectId),
    }))
    .filter(item => item.chapter && item.subject)
  const resumePage = resumeChapter?.pages?.[resumeLocation?.pageIndex]

  return (
    <div className="content">
      <section className="hero">
        <div>
          <span className="eyebrow"><Sparkles size={14} /> YOUR LEARNING COMPANION</span>
          <h1>Learn every subject.<br /><em>Understand the world.</em></h1>
          <p>Choose a subject, explore its chapters, and learn with focused practice and interactive lessons.</p>
          <div className="hero-actions">
            <button className="primary" onClick={resumeChapter ? continueLearning : () => navigate('library')}>
              <Play size={15} fill="currentColor" /> {resumeChapter ? 'Continue learning' : 'Explore subjects'}
            </button>
            <button className="secondary" onClick={() => navigate('library')}>Browse all courses</button>
          </div>
        </div>
        <div className="hero-visual" aria-hidden="true">
          <div className="orbit orbit-one"><span /></div>
          <div className="orbit orbit-two"><span /></div>
          <div className="atom-core"><Atom size={64} /></div>
          <div className="floating-card card-a"><FlaskConical size={18} /><span><small>Experiments</small><b>Explore safely</b></span></div>
          <div className="floating-card card-b"><Trophy size={18} /><span><small>Progress</small><b>{completed}/10 chapters</b></span></div>
        </div>
      </section>

      {guestMode && <p className="guest-home-notice" role="status">You’re browsing as a guest. Sign in to save chapter progress.</p>}

      {resumeChapter && <section className="resume-panel">
        <div>
          <span className="eyebrow">PICK UP WHERE YOU LEFT OFF</span>
          <h2>{resumeChapter.title}</h2>
          <p>{subjects.find(item => item.id === resumeLocation.subjectId)?.name}
            {resumePage ? ` · Book page ${resumePage.bookPage}` : ''}
          </p>
        </div>
        <button className="primary" onClick={continueLearning}><Play size={15} fill="currentColor" /> Continue</button>
      </section>}

      {recent.length > 0 && <section className="recent-section">
        <div className="section-head">
          <div><span className="eyebrow">YOUR ACTIVITY</span><h2>Recently opened</h2></div>
        </div>
        <div className="recent-chapter-grid">
          {recent.map(({ chapter, subject: recentSubject }) => <button
            className="recent-chapter-card"
            key={chapter.id}
            onClick={() => openChapter(chapter.id)}
          >
            <span>{recentSubject.name} · CHAPTER {String(chapter.number).padStart(2, '0')}</span>
            <strong>{chapter.title}</strong>
            <small>Open chapter <ChevronRight size={14} /></small>
          </button>)}
        </div>
      </section>}

      <section className="section-head">
        <div><span className="eyebrow">COURSE CONTENT</span><h2>Explore subjects</h2></div>
        <button className="text-button" onClick={() => navigate('library')}>View all subjects <ChevronRight size={16} /></button>
      </section>
      <p className="subject-intro">Select a subject to explore its learning materials. English resources, Science 1, Science 2, and Mathematics 1 Chapter 1 are available.</p>
      <div className="subject-grid">
        {subjects.map((item, index) => {
          const subjectChapters = chaptersForSubject(item.id)
          const courseProgress = subjectChapters.length
            ? { completed: subjectChapters.filter(chapter => progress[chapter.id]).length, total: subjectChapters.length }
            : null
          return <SubjectCard key={item.id} subject={item} index={index} openSubject={openSubject} courseProgress={courseProgress} />
        })}
      </div>
    </div>
  )
}

function ChapterCard({ chapter, index, openChapter, language = 'English' }) {
  const icons = [Atom, LayoutDashboard, FlaskConical, ZapIcon, ThermometerIcon, SunIcon]
  const Icon = icons[index] || BookOpen
  return (
    <button className="chapter-card" onClick={() => openChapter(chapter.id)} style={{ '--accent': chapter.accent }}>
      <span className="chapter-icon"><Icon size={22} /></span>
      <span className="chapter-number">{language === 'Hindi' ? 'अध्याय' : 'CHAPTER'} {String(chapter.number).padStart(2, '0')}</span>
      <strong>{localized(language, chapter.title, chapter.titleHindi)}</strong>
      <small>{chapter.pages.length} {chapter.localLesson ? 'lessons' : language === 'Hindi' ? 'पाठ्यपुस्तक पृष्ठ' : 'source pages'}</small>
      <span className="card-arrow"><ChevronRight size={17} /></span>
    </button>
  )
}

function SubjectCard({ subject, index, openSubject, courseProgress }) {
  const ready = !!subject.available ||
    localQuestionBankCatalog.some(material => material.subjectIds.includes(subject.id))
  return (
    <button className={`subject-card ${ready ? 'ready' : ''}`} onClick={() => openSubject(subject.id)}>
      <span className="subject-card-icon"><BookOpen size={20} /></span>
      <span className="subject-card-number">SUBJECT {String(index + 1).padStart(2, '0')}</span>
      <strong>{subject.name}</strong>
      <small>{subject.description}</small>
      {courseProgress && <span className="subject-progress">
        <span>{courseProgress.completed}/{courseProgress.total} chapters · {Math.round(courseProgress.completed / courseProgress.total * 100)}%</span>
        <span className="track"><span style={{ width: `${courseProgress.completed / courseProgress.total * 100}%` }} /></span>
      </span>}
      <span className={`subject-status ${ready ? 'available' : ''}`}>{ready ? 'CONTENT AVAILABLE' : 'COMING SOON'}</span>
    </button>
  )
}

function ZapIcon(props) { return <Sparkles {...props} /> }
function ThermometerIcon(props) { return <Atom {...props} /> }
function SunIcon(props) { return <Sun {...props} /> }

function LibraryPage({ subjects, search, setSearch, openSubject }) {
  const query = search.trim().toLowerCase()
  const searchIndex = useMemo(() => new Map(subjects.map(subject => [
    subject.id,
    [
      subject.name,
      subject.description,
      ...chaptersForSubject(subject.id).map(chapter =>
        `${chapter.title} ${chapter.titleHindi || ''} ${chapter.subtitle} ${chapter.subtitleHindi || ''} ${chapter.objectives.join(' ')} ${chapter.objectivesHindi?.join(' ') || ''} ${chapter.topics?.map(topic => `${topic.title} ${topic.titleHindi} ${topic.explanation} ${topic.explanationHindi}`).join(' ') || ''}`
      ),
    ].join(' ').toLowerCase(),
  ])), [subjects])
  const filteredSubjects = subjects.filter(subject =>
    !query || searchIndex.get(subject.id)?.includes(query)
  )
  return (
    <div className="content">
      <PageHeading eyebrow="COURSE CONTENT" title="Explore subjects" text="Choose a subject to browse its chapters and learning materials." />
      <div className="library-tools">
        <div className="inline-search"><Search size={18} /><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search subjects and chapters..." /></div>
        <span>{filteredSubjects.length} of {subjects.length} subjects</span>
      </div>
      <div className="subject-grid">
        {filteredSubjects.map((subject, index) => <SubjectCard key={subject.id} subject={subject} index={subjects.indexOf(subject)} openSubject={openSubject} />)}
        {filteredSubjects.length === 0 && <p className="subject-intro">No subjects match that search.</p>}
      </div>
    </div>
  )
}

function FormulaLibraryPage({ subjects, guestMode }) {
  const [selectedSubjectId, setSelectedSubjectId] = useState('science1')
  const [selectedChapterId, setSelectedChapterId] = useState('gravitation')
  const [formulaData, setFormulaData] = useState(null)
  const [formulaLoadError, setFormulaLoadError] = useState('')
  const selectedSubject = subjects.find(item => item.id === selectedSubjectId)
  const chapters = guestMode ? guestChaptersForSubject(selectedSubjectId) : chaptersForSubject(selectedSubjectId)
  const selectedChapter = chapters.find(chapter => chapter.id === selectedChapterId)
  const formulas = formulaData?.formulaLibrary[selectedSubjectId]?.[selectedChapterId] ||
    formulaData?.math1FormulaLibrary[selectedChapterId] ||
    []
  const categories = [...new Set(formulas.map(formula => formula.category))]

  useEffect(() => {
    let active = true
    Promise.all([import('./formulas.json'), import('./math1Formulas.json')])
      .then(([formulaLibrary, math1FormulaLibrary]) => {
        if (active) setFormulaData({
          formulaLibrary: formulaLibrary.default,
          math1FormulaLibrary: math1FormulaLibrary.default,
        })
      })
      .catch(error => {
        console.error('Science X formula library could not load', error)
        if (active) setFormulaLoadError('The formula library could not be loaded. Reload the page to try again.')
      })
    return () => { active = false }
  }, [])

  function selectSubject(id) {
    setSelectedSubjectId(id)
    setSelectedChapterId(chaptersForSubject(id)[0]?.id || '')
  }

  return <div className="content formula-library-page">
    <PageHeading eyebrow="QUICK REFERENCE" title="Formula library" text="Browse formulas by subject and chapter." />
    <div className="panel formula-controls">
      <label>Subject
        <select value={selectedSubjectId} onChange={event => selectSubject(event.target.value)}>
          {subjects.map(subject => <option key={subject.id} value={subject.id}>{subject.name}</option>)}
        </select>
      </label>
      <label>Chapter
        <select value={selectedChapterId} disabled={!chapters.length} onChange={event => setSelectedChapterId(event.target.value)}>
          {chapters.length
            ? chapters.map(chapter => <option key={chapter.id} value={chapter.id}>Chapter {chapter.number}: {chapter.title}</option>)
            : <option value="">Select a subject with chapters</option>}
        </select>
      </label>
    </div>
    {!formulaData && !formulaLoadError && <p role="status">Loading formulas…</p>}
    {formulaLoadError && <p role="alert">{formulaLoadError}</p>}
    {!chapters.length
      ? <div className="panel formula-empty"><Calculator size={22} /><h2>{selectedSubject?.name} formulas are coming soon</h2><p>Science 1 Chapters 1–4 and Mathematics 1 Chapter 1 are available now.</p></div>
      : selectedChapter && formulas.length
        ? <>
          <div className="formula-library-heading"><h2>{selectedSubject.name} · Chapter {selectedChapter.number}: {selectedChapter.title}</h2><span>{formulas.length} formulas and relationships</span></div>
          {categories.map(category => <section className="formula-category-section" key={category}>
            <h3>{category}</h3>
            <div className="formula-grid">
              {formulas.filter(formula => formula.category === category).map(formula => <article className="panel formula-card" key={formula.title}>
                <h4>{formula.title}</h4>
                <code className="formula-expression">{formula.equation}</code>
                <p>{formula.description}</p>
                <small>{formula.symbols}</small>
              </article>)}
            </div>
          </section>)}
        </>
        : <div className="panel formula-empty"><Calculator size={22} /><h2>No quick-reference formulas for this chapter yet</h2><p>Science 1 Chapters 1–4 and Mathematics 1 Chapter 1 are available now.</p></div>}
  </div>
}

function SubjectPage({ subject, navigate, openChapter, guestMode, language = 'English' }) {
  const chapters = guestMode ? guestChaptersForSubject(subject.id) : chaptersForSubject(subject.id)
  const hasContent = chapters.length > 0
  const questionCount = localQuestionBankCatalog
    .filter(material => material.subjectIds.includes(subject.id))
    .reduce((count, material) => count + material.questionCount, 0)
  return (
    <div className="content">
      <button className="back-library" onClick={() => navigate('library')}>← All subjects</button>
      <PageHeading
        eyebrow="COURSE CONTENT"
        title={hasContent
          ? (language === 'Hindi' ? 'अध्याय देखें' : 'Explore chapters')
          : `${subject.name} chapters`}
        text={hasContent
          ? `${subject.name} · ${subject.description}${guestMode ? (language === 'Hindi' ? ' · अतिथि पूर्वावलोकन: केवल अध्याय 1' : ' · Guest preview: Chapter 1 only') : ''}`
          : `${subject.description} · Subject content will be added later.`}
      />
      <button className="secondary english-subject-resources" onClick={() => navigate('resources')}>
        <BookOpen size={16} /> Browse {subject.name} resources
      </button>
      {hasContent
        ? <div className="chapter-grid">{chapters.map((chapter, index) => <ChapterCard key={chapter.id} chapter={chapter} index={index} openChapter={openChapter} language={language} />)}</div>
        : <section className="subject-placeholder">
          <span>CONTENT COMING SOON</span>
          <h2>{subject.name} chapters will be added later.</h2>
          <p>{questionCount
            ? `${questionCount} locally available multiple-choice practice questions are ready now.`
            : 'This subject is ready for teacher-published resources while its chapter lessons are prepared.'}</p>
          {questionCount > 0 && <button className="primary" onClick={() => navigate('question-bank')}>Practice the question bank <ChevronRight size={16} /></button>}
          <button className="secondary" onClick={() => navigate('library')}>Explore all subjects <ChevronRight size={16} /></button>
        </section>}
    </div>
  )
}

function SubjectPicker({ subjects, sectionTitle, openSubject, destination, guestMode }) {
  return (
    <div className="content">
      <PageHeading eyebrow="COURSE CONTENT" title="Explore subjects" text={`Choose a subject to open ${sectionTitle}.`} />
      <p className="subject-intro">English resources, Science 1, and Science 2 are ready. Other subjects will open when their learning content is added.</p>
      <div className="subject-grid">
        {subjects.map((subject, index) => (
          <SubjectCard
            key={subject.id}
            subject={subject}
            index={index}
            openSubject={id => openSubject(id, destination)}
          />
        ))}
      </div>
    </div>
  )
}

function CourseContext({ subject, navigate }) {
  return (
    <div className="course-context">
      <span>COURSE CONTENT</span>
      <button onClick={() => navigate('library')}>Explore subjects</button>
      <ChevronRight size={14} />
      <strong>{subject.name}</strong>
      <button onClick={() => navigate('subject')}>Explore chapters</button>
    </div>
  )
}

function SubjectComingSoon({ subject, navigate }) {
  return (
    <div className="content">
      <PageHeading eyebrow="COURSE CONTENT" title={`${subject.name} content coming soon`} text="This subject has been added to the course structure. Its chapters and lessons can be added when the content is ready." />
      <button className="secondary" onClick={() => navigate('subject')}>Explore chapters <ChevronRight size={16} /></button>
      <button className="secondary" onClick={() => navigate('resources')}>Browse {subject.name} resources <BookOpen size={16} /></button>
      <button className="text-button subject-back-button" onClick={() => navigate('library')}>Explore all subjects</button>
    </div>
  )
}

function PageHeading({ eyebrow, title, text }) {
  return <div className="page-heading"><span className="eyebrow">{eyebrow}</span><h1>{title}</h1>{text && <p>{text}</p>}</div>
}

function AppPreferences({ className = '', language, subjectId = 'science1', setLanguage, textSize, changeTextSize }) {
  const sizes = ['normal', 'large', 'largest']
  const sizeIndex = sizes.indexOf(textSize)
  const options = subjectId === 'marathi'
    ? [{ value: 'Marathi', label: 'Marathi' }, { value: 'Hindi', label: 'Hindi' }]
    : [{ value: 'English', label: 'English' }, { value: 'Hindi', label: 'Hindi' }]
  return <div className={`app-preferences ${className}`}>
    <label className="preference-language">
      <Languages size={16} aria-hidden="true" />
      <span className="sr-only">Lesson language, where translations are available</span>
      <select
        value={language}
        onChange={event => setLanguage(event.target.value)}
        aria-label="Lesson language, where translations are available"
        title="Choose the language for translated lessons"
      >
        {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </label>
    <div className="text-size-control" role="group" aria-label="Text size">
      <button type="button" aria-label="Decrease text size" disabled={sizeIndex === 0} onClick={() => changeTextSize(-1)}>A−</button>
      <span aria-hidden="true">Text</span>
      <button type="button" aria-label="Increase text size" disabled={sizeIndex === sizes.length - 1} onClick={() => changeTextSize(1)}>A+</button>
    </div>
  </div>
}

async function openCashfreeCheckout(paymentSessionId, mode) {
  if (!window.Cashfree) {
    await new Promise((resolve, reject) => {
      const script = document.createElement('script')
      script.src = 'https://sdk.cashfree.com/js/v3/cashfree.js'
      script.async = true
      script.onload = resolve
      script.onerror = () => reject(new Error('Cashfree checkout could not be loaded. Check your connection and try again.'))
      document.head.appendChild(script)
    })
  }
  if (!window.Cashfree) throw new Error('Cashfree checkout is unavailable.')
  const cashfree = window.Cashfree({ mode })
  await cashfree.checkout({ paymentSessionId, redirectTarget: '_self' })
}

function AccountPage({
  account,
  adminSession,
  setAccount,
  setAdminSession,
  navigate,
  progress,
  quizHistory,
  progressSharing = false,
  progressSharingStatus = 'ready',
  progressSyncStatus = '',
  onProgressSharingChange = () => {},
}) {
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [registrationName, setRegistrationName] = useState('')
  const [registrationEmail, setRegistrationEmail] = useState('')
  const [registrationPhone, setRegistrationPhone] = useState('')
  const [registrationPassword, setRegistrationPassword] = useState('')
  const [confirmRegistrationPassword, setConfirmRegistrationPassword] = useState('')
  const [registering, setRegistering] = useState(window.location.pathname === '/register')
  const [registrationFee, setRegistrationFee] = useState('')
  const [registrationOrderId, setRegistrationOrderId] = useState('')
  const [registrationPaymentSessionId, setRegistrationPaymentSessionId] = useState('')
  const [checkoutMode, setCheckoutMode] = useState('sandbox')
  const [registrationStatus, setRegistrationStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!registering) return
    let active = true
    fetch('/api/auth/registration-fee', { credentials: 'same-origin' })
      .then(async response => {
        const result = await readApiJson(response)
        if (!response.ok) throw new Error(result.error || 'Registration is unavailable.')
        if (active) setRegistrationFee(`${result.amount} ${result.currency}`)
      })
      .catch(err => {
        if (active) setError(err.message)
      })
    return () => { active = false }
  }, [registering])

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const orderId = params.get('payment_order_id')
    const registrationToken = sessionStorage.getItem('scienceXRegistrationToken')
    if (!orderId || !registrationToken) return

    let active = true
    let timeout
    const deadline = Date.now() + 5 * 60 * 1000
    setRegistering(true)
    setRegistrationOrderId(orderId)
    setRegistrationStatus('Checking payment status with Cashfree…')

    async function checkStatus() {
      if (!active) return
      try {
        const response = await fetch('/api/auth/registration-status', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ orderId, registrationToken }),
        })
        const result = await readApiJson(response)
        if (!response.ok) throw new Error(result.error || 'Payment status could not be checked.')
        if (!active) return
        setRegistrationFee(`${result.amount} ${result.currency}`)
        setRegistrationPaymentSessionId(result.paymentSessionId || '')
        setCheckoutMode(result.checkoutMode)
        if (result.status === 'SUCCESS' && result.account) {
          sessionStorage.removeItem('scienceXRegistrationToken')
          setAccount(result.account)
          setAdminSession(false)
          navigate('home')
          return
        }
        if (result.status === 'FAILED') {
          setRegistrationStatus('This payment did not complete. You can try checkout again.')
          return
        }
        if (Date.now() >= deadline) {
          setRegistrationStatus('Payment verification is taking longer than expected. Check again in a moment.')
          return
        }
        setRegistrationStatus('Payment is being verified. This page will update automatically.')
        timeout = window.setTimeout(checkStatus, 3000)
      } catch (err) {
        if (active) setRegistrationStatus(err.message)
      }
    }

    void checkStatus()
    return () => {
      active = false
      window.clearTimeout(timeout)
    }
  }, [])

  async function signIn(event) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier, password }),
      })
      const result = await readApiJson(response)
      if (!response.ok) throw new Error(result.error || 'Sign-in failed.')
      setAccount(result.account)
      setAdminSession(result.account.role === 'admin')
      setPassword('')
      navigate(result.account.role === 'admin' ? 'admin' : 'home')
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function register(event) {
    event.preventDefault()
    setError('')
    setRegistrationStatus('')
    if (registrationPassword !== confirmRegistrationPassword) {
      setError('The passwords do not match.')
      return
    }
    setBusy(true)
    try {
      const registrationToken = sessionStorage.getItem('scienceXRegistrationToken') || window.crypto.randomUUID().replace(/-/g, '')
      sessionStorage.setItem('scienceXRegistrationToken', registrationToken)
      const response = await fetch('/api/auth/register', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: registrationName,
          email: registrationEmail,
          phone: registrationPhone,
          password: registrationPassword,
          registrationToken,
        }),
      })
      const result = await readApiJson(response)
      if (!response.ok) throw new Error(result.error || 'Registration could not be started.')
      setRegistrationOrderId(result.orderId)
      setRegistrationPaymentSessionId(result.paymentSessionId)
      setCheckoutMode(result.checkoutMode)
      setRegistrationFee(`${result.amount} ${result.currency}`)
      setRegistrationStatus('Opening secure Cashfree checkout…')
      window.history.replaceState(null, '', `/register?payment_order_id=${encodeURIComponent(result.orderId)}`)
      await openCashfreeCheckout(result.paymentSessionId, result.checkoutMode)
    } catch (err) {
      setError(err.message)
      setRegistrationStatus('')
    } finally {
      setBusy(false)
    }
  }

  async function retryCheckout() {
    setBusy(true)
    setError('')
    try {
      await openCashfreeCheckout(registrationPaymentSessionId, checkoutMode)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  function showRegistration(enabled) {
    setRegistering(enabled)
    setError('')
    setRegistrationStatus('')
    window.history.replaceState(null, '', enabled ? '/register' : '/login')
  }

  async function signOut() {
    setBusy(true)
    setError('')
    try {
      await clearPrivateOfflineLessons()
      const response = await fetch(account?.role === 'admin' ? '/api/admin/logout' : '/api/auth/logout', {
        method: 'POST',
        credentials: 'same-origin',
      })
      const result = await readApiJson(response)
      if (!response.ok) throw new Error(result.error || 'Sign-out failed.')
      setAccount(null)
      if (account?.role === 'admin') setAdminSession(false)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return <div className="content account-page">
    <PageHeading eyebrow="ACCOUNT ACCESS" title="Your account" text="Sign in with your account email or administrator username." />
    {account
      ? <section className="panel account-card">
        <div><span className="eyebrow">SIGNED IN AS {account.role.toUpperCase()}</span><h2>{account.name}</h2><p>{account.email}</p></div>
        <div className="account-actions">
          {account.role === 'teacher' && <button className="primary" onClick={() => navigate('home')}>Open course tools</button>}
          {account.role === 'admin' && <button className="primary" onClick={() => navigate('admin')}>Open admin panel</button>}
          <button className="secondary" onClick={signOut} disabled={busy}>{busy ? 'Signing out…' : 'Sign out'}</button>
        </div>
      </section>
      : adminSession
        ? <section className="panel account-card">
          <div><span className="eyebrow">ADMINISTRATOR</span><h2>Admin session active</h2><p>Manage accounts and course content from the secure admin panel.</p></div>
          <button className="primary" onClick={() => navigate('admin')}>Open admin panel</button>
        </section>
        : registering
          ? <form className="admin-login account-login panel" onSubmit={register}>
            <label>Full name<input autoComplete="name" maxLength={100} value={registrationName} onChange={event => setRegistrationName(event.target.value)} required /></label>
            <label>Email<input type="email" autoComplete="email" maxLength={254} value={registrationEmail} onChange={event => setRegistrationEmail(event.target.value)} required /></label>
            <label>Indian mobile number<input type="tel" inputMode="numeric" autoComplete="tel-national" pattern="[6-9][0-9]{9}" maxLength={10} value={registrationPhone} onChange={event => setRegistrationPhone(event.target.value)} required /></label>
            <PasswordField label="Password (at least 12 characters)" autoComplete="new-password" minLength={12} maxLength={128} value={registrationPassword} onChange={event => setRegistrationPassword(event.target.value)} />
            <PasswordField label="Confirm password" autoComplete="new-password" minLength={12} maxLength={128} value={confirmRegistrationPassword} onChange={event => setConfirmRegistrationPassword(event.target.value)} />
            {registrationFee && <p className="registration-fee">One-time student registration fee: <strong>{registrationFee}</strong></p>}
            {error && <p className="admin-error" role="alert">{error}</p>}
            {registrationStatus && <p className="admin-help" role="status">{registrationStatus}</p>}
            {registrationOrderId && registrationPaymentSessionId && registrationStatus && <button className="secondary" type="button" onClick={retryCheckout} disabled={busy}>Retry secure checkout</button>}
            <button className="primary" type="submit" disabled={busy || !registrationFee}>{busy ? 'Please wait…' : 'Continue to payment'}</button>
            <p className="admin-help">Your student account is created only after the server verifies successful payment with Cashfree. Use at least 12 characters for your password.</p>
            <button className="text-button" type="button" onClick={() => showRegistration(false)}>Already have an account? Sign in</button>
          </form>
          : <form className="admin-login account-login panel" onSubmit={signIn}>
            <label>Email or admin username<input autoComplete="username" value={identifier} onChange={event => setIdentifier(event.target.value)} required /></label>
            <PasswordField label="Password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} />
            {error && <p className="admin-error" role="alert">{error}</p>}
            <button className="primary" type="submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
            <p className="admin-help">Students and teachers sign in with their account email. Administrators use their admin username. Ask an administrator for a setup link, or create a student account below.</p>
            <button className="text-button" type="button" onClick={() => showRegistration(true)}>Create a student account</button>
          </form>}
    {account?.role === 'student' && <ProgressSharingSettings
      progress={progress}
      quizHistory={quizHistory}
      sharing={progressSharing}
      loadStatus={progressSharingStatus}
      syncStatus={progressSyncStatus}
      onSharingChange={onProgressSharingChange}
    />}
    {error && account && <p className="admin-error" role="alert">{error}</p>}
  </div>
}

function ProgressSharingSettings({ progress, quizHistory, sharing, loadStatus, syncStatus, onSharingChange }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function updateSharing(event) {
    const enabled = event.target.checked
    setBusy(true)
    setError('')
    try {
      const response = await fetch('/api/course-content?action=progress', {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(enabled
          ? { sharing: true, progress, quizHistory }
          : { sharing: false }),
      })
      const result = await readApiJson(response)
      if (!response.ok) throw new Error(result.error || 'Could not update progress sharing.')
      onSharingChange(enabled)
    } catch (updateError) {
      setError(updateError.message)
    } finally {
      setBusy(false)
    }
  }

  return <section className="panel progress-sharing-settings">
    <span className="eyebrow">PRIVACY</span>
    <h2>Share learning progress</h2>
    <label>
      <input
        type="checkbox"
        checked={sharing}
        disabled={busy || loadStatus === 'loading' || Boolean(loadStatus && loadStatus !== 'ready')}
        onChange={updateSharing}
      />
      Let signed-in teachers and administrators view my progress
    </label>
    <p>When enabled, they can see your name, completed chapters, and quiz scores. Your progress stays private unless you turn this on. Turning it off deletes the shared copy.</p>
    {loadStatus === 'loading' && <small role="status">Loading sharing preference…</small>}
    {loadStatus && loadStatus !== 'loading' && loadStatus !== 'ready' && <p className="admin-error" role="alert">{loadStatus}</p>}
    {syncStatus === 'syncing' && <small role="status">Syncing progress…</small>}
    {syncStatus === 'synced' && <small role="status">Progress is up to date.</small>}
    {syncStatus && !['syncing', 'synced'].includes(syncStatus) && <p className="admin-error" role="alert">{syncStatus}</p>}
    {error && <p className="admin-error" role="alert">{error}</p>}
  </section>
}

function PasswordField({ label, autoComplete, minLength, maxLength, value, onChange }) {
  const [isVisible, setIsVisible] = useState(false)
  const [isHovered, setIsHovered] = useState(false)
  const visible = isVisible || isHovered

  return <label>{label}
    <span className="password-field">
      <input type={visible ? 'text' : 'password'} autoComplete={autoComplete} minLength={minLength} maxLength={maxLength} value={value} onChange={onChange} required />
      <button
        className="password-visibility-toggle"
        type="button"
        aria-label={visible ? 'Hide password' : 'Show password'}
        aria-pressed={visible}
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
        onClick={() => setIsVisible(current => !current)}
      >
        {visible ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
      </button>
    </span>
  </label>
}

function PasswordSetupPage({ navigate }) {
  const token = new URLSearchParams(window.location.search).get('token') || ''
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [complete, setComplete] = useState(false)

  async function submit(event) {
    event.preventDefault()
    setError('')
    if (password !== confirmPassword) {
      setError('The passwords do not match.')
      return
    }
    setBusy(true)
    try {
      const response = await fetch('/api/auth/reset', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, password }),
      })
      const result = await readApiJson(response)
      if (!response.ok) throw new Error(result.error || 'Password setup failed.')
      setComplete(true)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return <div className="content account-page">
    <PageHeading eyebrow="SECURE ACCOUNT SETUP" title={complete ? 'Password saved' : 'Choose a password'} text={complete ? 'Your account is ready. Sign in with your email and new password.' : 'Use a private password with at least 12 characters. This one-time link expires after 30 minutes.'} />
    {complete
      ? <button className="primary" onClick={() => navigate('account')}>Go to sign in</button>
      : !token
        ? <p className="admin-error">This link is missing its setup token. Ask your administrator for a new link.</p>
        : <form className="admin-login account-login panel" onSubmit={submit}>
          <label>New password<input type="password" autoComplete="new-password" minLength={12} maxLength={128} value={password} onChange={event => setPassword(event.target.value)} required /></label>
          <label>Confirm password<input type="password" autoComplete="new-password" minLength={12} maxLength={128} value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)} required /></label>
          {error && <p className="admin-error" role="alert">{error}</p>}
          <button className="primary" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Set password'}</button>
        </form>}
  </div>
}

function CourseContentPanel({ currentSection, currentSubject, account, adminSession, guestMode = false }) {
  const [section, setSection] = useState(currentSection)
  const [subjectId, setSubjectId] = useState(currentSubject)
  const [items, setItems] = useState([])
  const [loadStatus, setLoadStatus] = useState('loading')
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [mcqTitle, setMcqTitle] = useState('')
  const [pdfTitle, setPdfTitle] = useState('')
  const pdfInputRef = useRef(null)
  const [docxTitle, setDocxTitle] = useState('')
  const [docxFile, setDocxFile] = useState(null)
  const docxInputRef = useRef(null)
  const [docxResourceKey, setDocxResourceKey] = useState('')
  const [replacementFile, setReplacementFile] = useState(null)
  const replacementInputRef = useRef(null)
  const [mcqJson, setMcqJson] = useState('{\n  "questions": [\n    {\n      "question": "Write a question",\n      "options": ["Option A", "Option B", "Option C", "Option D"],\n      "correctIndex": 0,\n      "explanation": "Explain why this answer is correct."\n    }\n  ]\n}')
  const [pdfFile, setPdfFile] = useState(null)
  const [editingId, setEditingId] = useState('')
  const [editingTitle, setEditingTitle] = useState('')
  const [editingPayload, setEditingPayload] = useState('')
  const [editingSection, setEditingSection] = useState('')
  const [editingSubjectId, setEditingSubjectId] = useState('')
  const [editingResourceKey, setEditingResourceKey] = useState('')
  const canAuthor = account?.role === 'teacher' || account?.role === 'admin' || adminSession
  const canManage = adminSession || account?.role === 'admin'

  async function loadItems() {
    if (guestMode) {
      setItems([])
      setLoadStatus('ready')
      setError('')
      return
    }
    setLoadStatus('loading')
    setError('')
    setItems([])
    try {
      const params = new URLSearchParams({ section, subjectId })
      if (canManage) params.set('all', '1')
      const response = await fetch(`/api/content/items?${params}`, { credentials: 'same-origin' })
      const result = await readApiJson(response)
      if (!response.ok) throw new Error(result.error || 'Could not load course content.')
      setItems(result.items)
      setLoadStatus('ready')
    } catch (err) {
      setError(err.message)
      setLoadStatus('error')
    }
  }

  useEffect(() => {
    setSection(currentSection)
    setSubjectId(currentSubject)
  }, [currentSection, currentSubject])

  useEffect(() => {
    if (guestMode) {
      setItems([])
      setLoadStatus('ready')
      setError('')
      return
    }
    loadItems()
  }, [section, subjectId, canManage, guestMode])

  async function uploadMcq(event) {
    event.preventDefault()
    let payload
    try {
      payload = JSON.parse(mcqJson)
    } catch {
      setError('MCQ content must be valid JSON.')
      return
    }
    if (!window.confirm(`Publish "${mcqTitle}" now? Students will be notified.`)) return
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const response = await fetch('/api/content/items', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: mcqTitle, type: 'mcq', section, subjectId, payload }),
      })
      const result = await readApiJson(response)
      if (!response.ok) throw new Error(result.error || 'Could not publish MCQ content.')
      setItems(current => [result.item, ...current])
      setMcqTitle('')
      setMessage('MCQ content published.')
      window.alert(`MCQ content published.\n\n${getNotificationDeliveryMessage(result.notificationDelivery)}`)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function uploadCourseFile({ title, file, resourceKey = '', replaceItemId, targetSection = section, targetSubjectId = subjectId, confirm = true }) {
    if (!file) {
      setError('Choose a file first.')
      return false
    }
    if (file.size > 25 * 1024 * 1024) {
      setError('PDF and DOCX files must be 25 MB or smaller.')
      return false
    }
    const fileType = /\.docx$/i.test(file.name) ? 'DOCX' : 'PDF'
    if (confirm && !window.confirm(`${replaceItemId ? 'Replace' : 'Publish'} "${title}" now? Students will be notified.`)) return false
    setBusy(true)
    setError('')
    setMessage(`Preparing ${fileType} upload…`)
    try {
      const startResponse = await fetch('/api/content/upload?action=start', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title,
          section: targetSection,
          subjectId: targetSubjectId,
          resourceKey,
          fileName: file.name,
          fileSize: file.size,
          ...(replaceItemId ? { replaceItemId } : {}),
        }),
      })
      const upload = await readApiJson(startResponse)
      if (!startResponse.ok) throw new Error(upload.error || `Could not start ${fileType} upload.`)
      const chunkCount = Math.ceil(file.size / upload.chunkSize)
      for (let index = 0; index < chunkCount; index += 1) {
        setMessage(`Uploading ${fileType} · part ${index + 1} of ${chunkCount}`)
        const chunk = await file.slice(index * upload.chunkSize, (index + 1) * upload.chunkSize).arrayBuffer()
        const response = await fetch(`/api/content/upload?action=chunk&uploadId=${encodeURIComponent(upload.uploadId)}&index=${index}`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: chunk,
        })
        const result = await readApiJson(response)
        if (!response.ok) throw new Error(result.error || `Could not upload ${fileType} part ${index + 1}.`)
      }
      setMessage(`Validating and ${replaceItemId ? 'updating' : 'publishing'} ${fileType}…`)
      const completeResponse = await fetch('/api/content/upload?action=complete', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uploadId: upload.uploadId }),
      })
      const result = await readApiJson(completeResponse)
      if (!completeResponse.ok) throw new Error(result.error || `Could not ${replaceItemId ? 'update' : 'publish'} ${fileType}.`)
      setItems(current => [
        ...(result.item.section === section && result.item.subjectId === subjectId ? [result.item] : []),
        ...current.filter(item => item.id !== result.item.id),
      ])
      if (fileType === 'PDF') {
        setPdfFile(null)
        setPdfTitle('')
        if (pdfInputRef.current) pdfInputRef.current.value = ''
      } else if (!replaceItemId) {
        setDocxFile(null)
        setDocxTitle('')
        setDocxResourceKey('')
        if (docxInputRef.current) docxInputRef.current.value = ''
      }
      setReplacementFile(null)
      if (replacementInputRef.current) replacementInputRef.current.value = ''
      setMessage(result.warning || `${fileType} ${replaceItemId ? 'updated' : 'published'}.`)
      window.alert(`${fileType} ${replaceItemId ? 'updated' : 'published'}.\n\n${getNotificationDeliveryMessage(result.notificationDelivery)}`)
      return true
    } catch (err) {
      setMessage('')
      setError(err.message)
      return false
    } finally {
      setBusy(false)
    }
  }

  async function uploadPdf(event) {
    event.preventDefault()
    await uploadCourseFile({ title: pdfTitle, file: pdfFile })
  }

  async function uploadDocx(event) {
    event.preventDefault()
    await uploadCourseFile({ title: docxTitle, file: docxFile, resourceKey: docxResourceKey })
  }

  async function importBundledFasterDocx() {
    setError('')
    try {
      const response = await fetch('/resource/other/faster.docx')
      if (!response.ok) throw new Error(`Could not load the bundled Faster.docx (${response.status}).`)
      const file = new File([await response.blob()], 'faster.docx', {
        type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      })
      const existing = items.find(item => item.resourceKey === 'faster-english' && item.type === 'docx')
      await uploadCourseFile({
        title: 'Faster English',
        file,
        resourceKey: 'faster-english',
        replaceItemId: existing?.id,
      })
    } catch (err) {
      setError(err.message)
    }
  }

  function startEditing(item) {
    setEditingId(item.id)
    setEditingTitle(item.title)
    setEditingPayload(item.type === 'mcq' ? JSON.stringify(item.payload, null, 2) : '')
    setEditingSection(item.section)
    setEditingSubjectId(item.subjectId)
    setEditingResourceKey(item.resourceKey || '')
    setReplacementFile(null)
    setError('')
  }

  async function saveContent(item) {
    if (item.type === 'docx' && replacementFile) {
      const updated = await uploadCourseFile({
        title: editingTitle,
        file: replacementFile,
        resourceKey: editingResourceKey,
        replaceItemId: item.id,
        targetSection: editingSection,
        targetSubjectId: editingSubjectId,
        confirm: false,
      })
      if (updated) setEditingId('')
      return
    }
    setBusy(true)
    setError('')
    try {
      const body = {
        id: item.id,
        title: editingTitle,
        section: editingSection,
        subjectId: editingSubjectId,
      }
      if (item.type === 'docx') body.resourceKey = editingResourceKey
      if (item.type === 'mcq') {
        try {
          body.payload = JSON.parse(editingPayload)
        } catch {
          throw new Error('MCQ content must be valid JSON.')
        }
      }
      const response = await fetch('/api/content/items', {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const result = await readApiJson(response)
      if (!response.ok) throw new Error(result.error || 'Could not update content.')
      setItems(current => current.map(existing => existing.id === item.id ? result.item : existing)
        .filter(existing => existing.section === section && existing.subjectId === subjectId))
      setEditingId('')
      setMessage(result.warning || 'Content updated.')
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function deleteContent(item) {
    if (!window.confirm(`Delete “${item.title}”? This cannot be undone.`)) return
    setBusy(true)
    setError('')
    try {
      const response = await fetch('/api/content/items', {
        method: 'DELETE',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: item.id }),
      })
      const result = await readApiJson(response)
      if (!response.ok) throw new Error(result.error || 'Could not delete content.')
      setItems(current => current.filter(existing => existing.id !== item.id))
      setMessage(result.warning || 'Content deleted.')
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return <section className="content-course-panel">
    <div className="section-head content-course-heading">
      <div><span className="eyebrow">COURSE CONTENT</span><h2>Learning materials</h2></div>
      <button className="secondary" onClick={loadItems} disabled={loadStatus === 'loading'}>Refresh</button>
    </div>
    {guestMode && <div className="panel guest-preview-limit" role="note">
      <strong>Guest preview: Chapter 1 only</strong>
      <p>Sign in to access later chapters and the full application.</p>
    </div>}
    <div className="panel content-filter-row">
      <label>Section<select value={section} onChange={event => {
        setSection(event.target.value)
        setDocxResourceKey('')
      }}>
        {contentSections.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
      <label>Subject<select value={subjectId} onChange={event => {
        setSubjectId(event.target.value)
        setDocxResourceKey('')
      }}>
        {subjects.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
    </div>
    {canAuthor && <div className="content-author-tools">
      <h3>Upload course content</h3>
      <p className="admin-help">{canManage ? 'As admin, you can publish, edit, and delete course materials.' : 'Teacher uploads are published immediately and are available in the selected section and subject.'}</p>
      <form className="panel content-upload-form" onSubmit={uploadMcq}>
        <label>MCQ title<input value={mcqTitle} onChange={event => setMcqTitle(event.target.value)} maxLength={160} required placeholder="e.g. Gravitation practice" /></label>
        <label>MCQ JSON<textarea value={mcqJson} onChange={event => setMcqJson(event.target.value)} required /></label>
        <button className="primary" type="submit" disabled={busy}>{busy ? 'Publishing…' : 'Publish MCQ JSON'}</button>
      </form>
      <form className="panel content-upload-form" onSubmit={uploadPdf}>
        <label>PDF title<input value={pdfTitle} onChange={event => setPdfTitle(event.target.value)} maxLength={160} required placeholder="e.g. Gravitation lesson notes" /></label>
        <label>PDF file<input ref={pdfInputRef} type="file" accept="application/pdf,.pdf" onChange={event => setPdfFile(event.target.files?.[0] || null)} required /></label>
        <p className="admin-help">PDFs upload in 1 MB parts. Maximum 25 MB and 100 pages. Scanned PDFs can be uploaded but are not OCR'd.</p>
        <button className="primary" type="submit" disabled={busy || !pdfFile}>{busy ? message || 'Uploading…' : 'Publish PDF'}</button>
      </form>
      <form className="panel content-upload-form" onSubmit={uploadDocx}>
        <label>DOCX title<input value={docxTitle} onChange={event => setDocxTitle(event.target.value)} maxLength={160} required placeholder="e.g. English grammar resource" /></label>
        <label>DOCX file<input ref={docxInputRef} type="file" accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" onChange={event => setDocxFile(event.target.files?.[0] || null)} required /></label>
        {section === 'resources' && subjectId === 'english' && <label>Resource placement
          <select value={docxResourceKey} onChange={event => setDocxResourceKey(event.target.value)}>
            <option value="">General English resource</option>
            <option value="faster-english">Faster English master document</option>
          </select>
        </label>}
        <p className="admin-help">DOCX files are checked before publishing, upload in 1 MB parts, and can be previewed by students. Maximum 25 MB.</p>
        <button className="primary" type="submit" disabled={busy || !docxFile}>{busy ? message || 'Uploading…' : 'Publish DOCX'}</button>
      </form>
      {section === 'resources' && subjectId === 'english' && <button className="secondary" type="button" onClick={importBundledFasterDocx} disabled={busy || loadStatus !== 'ready'}>
        Import bundled Faster.docx into managed resources
      </button>}
    </div>}
    {message && <p className="admin-message" role="status">{message}</p>}
    {error && <p className="admin-error" role="alert">{error}</p>}
    {loadStatus === 'loading' && <p className="admin-help">Loading course content…</p>}
    {loadStatus === 'error' && <p className="admin-error">Course content could not be loaded. Use Refresh to try again.</p>}
    {loadStatus === 'ready' && !items.length && <p className="admin-empty">No extra course materials have been published for this section and subject.</p>}
    {items.map(item => <article className="panel published-content-item" key={item.id}>
      {editingId === item.id
        ? <div className="content-edit-form">
          <label>Title<input value={editingTitle} onChange={event => setEditingTitle(event.target.value)} maxLength={160} /></label>
          <label>Section<select value={editingSection} onChange={event => setEditingSection(event.target.value)}>{contentSections.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}</select></label>
          <label>Subject<select value={editingSubjectId} onChange={event => setEditingSubjectId(event.target.value)}>{subjects.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}</select></label>
          {item.type === 'docx' && <>
            <label>Resource placement<select value={editingResourceKey} onChange={event => setEditingResourceKey(event.target.value)}>
              <option value="">General resource</option>
              <option value="faster-english">Faster English master document (English resources only)</option>
            </select></label>
            <label>Replace DOCX file<input ref={replacementInputRef} type="file" accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" onChange={event => setReplacementFile(event.target.files?.[0] || null)} /></label>
          </>}
          {item.type === 'mcq' && <label>MCQ JSON<textarea value={editingPayload} onChange={event => setEditingPayload(event.target.value)} /></label>}
          <div className="content-item-actions">
            <button className="secondary" onClick={() => setEditingId('')} disabled={busy}>Cancel</button>
            <button className="primary" onClick={() => saveContent(item)} disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</button>
          </div>
        </div>
        : <>
          <div className="content-item-heading"><div><span className="eyebrow">{item.type === 'pdf' ? 'PDF RESOURCE' : item.type === 'docx' ? 'WORD DOCUMENT' : 'MCQ PRACTICE'}</span><h3>{item.title}</h3><small>{item.authorName ? `Uploaded by ${item.authorName}` : ''}</small></div>
            {(canManage || item.canEdit) && <div className="content-item-actions"><button className="secondary" onClick={() => startEditing(item)} disabled={busy}>Edit</button><button className="admin-danger" onClick={() => deleteContent(item)} disabled={busy}>Delete</button></div>}
          </div>
          {item.type === 'pdf' && <iframe className="course-pdf-frame" src={item.fileUrl} title={item.title} />}
          {item.type === 'docx' && <div className="course-docx-preview">
            <Suspense fallback={<p className="admin-help" role="status">Loading DOCX preview…</p>}>
              <DocxPreview fileUrl={item.fileUrl} title={item.title} />
            </Suspense>
            <a className="secondary" href={item.fileUrl} download>Download original DOCX</a>
          </div>}
          {item.type === 'mcq' && <PublishedMcq item={item} />}
        </>}
    </article>)}
  </section>
}

function PublishedMcq({ item }) {
  const [answers, setAnswers] = useState({})
  return <div className="published-mcq-list">
    {item.payload.questions.map((question, index) => {
      const selected = answers[index]
      return <section className="published-mcq-question" key={`${index}-${question.question}`}>
        <h4>{index + 1}. {question.question}</h4>
        <div className="published-mcq-options">
          {question.options.map((option, optionIndex) => (
            <button
              key={`${optionIndex}-${option}`}
              disabled={selected !== undefined}
              className={selected === undefined ? '' : optionIndex === question.correctIndex ? 'correct' : selected === optionIndex ? 'incorrect' : ''}
              onClick={() => setAnswers(current => ({ ...current, [index]: optionIndex }))}
            >{option}</button>
          ))}
        </div>
        {selected !== undefined && <p className={selected === question.correctIndex ? 'mcq-correct-answer' : 'mcq-incorrect-answer'}>
          {selected === question.correctIndex ? 'Correct.' : `Answer: ${question.options[question.correctIndex]}.`}
          {question.explanation ? ` ${question.explanation}` : ''}
        </p>}
      </section>
    })}
  </div>
}

function formatAdminUserDate(value) {
  if (!value) return 'Never'
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return 'Unknown'
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date)
}

function AdminAccountsPanel() {
  const [users, setUsers] = useState([])
  const [status, setStatus] = useState('loading')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [role, setRole] = useState('student')
  const [searchQuery, setSearchQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [setupLink, setSetupLink] = useState('')
  const [message, setMessage] = useState('')
  const matchingUsers = users.filter(user => {
    const query = searchQuery.trim().toLowerCase()
    return !query || user.name.toLowerCase().includes(query) || user.email.toLowerCase().includes(query)
  })

  async function loadUsers(showLoading = true) {
    if (showLoading) setStatus('loading')
    setError('')
    try {
      const response = await fetch('/api/admin/users', { credentials: 'same-origin' })
      const result = await readApiJson(response)
      if (!response.ok) throw new Error(result.error || 'Could not load accounts.')
      setUsers(result.users)
      setStatus('ready')
    } catch (err) {
      setError(err.message)
      if (showLoading) setStatus('error')
    }
  }

  useEffect(() => {
    void loadUsers()
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void loadUsers(false)
    }, 60_000)
    return () => window.clearInterval(timer)
  }, [])

  async function createAccount(event) {
    event.preventDefault()
    setBusy(true)
    setError('')
    setMessage('')
    setSetupLink('')
    try {
      const response = await fetch('/api/admin/users', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, email, role }),
      })
      const result = await readApiJson(response)
      if (!response.ok) throw new Error(result.error || 'Could not create account.')
      setUsers(current => [result.user, ...current])
      setSetupLink(`${window.location.origin}${result.setupPath}`)
      setMessage('Account created. Copy and share the one-time setup link now.')
      setName('')
      setEmail('')
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function resetAccount(user) {
    setBusy(true)
    setError('')
    setMessage('')
    setSetupLink('')
    try {
      const response = await fetch('/api/admin/users/reset', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: user.id }),
      })
      const result = await readApiJson(response)
      if (!response.ok) throw new Error(result.error || 'Could not create a reset link.')
      setSetupLink(`${window.location.origin}${result.resetPath}`)
      setMessage(`One-time reset link created for ${user.name}. It expires in 30 minutes.`)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function changeAccountStatus(user, nextStatus) {
    if (nextStatus === 'suspended' &&
      !window.confirm(`Suspend ${user.name}'s account? They will be signed out and unable to sign in.`)) return

    setBusy(true)
    setError('')
    setMessage('')
    setSetupLink('')
    try {
      const response = await fetch('/api/admin/users', {
        method: 'PATCH',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: user.id, status: nextStatus }),
      })
      const result = await readApiJson(response)
      if (!response.ok) throw new Error(result.error || 'Could not update account status.')
      setUsers(current => current.map(item => item.id === user.id ? result.user : item))
      setMessage(`${user.name}'s account is ${nextStatus}.`)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function deleteAccount(user) {
    if (!window.confirm(`Permanently delete ${user.name} (${user.email})? This cannot be undone.`)) return

    setBusy(true)
    setError('')
    setMessage('')
    setSetupLink('')
    try {
      const response = await fetch('/api/admin/users', {
        method: 'DELETE',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: user.id }),
      })
      const result = await readApiJson(response)
      if (!response.ok) throw new Error(result.error || 'Could not delete account.')
      setUsers(current => current.filter(item => item.id !== user.id))
      setMessage(`${user.name}'s account was deleted.`)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(setupLink)
      setMessage('Setup link copied.')
    } catch {
      setError('Clipboard access failed. Select and copy the link manually.')
    }
  }

  return <section className="admin-users-panel">
    <div className="admin-review-head"><div><span className="eyebrow">ACCOUNT MANAGEMENT</span><h2>All user accounts</h2><p>Online means active within the last two minutes. Search, create, suspend, reactivate, or delete student and teacher accounts.</p></div>
      <button className="secondary" onClick={loadUsers} disabled={status === 'loading'}>Refresh accounts</button></div>
    {status === 'ready' && users.length > 0 && <label className="admin-user-search">Search by name or email<input type="search" value={searchQuery} onChange={event => setSearchQuery(event.target.value)} placeholder="Enter a name or email" /></label>}
    <form className="panel content-upload-form" onSubmit={createAccount}>
      <label>Full name<input value={name} onChange={event => setName(event.target.value)} required maxLength={100} /></label>
      <label>Email<input type="email" value={email} onChange={event => setEmail(event.target.value)} required maxLength={254} /></label>
      <label>Account role<select value={role} onChange={event => setRole(event.target.value)}><option value="student">Student</option><option value="teacher">Teacher</option></select></label>
      <button className="primary" type="submit" disabled={busy}>{busy ? 'Creating…' : 'Create account'}</button>
    </form>
    {message && <p className="admin-message" role="status">{message}</p>}
    {setupLink && <div className="panel reset-link-box"><label>One-time link<input readOnly value={setupLink} onFocus={event => event.target.select()} /></label><button className="secondary" onClick={copyLink}>Copy link</button></div>}
    {error && <p className="admin-error" role="alert">{error}</p>}
    {status === 'loading' && <p className="admin-help">Loading accounts…</p>}
    {status === 'error' && <p className="admin-error">Accounts could not be loaded. Use Refresh accounts to try again.</p>}
    {status === 'ready' && !users.length && <p className="admin-empty">No student or teacher accounts have been created.</p>}
    {status === 'ready' && users.length > 0 && !matchingUsers.length && <p className="admin-empty">No accounts match “{searchQuery}”.</p>}
    {matchingUsers.map(user => <article className="panel admin-user-row" key={user.id}>
      <div className="admin-user-details"><strong>{user.name}</strong><span>{user.email}</span><small>{user.role} · {user.status}</small>
        <small className={`admin-user-presence ${user.online ? 'online' : 'offline'}`}><span aria-hidden="true" />{user.online ? 'Online now' : 'Offline'}</small>
        <small>Last used: {formatAdminUserDate(user.lastUsedAt)}</small>
        <small>Last login: {formatAdminUserDate(user.lastLoginAt)}</small>
        <small>Account created: {formatAdminUserDate(user.createdAt)}</small>
      </div>
      {user.role !== 'admin' && <div className="admin-user-actions">
        <button className="secondary" onClick={() => resetAccount(user)} disabled={busy}>{user.status === 'pending' ? 'Create setup link' : 'Reset password'}</button>
        {user.status === 'active' && <button className="secondary" onClick={() => changeAccountStatus(user, 'suspended')} disabled={busy}>Suspend</button>}
        {user.status === 'suspended' && <button className="secondary" onClick={() => changeAccountStatus(user, 'active')} disabled={busy}>Reactivate</button>}
        <button className="secondary admin-delete-button" onClick={() => deleteAccount(user)} disabled={busy}>Delete</button>
      </div>}
    </article>)}
  </section>
}

const DEFAULT_ADMIN_TEST_QUESTION_TIME_SECONDS = 60
const MAX_ADMIN_TEST_QUESTION_TIME_SECONDS = 3600

function AdminTestPage({ navigate }) {
  const [tests, setTests] = useState([])
  const [answers, setAnswers] = useState({})
  const [submitted, setSubmitted] = useState(false)
  const [readyToStart, setReadyToStart] = useState(false)
  const [testStarted, setTestStarted] = useState(false)
  const [currentQuestionIndex, setCurrentQuestionIndex] = useState(0)
  const [questionTimeLimits, setQuestionTimeLimits] = useState({})
  const [timerMode, setTimerMode] = useState('per-question')
  const [totalTimeLimit, setTotalTimeLimit] = useState(60)
  const [remainingMs, setRemainingMs] = useState(null)
  const [answerNotice, setAnswerNotice] = useState('')
  const totalDeadlineRef = useRef(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [questionCountPerBank, setQuestionCountPerBank] = useState(15)

  const allQuestions = useMemo(() => tests.flatMap(test => test.questions.map((question, index) => ({
    test,
    question,
    index,
    answerKey: `${test.id}:${question.id}`,
  }))), [tests])

  const generateTests = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const response = await fetch('/api/admin/test', {
        credentials: 'same-origin',
        cache: 'no-store',
      })
      const result = await readApiJson(response)
      if (!response.ok) throw new Error(result.error || 'Could not generate the test.')
      if (!Array.isArray(result.tests)) throw new Error('The server returned an invalid test.')
      setTests(result.tests)
      setQuestionCountPerBank(result.questionCountPerBank || 15)
      setAnswers({})
      setSubmitted(false)
      setReadyToStart(false)
      setTestStarted(false)
      setCurrentQuestionIndex(0)
      setQuestionTimeLimits({})
      setRemainingMs(null)
      setAnswerNotice('')
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { generateTests() }, [generateTests])

  useEffect(() => {
    const activeQuestion = allQuestions[currentQuestionIndex]
    if (!testStarted || submitted || timerMode !== 'per-question' || !activeQuestion) return undefined

    const timeLimitSeconds = questionTimeLimits[activeQuestion.answerKey] ??
      DEFAULT_ADMIN_TEST_QUESTION_TIME_SECONDS
    const deadline = Date.now() + timeLimitSeconds * 1000
    setRemainingMs(timeLimitSeconds * 1000)

    const timer = window.setInterval(() => {
      const nextRemainingMs = Math.max(0, deadline - Date.now())
      setRemainingMs(nextRemainingMs)
      if (nextRemainingMs === 0) {
        window.clearInterval(timer)
        setAnswerNotice('')
        if (currentQuestionIndex + 1 < allQuestions.length) {
          setCurrentQuestionIndex(index => index + 1)
        } else {
          setSubmitted(true)
        }
      }
    }, 200)

    return () => window.clearInterval(timer)
  }, [allQuestions, currentQuestionIndex, questionTimeLimits, submitted, testStarted, timerMode])

  useEffect(() => {
    if (!testStarted || submitted || timerMode !== 'total-test') return undefined

    const deadline = totalDeadlineRef.current ?? Date.now() + totalTimeLimit * 1000
    totalDeadlineRef.current = deadline
    const timer = window.setInterval(() => {
      const nextRemainingMs = Math.max(0, deadline - Date.now())
      setRemainingMs(nextRemainingMs)
      if (nextRemainingMs === 0) {
        window.clearInterval(timer)
        setSubmitted(true)
      }
    }, 200)

    return () => window.clearInterval(timer)
  }, [submitted, testStarted, timerMode, totalTimeLimit])

  const subjectScores = useMemo(() => {
    const scores = new Map()
    tests.forEach(test => {
      const score = scores.get(test.subject) || { subject: test.subject, correct: 0, total: 0 }
      test.questions.forEach(question => {
        score.total += 1
        if (answers[`${test.id}:${question.id}`] === question.correctIndex) score.correct += 1
      })
      scores.set(test.subject, score)
    })
    return [...scores.values()]
  }, [answers, tests])
  const totalScore = subjectScores.reduce((total, score) => total + score.correct, 0)
  const totalQuestions = subjectScores.reduce((total, score) => total + score.total, 0)
  const printResults = () => window.print()
  const timeLimitsValid = timerMode === 'none' || (timerMode === 'total-test'
    ? Number.isInteger(totalTimeLimit) && totalTimeLimit >= 1 &&
      totalTimeLimit <= MAX_ADMIN_TEST_QUESTION_TIME_SECONDS
    : allQuestions.every(({ answerKey }) => {
      const timeLimit = questionTimeLimits[answerKey] ?? DEFAULT_ADMIN_TEST_QUESTION_TIME_SECONDS
      return Number.isInteger(timeLimit) &&
        timeLimit >= 1 &&
        timeLimit <= MAX_ADMIN_TEST_QUESTION_TIME_SECONDS
    }))
  const activeQuestion = allQuestions[currentQuestionIndex]
  const displayedRemainingSeconds = timerMode === 'total-test'
    ? Math.ceil((remainingMs ?? totalTimeLimit * 1000) / 1000)
    : activeQuestion
      ? Math.ceil((remainingMs ?? (questionTimeLimits[activeQuestion.answerKey] ??
        DEFAULT_ADMIN_TEST_QUESTION_TIME_SECONDS) * 1000) / 1000)
      : 0

  const updateQuestionTimeLimit = (answerKey, value) => {
    setQuestionTimeLimits(current => ({
      ...current,
      [answerKey]: value === '' ? '' : Number(value),
    }))
  }

  const prepareTest = () => {
    setCurrentQuestionIndex(0)
    setRemainingMs(null)
    setReadyToStart(true)
  }

  const startTest = () => {
    setRemainingMs(timerMode === 'total-test' ? totalTimeLimit * 1000 : null)
    totalDeadlineRef.current = timerMode === 'total-test'
      ? Date.now() + totalTimeLimit * 1000
      : null
    setTestStarted(true)
  }

  const advanceQuestion = () => {
    setAnswerNotice('')
    if (currentQuestionIndex + 1 < allQuestions.length) {
      setCurrentQuestionIndex(index => index + 1)
    } else {
      setSubmitted(true)
    }
  }

  const selectAnswer = (answerKey, optionIndex) => {
    setAnswers(current => ({ ...current, [answerKey]: optionIndex }))
    if (currentQuestionIndex + 1 < allQuestions.length) {
      setAnswerNotice(`Answer saved. Question ${currentQuestionIndex + 2} is next.`)
      setCurrentQuestionIndex(index => index + 1)
    } else {
      setSubmitted(true)
    }
  }

  const renderQuestion = (test, question, index) => {
    const answerKey = `${test.id}:${question.id}`
    const selectedAnswer = answers[answerKey]
    return <fieldset className="admin-test-question" key={question.id} disabled={submitted}>
      <legend><span>{index + 1}</span>{question.question}</legend>
      <div className="admin-test-options">
        {question.options.map((option, optionIndex) => {
          const isSelected = selectedAnswer === optionIndex
          const isCorrect = optionIndex === question.correctIndex
          const resultClass = submitted
            ? (isCorrect ? ' correct' : isSelected ? ' incorrect' : '')
            : ''
          return <label className={`admin-test-option${resultClass}`} key={`${question.id}-${optionIndex}`}>
            <input
              type="radio"
              name={answerKey}
              checked={isSelected}
              onChange={() => selectAnswer(answerKey, optionIndex)}
            />
            <span>{option}</span>
          </label>
        })}
      </div>
      {submitted && question.explanation && <p className="admin-test-explanation">{question.explanation}</p>}
    </fieldset>
  }

  return <div className="content admin-content admin-test-content">
    <div className="admin-heading">
      <PageHeading
        eyebrow="SECURE ADMINISTRATION"
        title="Random subject test"
        text={`A fresh set of up to ${questionCountPerBank} questions is selected from every question-bank file.`}
      />
      <div className="admin-page-actions">
        <button className="secondary" onClick={() => navigate('admin')}>Admin dashboard</button>
      </div>
    </div>
    <div className="panel admin-test-controls">
      <span>{!testStarted && !readyToStart
        ? 'Choose the timer settings, then review the exam instructions before starting.'
        : readyToStart && !testStarted
          ? 'Review the instructions. The timer will start only when you begin the exam.'
        : submitted
          ? 'The test is complete. Review answers and see marks by subject.'
          : `Question ${currentQuestionIndex + 1} of ${totalQuestions}.${timerMode === 'none'
            ? ''
            : ` Time remaining: ${displayedRemainingSeconds} seconds.`}`}</span>
      <div>
        <button className="secondary" onClick={generateTests} disabled={loading || (testStarted && !submitted)}>
          {loading ? 'Generating…' : 'Generate new test'}
        </button>
        {!testStarted && !readyToStart && <button className="primary" onClick={prepareTest}
          disabled={loading || totalQuestions === 0 || !timeLimitsValid}>
          Review exam instructions
        </button>}
        {testStarted && !submitted && <>
          <button className="secondary" onClick={advanceQuestion}>Skip question</button>
          <button className="primary" onClick={() => setSubmitted(true)}>Submit test</button>
        </>}
      </div>
    </div>
    {readyToStart && !testStarted && <section className="panel admin-test-ready" aria-labelledby="admin-test-ready-title">
      <span className="eyebrow">BEFORE YOU BEGIN</span>
      <h2 id="admin-test-ready-title">Exam instructions</h2>
      <p>This test has {totalQuestions} questions. Choosing an answer saves it and immediately opens the next question. Use <b>Skip question</b> if you want to leave one unanswered.</p>
      <p>{timerMode === 'none'
        ? 'There is no timer for this test.'
        : timerMode === 'total-test'
          ? `You have ${totalTimeLimit} seconds for the whole test. The test submits automatically when time runs out.`
          : 'Each question has its own timer. A question closes and the next one opens when its time runs out.'}</p>
      <div>
        <button className="secondary" onClick={() => setReadyToStart(false)}>Back to settings</button>
        <button className="primary" onClick={startTest} disabled={loading || !timeLimitsValid}>Begin exam</button>
      </div>
    </section>}
    {!testStarted && !readyToStart && <div className="panel admin-test-timing-setup">
      <label>
        Timer mode
        <select value={timerMode} onChange={event => setTimerMode(event.target.value)}>
          <option value="per-question">Time limit for each question</option>
          <option value="total-test">One total time limit for the test</option>
          <option value="none">No timer</option>
        </select>
      </label>
      {timerMode === 'total-test' && <label>
        Total test time (seconds)
        <input
          type="number"
          min="1"
          max={MAX_ADMIN_TEST_QUESTION_TIME_SECONDS}
          step="1"
          value={totalTimeLimit}
          onChange={event => setTotalTimeLimit(event.target.value === '' ? '' : Number(event.target.value))}
        />
      </label>}
      {timerMode === 'per-question' && <span>Default: 60 seconds per question. You can change each question below.</span>}
    </div>}
    {!testStarted && !loading && tests.length > 0 && !timeLimitsValid &&
      <p className="admin-error" role="alert">{timerMode === 'total-test'
        ? 'Enter a total test time from 1 to 3600 seconds.'
        : 'Enter a time from 1 to 3600 seconds for every question.'}</p>}
    {error && <p className="admin-error" role="alert">{error}</p>}
    {loading && tests.length === 0 && <p className="admin-help">Loading question banks…</p>}
    {!loading && !error && tests.length === 0 && (
      <p className="admin-empty">No question-bank JSON files were found in the befor10th folder.</p>
    )}
    {!testStarted && !readyToStart && timerMode === 'per-question' && tests.map(test => <section className="panel admin-test-bank" key={test.id}>
      <header>
        <div><span className="eyebrow">{test.subject}</span><h2>{test.title}</h2></div>
        <span className="admin-test-bank-count">{test.questions.length} questions</span>
      </header>
      <div className="admin-test-time-list">
        {test.questions.map((question, index) => {
          const answerKey = `${test.id}:${question.id}`
          return <div className="admin-test-time-item" key={question.id}>
            <span><b>Question {index + 1}:</b> {question.question}</span>
            <label>
              <span>Time limit (seconds)</span>
              <input
                type="number"
                min="1"
                max={MAX_ADMIN_TEST_QUESTION_TIME_SECONDS}
                step="1"
                value={questionTimeLimits[answerKey] ?? DEFAULT_ADMIN_TEST_QUESTION_TIME_SECONDS}
                onChange={event => updateQuestionTimeLimit(answerKey, event.target.value)}
                aria-label={`Time limit in seconds for ${test.subject}, question ${index + 1}`}
              />
            </label>
          </div>
        })}
      </div>
    </section>)}
    {testStarted && !submitted && activeQuestion && <section className="panel admin-test-bank">
      <header>
        <div><span className="eyebrow">{activeQuestion.test.subject}</span><h2>{activeQuestion.test.title}</h2></div>
        <span className="admin-test-bank-count" aria-live="polite">
          Question {currentQuestionIndex + 1} of {totalQuestions}
          {timerMode !== 'none' && ` · ${displayedRemainingSeconds}s`}
        </span>
      </header>
      {answerNotice && <p className="admin-test-answer-notice" role="status" aria-live="polite">{answerNotice}</p>}
      {renderQuestion(activeQuestion.test, activeQuestion.question, activeQuestion.index)}
    </section>}
    {submitted && <section className="panel admin-test-results" aria-live="polite">
      <div>
        <span className="eyebrow">TEST RESULTS</span>
        <h2>Total: {totalScore} / {totalQuestions} marks</h2>
      </div>
      <button className="secondary admin-test-print-button" onClick={printResults}>
        Print result / Save as PDF
      </button>
      <div className="admin-test-score-grid">
        {subjectScores.map(score => <article className="admin-test-score" key={score.subject}>
          <strong>{score.subject}</strong>
          <span>{score.correct} / {score.total} marks</span>
        </article>)}
      </div>
    </section>}
    {submitted && tests.map(test => <section className="panel admin-test-bank" key={test.id}>
      <header>
        <div><span className="eyebrow">{test.subject}</span><h2>{test.title}</h2></div>
        <span className="admin-test-bank-count">{test.questions.length} questions</span>
      </header>
      {test.questions.map((question, index) => renderQuestion(test, question, index))}
    </section>)}
    {submitted && createPortal(
      <article className="admin-test-print-report">
        <header className="admin-test-print-header">
          <h1>Test results and solutions</h1>
          <p>Total score: {totalScore} / {totalQuestions} marks</p>
        </header>
        <section className="admin-test-print-scores">
          <h2>Marks by subject</h2>
          {subjectScores.map(score => <p key={score.subject}>
            <strong>{score.subject}:</strong> {score.correct} / {score.total} marks
          </p>)}
        </section>
        {tests.map(test => <section className="admin-test-print-bank" key={test.id}>
          <h2>{test.subject} — {test.title}</h2>
          {test.questions.map((question, index) => {
            const selectedAnswer = answers[`${test.id}:${question.id}`]
            const correct = selectedAnswer === question.correctIndex
            const answered = Number.isInteger(selectedAnswer)
            return <article className="admin-test-print-question" key={question.id}>
              <h3>{index + 1}. {question.question}</h3>
              <p><strong>Your answer:</strong> {answered
                ? question.options[selectedAnswer]
                : 'Not answered'}</p>
              <p><strong>Correct answer:</strong> {question.options[question.correctIndex]}</p>
              <p><strong>Result:</strong> {correct
                ? 'Correct (1 mark)'
                : answered ? 'Incorrect (0 marks)' : 'Not answered (0 marks)'}</p>
              <p><strong>Solution:</strong> {question.explanation || 'No written explanation is available for this question.'}</p>
            </article>
          })}
        </section>)}
      </article>,
      document.body,
    )}
  </div>
}

function AdminPage({ onAdminSessionChange, adminSession, account, setAccount, navigate }) {
  const [authStatus, setAuthStatus] = useState('checking')
  const [authError, setAuthError] = useState('')
  const [chapterId, setChapterId] = useState(curriculum.chapters[0].id)
  const [drafts, setDrafts] = useState([])
  const [selectedDraftId, setSelectedDraftId] = useState('')
  const [draftPages, setDraftPages] = useState([])
  const [publishedPages, setPublishedPages] = useState([])
  const [publishedStatus, setPublishedStatus] = useState('idle')
  const [editingPageIndex, setEditingPageIndex] = useState(null)
  const [publishedText, setPublishedText] = useState('')
  const [file, setFile] = useState(null)
  const fileInputRef = useRef(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  const selectedChapter = curriculum.chapters.find(chapter => chapter.id === chapterId)
  const selectedDraft = drafts.find(draft => draft.id === selectedDraftId)

  useEffect(() => {
    if (adminSession) {
      setAuthStatus('signed-in')
      onAdminSessionChange(true)
      return
    }

    let active = true
    fetch('/api/admin/session', { credentials: 'same-origin' })
      .then(async response => {
        const result = await readApiJson(response)
        if (!response.ok) throw new Error(result.error || 'Could not check admin sign-in.')
        return result
      })
      .then(result => {
        if (!active) return
        setAuthStatus(result.authenticated ? 'signed-in' : 'signed-out')
        onAdminSessionChange(Boolean(result.authenticated))
      })
      .catch(err => {
        if (active) {
          setAuthStatus('error')
          setAuthError(err.message)
        }
      })
    return () => { active = false }
  }, [adminSession, onAdminSessionChange])

  useEffect(() => {
    if (!selectedDraft) {
      setDraftPages([])
      return
    }
    setDraftPages(selectedDraft.pages.map(page => ({
      ...page,
      pageIndex: page.pageIndex ?? -1,
    })))
  }, [selectedDraft?.id])

  useEffect(() => {
    if (authStatus !== 'signed-in') return
    let active = true
    setDrafts([])
    setSelectedDraftId('')
    fetch(`/api/admin/drafts?chapterId=${encodeURIComponent(chapterId)}`, { credentials: 'same-origin' })
      .then(async response => {
        const result = await readApiJson(response)
        if (!response.ok) throw new Error(result.error || 'Could not load saved drafts.')
        return result.drafts
      })
      .then(items => {
        if (!active) return
        setDrafts(items)
        setSelectedDraftId(current => items.some(item => item.id === current) ? current : (items[0]?.id || ''))
      })
      .catch(err => { if (active) setError(err.message) })
    return () => { active = false }
  }, [authStatus, chapterId])

  useEffect(() => {
    if (authStatus !== 'signed-in') {
      setPublishedPages([])
      setPublishedStatus('idle')
      return
    }

    let active = true
    setPublishedStatus('loading')
    setEditingPageIndex(null)
    setError('')
    fetch(`/api/admin/content?chapterId=${encodeURIComponent(chapterId)}`, { credentials: 'same-origin' })
      .then(async response => {
        const result = await readApiJson(response)
        if (!response.ok) throw new Error(result.error || 'Could not load published pages.')
        return result.pages
      })
      .then(pages => {
        if (!active) return
        setPublishedPages(pages)
        setPublishedStatus('ready')
      })
      .catch(err => {
        if (!active) return
        setPublishedStatus('error')
        setError(err.message)
      })
    return () => { active = false }
  }, [authStatus, chapterId])

  async function requestJson(url, options = {}) {
    const response = await fetch(url, { credentials: 'same-origin', ...options })
    const result = await readApiJson(response)
    if (!response.ok) throw new Error(result.error || `Request failed (${response.status}).`)
    return result
  }

  async function signOut() {
    setBusy(true)
    setError('')
    try {
      await clearPrivateOfflineLessons()
      await requestJson('/api/admin/logout', { method: 'POST' })
      setAccount(null)
      setAuthStatus('signed-out')
      onAdminSessionChange(false)
      setDrafts([])
      setSelectedDraftId('')
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function uploadPdf() {
    if (!file) {
      setError('Choose a PDF file first.')
      return
    }
    if (file.size > 25 * 1024 * 1024) {
      setError('PDF files must be 25 MB or smaller.')
      return
    }

    setBusy(true)
    setError('')
    setMessage('Preparing secure upload…')
    try {
      const upload = await requestJson('/api/admin/upload?action=start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chapterId, fileName: file.name, fileSize: file.size }),
      })
      const chunks = Math.ceil(file.size / upload.chunkSize)
      for (let index = 0; index < chunks; index += 1) {
        setMessage(`Uploading PDF · part ${index + 1} of ${chunks}`)
        const chunk = await file.slice(index * upload.chunkSize, (index + 1) * upload.chunkSize).arrayBuffer()
        await requestJson(
          `/api/admin/upload?action=chunk&uploadId=${encodeURIComponent(upload.uploadId)}&index=${index}`,
          { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: chunk },
        )
      }
      setMessage('Extracting page text for review…')
      const result = await requestJson('/api/admin/upload?action=complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uploadId: upload.uploadId }),
      })
      setDrafts(items => [result.draft, ...items.filter(item => item.id !== result.draft.id)])
      setSelectedDraftId(result.draft.id)
      setFile(null)
      if (fileInputRef.current) fileInputRef.current.value = ''
      setMessage('PDF uploaded. Review the extracted text and page mapping before publishing.')
    } catch (err) {
      setMessage('')
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function publishDraft() {
    const mappedPages = draftPages.filter(page => Number(page.pageIndex) >= 0)
    const pageIndexes = mappedPages.map(page => Number(page.pageIndex))
    if (!mappedPages.length) {
      setError('Map at least one PDF page to a chapter page before publishing.')
      return
    }
    if (new Set(pageIndexes).size !== pageIndexes.length) {
      setError('A chapter page can only be mapped once in this draft.')
      return
    }
    if (!window.confirm(`Publish ${mappedPages.length} lesson page${mappedPages.length === 1 ? '' : 's'} now? Students will be notified.`)) return

    setBusy(true)
    setError('')
    try {
      const result = await requestJson('/api/admin/publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          draftId: selectedDraftId,
          pages: mappedPages.map(page => ({
            pdfPage: page.pdfPage,
            pageIndex: Number(page.pageIndex),
            text: page.text,
          })),
        }),
      })
      const remaining = drafts.filter(item => item.id !== selectedDraftId)
      setDrafts(remaining)
      setSelectedDraftId(remaining[0]?.id || '')
      await refreshPublishedPages()
      setMessage(`${result.published} page${result.published === 1 ? '' : 's'} published to Learn.`)
      window.alert(`${result.published} lesson page${result.published === 1 ? '' : 's'} published.\n\n${getNotificationDeliveryMessage(result.notificationDelivery)}`)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function discardDraft() {
    setBusy(true)
    setError('')
    try {
      await requestJson(`/api/admin/drafts?draftId=${encodeURIComponent(selectedDraftId)}`, { method: 'DELETE' })
      const remaining = drafts.filter(item => item.id !== selectedDraftId)
      setDrafts(remaining)
      setSelectedDraftId(remaining[0]?.id || '')
      setMessage('Draft deleted.')
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function refreshPublishedPages() {
    setPublishedStatus('loading')
    setError('')
    try {
      const result = await requestJson(`/api/admin/content?chapterId=${encodeURIComponent(chapterId)}`)
      setPublishedPages(result.pages)
      setPublishedStatus('ready')
    } catch (err) {
      setPublishedStatus('error')
      setError(err.message)
    }
  }

  async function savePublishedPage(pageIndex) {
    if (!publishedText.trim()) {
      setError('Published page text cannot be empty.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const result = await requestJson('/api/admin/content', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chapterId, pageIndex, text: publishedText }),
      })
      setPublishedPages(items => items.map(page => page.pageIndex === pageIndex
        ? { ...page, ...result.page }
        : page))
      setEditingPageIndex(null)
      setMessage(`Chapter page ${result.page.bookPage} updated.`)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function unpublishPage(page) {
    if (!window.confirm(`Remove published text for chapter page ${page.bookPage}? This cannot be undone.`)) return
    setBusy(true)
    setError('')
    try {
      await requestJson(
        `/api/admin/content?chapterId=${encodeURIComponent(chapterId)}&pageIndex=${page.pageIndex}`,
        { method: 'DELETE' },
      )
      setPublishedPages(items => items.filter(item => item.pageIndex !== page.pageIndex))
      setEditingPageIndex(null)
      setMessage(`Chapter page ${page.bookPage} unpublished.`)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  if (authStatus === 'checking') {
    return <div className="content"><PageHeading eyebrow="ADMINISTRATION" title="Admin panel" text="Checking secure sign-in…" /></div>
  }

  if (authStatus === 'error') {
    return <div className="content"><PageHeading eyebrow="ADMINISTRATION" title="Admin panel" text={authError} /><button className="secondary" onClick={() => window.location.reload()}>Retry connection</button></div>
  }

  if (authStatus === 'signed-out') {
    return <AccountPage
      account={account}
      adminSession={false}
      setAccount={setAccount}
      setAdminSession={onAdminSessionChange}
      navigate={navigate}
    />
  }

  return <div className="content admin-content">
    <div className="admin-heading">
      <PageHeading eyebrow="SECURE ADMINISTRATION" title="Manage Learn page text" text="Upload a text-based PDF export, review each extracted page, map it to a chapter page, and publish." />
      <div className="admin-page-actions">
        <button className="secondary" onClick={() => navigate('admin-test')}>Open random test</button>
        <button className="secondary" onClick={signOut} disabled={busy}>Sign out</button>
      </div>
    </div>
    <AdminAccountsPanel />
    <CourseContentPanel
      currentSection="home"
      currentSubject="science1"
      account={account || { name: 'Administrator', role: 'admin' }}
      adminSession={adminSession}
    />
    <div className="panel admin-upload">
      <label>Chapter
        <select value={chapterId} disabled={busy} onChange={event => { setChapterId(event.target.value); setMessage(''); setError('') }}>
          {curriculum.chapters.map(chapter => <option key={chapter.id} value={chapter.id}>{chapter.number}. {chapter.title}</option>)}
        </select>
      </label>
      <label>PDF export
        <input ref={fileInputRef} type="file" accept="application/pdf,.pdf" disabled={busy} onChange={event => { setFile(event.target.files?.[0] || null); setMessage(''); setError('') }} />
      </label>
      <p className="admin-help">PDFs upload in 1 MB parts to support Vercel’s request-size limit. Maximum 25 MB. Image-only scans need OCR before upload.</p>
      <button className="primary" onClick={uploadPdf} disabled={busy || !file}>{busy && message.startsWith('Uploading') ? message : 'Upload PDF for review'}</button>
    </div>

    {message && <p className="admin-message" role="status">{message}</p>}
    {error && <p className="admin-error" role="alert">{error}</p>}

    <section className="admin-published">
      <div className="admin-review-head">
        <div><span className="eyebrow">LIVE LEARN CONTENT</span><h2>Published pages</h2><p>Edit the text learners see or unpublish a page.</p></div>
        <button className="secondary" onClick={refreshPublishedPages} disabled={busy || publishedStatus === 'loading'}>Refresh pages</button>
      </div>
      {publishedStatus === 'loading' && <p className="admin-help">Loading published pages…</p>}
      {publishedStatus === 'error' && <p className="admin-error">Published pages could not be loaded. Use Refresh pages to try again.</p>}
      {publishedStatus === 'ready' && publishedPages.length === 0 && (
        <p className="admin-empty">No pages are published for this chapter yet. Upload a PDF above to create a draft.</p>
      )}
      {publishedPages.map(page => (
        <article className="panel admin-published-page" key={page.pageIndex}>
          <div className="admin-page-head">
            <div><strong>Chapter page {page.bookPage}</strong><small>PDF page {page.pdfPage}</small></div>
            <div className="admin-published-actions">
              {editingPageIndex === page.pageIndex ? <>
                <button className="secondary" onClick={() => { setEditingPageIndex(null); setPublishedText('') }} disabled={busy}>Cancel</button>
                <button className="primary" onClick={() => savePublishedPage(page.pageIndex)} disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</button>
              </> : <>
                <button className="secondary" onClick={() => { setEditingPageIndex(page.pageIndex); setPublishedText(page.text) }} disabled={busy}>Edit text</button>
                <button className="admin-danger" onClick={() => unpublishPage(page)} disabled={busy}>Unpublish</button>
              </>}
            </div>
          </div>
          {editingPageIndex === page.pageIndex
            ? <textarea aria-label={`Edit published text for chapter page ${page.bookPage}`} value={publishedText} onChange={event => setPublishedText(event.target.value)} disabled={busy} />
            : <p className="admin-published-preview">{page.text}</p>}
        </article>
      ))}
    </section>

    {drafts.length > 0 && <div className="admin-draft-picker">
      <label>Saved draft
        <select value={selectedDraftId} disabled={busy} onChange={event => setSelectedDraftId(event.target.value)}>
          {drafts.map(draft => <option key={draft.id} value={draft.id}>{draft.fileName} · {draft.pages.length} pages</option>)}
        </select>
      </label>
    </div>}

    {selectedDraft && <section className="admin-review">
      <div className="admin-review-head">
        <div><span className="eyebrow">REVIEW BEFORE PUBLISHING</span><h2>{selectedDraft.fileName}</h2><p>{draftPages.length} extracted PDF pages · changes here are saved when published</p></div>
        <button className="secondary" onClick={discardDraft} disabled={busy}>Delete draft</button>
      </div>
      {draftPages.map((page, index) => (
        <article className="panel admin-page-review" key={page.pdfPage}>
          <div className="admin-page-head">
            <strong>PDF page {page.pdfPage}</strong>
            <label>Publish as
              <select value={page.pageIndex} disabled={busy} onChange={event => {
                const pageIndex = Number(event.target.value)
                setDraftPages(items => items.map((item, itemIndex) => itemIndex === index ? { ...item, pageIndex } : item))
              }}>
                <option value={-1}>Do not publish</option>
                {selectedChapter.pages.map((chapterPage, pageIndex) => (
                  <option key={chapterPage.pdfPage} value={pageIndex}>Chapter page {chapterPage.bookPage}</option>
                ))}
              </select>
            </label>
          </div>
          <textarea aria-label={`Extracted text from PDF page ${page.pdfPage}`} value={page.text} disabled={busy} onChange={event => {
            const text = event.target.value
            setDraftPages(items => items.map((item, itemIndex) => itemIndex === index ? { ...item, text } : item))
          }} placeholder="No selectable text was found on this PDF page." />
        </article>
      ))}
      <div className="admin-publish-actions">
        <span>Only mapped, non-empty pages are published. Existing text for selected chapter pages will be replaced.</span>
        <button className="primary" onClick={publishDraft} disabled={busy}>Publish reviewed pages</button>
      </div>
    </section>}
  </div>
}

function TeacherProgressPanel() {
  const [students, setStudents] = useState([])
  const [status, setStatus] = useState('loading')
  const [error, setError] = useState('')

  const loadProgress = useCallback(async () => {
    setStatus('loading')
    setError('')
    try {
      const response = await fetch('/api/course-content?action=progress', { credentials: 'same-origin' })
      const result = await readApiJson(response)
      if (!response.ok) throw new Error(result.error || 'Could not load shared student progress.')
      setStudents(result.students)
      setStatus('ready')
    } catch (loadError) {
      setError(loadError.message)
      setStatus('error')
    }
  }, [])

  useEffect(() => { void loadProgress() }, [loadProgress])

  return <section className="panel shared-progress-panel">
    <div className="shared-progress-heading">
      <div><span className="eyebrow">STUDENT SUPPORT</span><h2>Shared student progress</h2></div>
      <button className="secondary" type="button" onClick={() => void loadProgress()} disabled={status === 'loading'}>
        {status === 'loading' ? 'Loading…' : 'Refresh'}
      </button>
    </div>
    {error && <p className="admin-error" role="alert">{error}</p>}
    {status === 'ready' && !students.length && <p className="admin-empty">No students have opted in to progress sharing.</p>}
    {students.map(student => {
      const attempts = Object.entries(student.quizHistory || {})
        .flatMap(([chapterId, entry]) => (entry.attempts || []).map(attempt => ({ chapterId, ...attempt })))
        .sort((left, right) => Date.parse(right.at) - Date.parse(left.at))
      return <article className="shared-student-progress" key={student.id}>
        <div>
          <strong>{student.name}</strong>
          <small>{Object.values(student.progress || {}).filter(Boolean).length} chapters completed · {attempts.length} quiz attempts shared</small>
        </div>
        {attempts.length > 0 && <ul>
          {attempts.slice(0, 3).map((attempt, index) => {
            const chapter = allCourseChapters.find(item => item.id === attempt.chapterId)
            return <li key={`${attempt.chapterId}-${attempt.at}-${index}`}>
              {chapter?.title || attempt.chapterId}: {attempt.score}/{attempt.total}
            </li>
          })}
        </ul>}
      </article>
    })}
  </section>
}

function OfflineLearningPanel() {
  const [downloadProgress, setDownloadProgress] = useState(null)
  const [lastUpdatedAt, setLastUpdatedAt] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let active = true
    if (!('caches' in window)) return
    caches.open('science-x-offline-content-v1')
      .then(cache => cache.match('/__science-x-offline-resources__'))
      .then(async response => {
        if (!response) return
        const result = await response.json()
        if (active) setLastUpdatedAt(result.updatedAt)
      })
      .catch(loadError => {
        console.error('Could not read the offline learning download status.', loadError)
      })
    return () => { active = false }
  }, [])

  async function refreshDownloads() {
    setBusy(true)
    setError('')
    setDownloadProgress(null)
    try {
      if (!navigator.onLine) throw new Error('Connect to the internet before refreshing offline resources.')
      if (!('serviceWorker' in navigator) || !('MessageChannel' in window)) {
        throw new Error('Offline downloads are not supported by this browser.')
      }
      const registration = await navigator.serviceWorker.getRegistration('/')
      const worker = registration?.active || navigator.serviceWorker.controller
      if (!worker) throw new Error('Install or reload the app while online to enable offline downloads.')

      await new Promise((resolve, reject) => {
        const channel = new MessageChannel()
        channel.port1.onmessage = event => {
          const result = event.data
          if (result.type === 'progress') setDownloadProgress(result)
          if (result.type === 'complete') {
            setDownloadProgress({ completed: 0, total: 1, current: 'Built-in subject question banks' })
            channel.port1.close()
            void (async () => {
              const cache = await caches.open('science-x-offline-content-v1')
              await cache.delete('/__science-x-offline-resources__')
              await Promise.all([
                loadLocalQuestionBankMaterials(),
                loadCourseData(),
                import('./gravitationQuestions'),
                import('./teacherKnowledge.mjs'),
              ])
              await cache.put('/__science-x-offline-resources__', new Response(JSON.stringify({ updatedAt: result.updatedAt }), {
                headers: { 'Content-Type': 'application/json; charset=utf-8' },
              }))
              setDownloadProgress(null)
              setLastUpdatedAt(result.updatedAt)
              resolve()
            })().catch(async error => {
              try {
                const cache = await caches.open('science-x-offline-content-v1')
                await cache.delete('/__science-x-offline-resources__')
              } catch (cacheError) {
                console.error('Could not clear the incomplete offline download status.', cacheError)
              }
              setDownloadProgress(null)
              reject(error)
            })
          }
          if (result.type === 'error') {
            setDownloadProgress(null)
            channel.port1.close()
            reject(new Error(result.message))
          }
        }
        worker.postMessage({ type: 'REFRESH_OFFLINE_RESOURCES' }, [channel.port2])
      })
    } catch (downloadError) {
      setDownloadProgress(null)
      setError(downloadError.message)
    } finally {
      setBusy(false)
    }
  }

  return <section className="panel offline-learning-panel">
    <div>
      <span className="eyebrow">LEARN ANYWHERE</span>
      <h2>Offline learning resources</h2>
      <p>Download published lessons, question banks, course files, and textbook PDFs to this device. Downloads use about 65 MB for textbooks, plus published files. Refresh after a new-content notification to get the latest resources.</p>
    </div>
    <button className="secondary" type="button" onClick={() => void refreshDownloads()} disabled={busy}>
      {busy ? 'Downloading…' : lastUpdatedAt ? 'Refresh offline downloads' : 'Download all for offline'}
    </button>
    {downloadProgress && <p role="status">Downloading {downloadProgress.completed} of {downloadProgress.total}: {downloadProgress.current}</p>}
    {lastUpdatedAt && <small role="status">Offline resources last refreshed {new Date(lastUpdatedAt).toLocaleString()}.</small>}
    {error && <p className="admin-error" role="alert">{error}</p>}
  </section>
}

function DashboardPage({ chapters, openChapter, openQuizChapter, progress, completed, quizHistory, canViewSharedProgress = false }) {
  const [dailyGoal, setDailyGoal] = useState(() => {
    try {
      const storedGoal = Number(localStorage.getItem(DAILY_PRACTICE_GOAL_KEY))
      return [1, 2, 3].includes(storedGoal) ? storedGoal : 1
    } catch {
      return 1
    }
  })
  const [goalStorageWarning, setGoalStorageWarning] = useState('')
  const courseQuizHistory = Object.fromEntries(chapters
    .filter(chapter => quizHistory[chapter.id])
    .map(chapter => [chapter.id, quizHistory[chapter.id]]))
  const dueReviews = getDueReviews(courseQuizHistory)
  const dueReviewItems = dueReviews
    .map(review => ({ ...review, chapter: chapters.find(chapter => chapter.id === review.chapterId) }))
    .filter(review => review.chapter)
  const recommendation = getRecommendedChapter(chapters, courseQuizHistory, progress)
  const attemptCount = getQuizAttemptCount(courseQuizHistory)
  const averageMastery = attemptCount ? getAverageMastery(courseQuizHistory) : null
  const dailyPractice = getDailyPracticeSummary(quizHistory, dailyGoal)
  const updateDailyGoal = goal => {
    setDailyGoal(goal)
    try {
      localStorage.setItem(DAILY_PRACTICE_GOAL_KEY, String(goal))
      setGoalStorageWarning('')
    } catch {
      setGoalStorageWarning('Your goal could not be saved in this browser.')
    }
  }
  return <div className="content">
    <PageHeading eyebrow="YOUR LEARNING" title="Dashboard" text="Keep building momentum, one concept at a time." />
    <OfflineLearningPanel />
    {canViewSharedProgress && <TeacherProgressPanel />}
    <div className="stats-grid">
      <Stat label="Chapters completed" value={completed} total={`/ ${chapters.length}`} />
      <Stat label="Book progress" value={Math.round(completed / chapters.length * 100)} total="%" />
      <Stat label="Reviews due" value={dueReviews.length} total="" />
      <Stat label="Average mastery" value={averageMastery ?? '—'} total={averageMastery === null ? '' : '%'} />
    </div>
    <section className="panel daily-practice" aria-labelledby="daily-practice-title">
      <div className="daily-practice-top">
        <div>
          <span className="eyebrow">YOUR ROUTINE</span>
          <h3 id="daily-practice-title">Daily practice goal</h3>
          <p>{dailyPractice.remaining
            ? `${dailyPractice.remaining} more ${dailyPractice.remaining === 1 ? 'quiz' : 'quizzes'} to reach today's goal.`
            : 'Goal reached today. Nice work building your knowledge.'}</p>
          <small className="daily-practice-scope">Counts quizzes across all courses on this device.</small>
        </div>
        <div className="daily-practice-streak" aria-label={`${dailyPractice.streak} practice day streak`}>
          <Trophy size={17} aria-hidden="true" />
          <b>{dailyPractice.streak}</b>
          <small>day streak</small>
        </div>
      </div>
      <div className="daily-practice-progress" role="progressbar" aria-label="Daily quiz goal progress" aria-valuemin="0" aria-valuemax={dailyGoal} aria-valuenow={Math.min(dailyPractice.completed, dailyGoal)}>
        <div style={{ width: `${Math.min(dailyPractice.completed / dailyGoal, 1) * 100}%` }} />
      </div>
      <div className="daily-practice-controls">
        <span>{Math.min(dailyPractice.completed, dailyGoal)} of {dailyGoal} quizzes today</span>
        <div role="group" aria-label="Set daily quiz goal" className="daily-practice-options">
          {[1, 2, 3].map(goal => <button
            key={goal}
            type="button"
            className={dailyGoal === goal ? 'selected' : ''}
            aria-pressed={dailyGoal === goal}
            onClick={() => updateDailyGoal(goal)}
          >{goal} / day</button>)}
        </div>
      </div>
      {goalStorageWarning && <p className="daily-practice-warning" role="status">{goalStorageWarning}</p>}
    </section>
    <section className="panel next-step-card">
      <div>
        <span className="eyebrow">PERSONALIZED NEXT STEP</span>
        <h2>{recommendation?.title || 'You’re all caught up'}</h2>
        <p>{recommendation?.reason === 'review-due'
          ? `This chapter is due for spaced review. Your latest quiz mastery was ${recommendation.mastery}%.`
          : recommendation?.reason === 'needs-practice'
          ? `Your best quiz result is ${getChapterMastery(courseQuizHistory[recommendation.id])}%. Review this chapter, then try its quiz again.`
          : recommendation?.reason === 'not-started'
            ? 'Start this chapter to keep moving through your course.'
            : recommendation
              ? 'Revisit this chapter to keep your knowledge fresh.'
              : 'Complete a chapter quiz to get personalized practice recommendations.'}</p>
      </div>
      <div className="next-step-actions">
        {recommendation && <button
          className="primary"
          onClick={() => recommendation.reason === 'not-started'
            ? openChapter(recommendation.id)
            : openQuizChapter(recommendation.id)}
        >
          {recommendation.reason === 'not-started' ? 'Open chapter' : 'Review now'} <ChevronRight size={16} />
        </button>}
        <button className="secondary" onClick={() => downloadLearningReport(chapters, progress, courseQuizHistory)}>Export report</button>
      </div>
    </section>
    <section className="panel review-queue" aria-labelledby="review-queue-title">
      <div className="review-queue-heading">
        <div><span className="eyebrow">SPACED REVIEW</span><h3 id="review-queue-title">Reviews to do</h3></div>
        <span className="review-queue-count">{dueReviewItems.length} due</span>
      </div>
      {dueReviewItems.length
        ? <div className="review-queue-list">{dueReviewItems.map(review => (
          <button
            key={review.chapterId}
            className="review-queue-item"
            onClick={() => openQuizChapter(review.chapterId)}
          >
            <span><b>{review.chapter.title}</b><small>Latest quiz mastery: {review.mastery}%</small></span>
            <small className="review-queue-date">Due {new Date(review.dueAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</small>
            <ChevronRight size={17} aria-hidden="true" />
          </button>
        ))}</div>
        : <p className="review-queue-empty">No reviews are due. Take a chapter quiz to schedule your next review.</p>}
    </section>
    <section className="dashboard-grid">
      <div className="panel progress-panel">
        <div className="panel-head"><div><span className="eyebrow">COURSE</span><h3>Learning progress</h3></div></div>
        {chapters.map(chapter => {
          const mastery = getChapterMastery(courseQuizHistory[chapter.id])
          const isComplete = Boolean(progress[chapter.id])
          return (
            <button key={chapter.id} className="progress-row" onClick={() => openChapter(chapter.id)}>
              <span>{String(chapter.number).padStart(2, '0')}</span><b>{chapter.title}</b>
              <div className="track" role="progressbar" aria-label={`${chapter.title} ${isComplete ? 'completion' : 'quiz mastery'}`} aria-valuemin="0" aria-valuemax="100" aria-valuenow={isComplete ? 100 : mastery}>
                <div style={{ width: `${isComplete ? 100 : mastery}%` }} />
              </div>
              <small>{isComplete ? 'Completed' : mastery ? `Mastery ${mastery}%` : 'Not tested'}</small>
            </button>
          )
        })}
      </div>
      <div className="panel streak-panel">
        <span className="eyebrow">COURSE MASTERY</span><h3>Keep improving</h3>
        <div className="progress-ring" style={{ '--pct': `${averageMastery ?? 0}%` }}><span>{averageMastery ?? 0}<small>%</small></span></div>
        <p>{attemptCount ? `${attemptCount} quiz ${attemptCount === 1 ? 'attempt' : 'attempts'} recorded on this device.` : 'Take a chapter quiz to start tracking mastery and get tailored practice.'}</p>
      </div>
    </section>
  </div>
}

function downloadLearningReport(chapters, progress, quizHistory) {
  const cell = value => {
    const text = String(value ?? '')
    const safeText = /^[=+\-@]/.test(text) ? `'${text}` : text
    return `"${safeText.replace(/"/g, '""')}"`
  }
  const rows = [
    ['Chapter', 'Completed', 'Best quiz score', 'Questions', 'Best mastery', 'Attempts', 'Last attempt', 'Next review due'],
    ...chapters.map(chapter => {
      const history = quizHistory[chapter.id]
      const attempts = history?.attempts || []
      const best = history?.bestScore
      return [
        chapter.title,
        progress[chapter.id] ? 'Yes' : 'No',
        best ?? '',
        history?.total ?? '',
        history ? `${getChapterMastery(history)}%` : '',
        attempts.length,
        attempts.at(-1)?.at || '',
        attempts.at(-1)?.dueAt || '',
      ]
    }),
  ]
  const blob = new Blob([`\uFEFF${rows.map(row => row.map(cell).join(',')).join('\r\n')}`], {
    type: 'text/csv;charset=utf-8',
  })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `science-x-learning-report-${new Date().toISOString().slice(0, 10)}.csv`
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 0)
}

function Stat({ label, value, total }) {
  return <div className="stat"><span>{label}</span><strong>{value}<small>{total}</small></strong></div>
}

function TeacherPage() {
  const welcomeText = 'Hi! I’m your AI Teacher. Ask about any subject. I search all available question banks, assessments, and published course materials automatically.'
  const [messages, setMessages] = useState([
    { role: 'assistant', text: welcomeText }
  ])
  const [input, setInput] = useState('')
  const [mode, setMode] = useState('Beginner')
  const [subjectFilter, setSubjectFilter] = useState('all')
  const [materials, setMaterials] = useState([])
  const [materialsStatus, setMaterialsStatus] = useState('loading')
  const [materialsError, setMaterialsError] = useState('')
  const [localMaterials, setLocalMaterials] = useState([])
  const [localMaterialsStatus, setLocalMaterialsStatus] = useState('loading')
  const [localMaterialsError, setLocalMaterialsError] = useState('')
  const [asking, setAsking] = useState(false)
  const [askError, setAskError] = useState('')
  const messagesEndRef = useRef(null)
  const teacherMaterials = useMemo(() => [...localMaterials, ...builtInTeacherMaterials], [localMaterials])

  useEffect(() => {
    let active = true
    setMaterials([])
    setMaterialsStatus('loading')
    setMaterialsError('')
    const params = new URLSearchParams({ section: 'all' })
    fetch(`/api/content/items?${params}`, { credentials: 'same-origin' })
      .then(async response => {
        const result = await readApiJson(response)
        if (!response.ok) throw new Error(result.error || 'Could not load published course material.')
        return result.items
      })
      .then(items => {
        if (!active) return
        setMaterials(items)
        setMaterialsStatus('ready')
      })
      .catch(error => {
        if (active) {
          setMaterialsError(error.message)
          setMaterialsStatus('error')
        }
      })
    return () => { active = false }
  }, [])

  useEffect(() => {
    let active = true
    Promise.all([loadLocalQuestionBankMaterials(), import('./gravitationQuestions')])
      .then(([questionBanks, gravitationQuestions]) => {
        if (!active) return
        setLocalMaterials([
          ...questionBanks,
          {
            subjectId: 'science1',
            subjectIds: ['science1'],
            title: 'Gravitation Question Bank',
            payload: { questions: gravitationQuestions.default },
          },
        ])
        setLocalMaterialsStatus('ready')
      })
      .catch(error => {
        console.error('Science X local question banks could not load', error)
        if (!active) return
        setLocalMaterialsError(error.message)
        setLocalMaterialsStatus('error')
      })
    return () => { active = false }
  }, [])

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [messages])

  const ask = async () => {
    const question = input.trim()
    if (!question || asking || materialsStatus === 'loading' || localMaterialsStatus === 'loading') return
    setAsking(true)
    setAskError('')
    try {
      const { getTeacherAnswer } = await import('./teacherKnowledge.mjs')
      const selectedSubject = subjects.find(item => item.id === subjectFilter)
      const {
        text: answer,
        source,
        reference: exactReference,
        question: sourceQuestion,
        answer: practiceAnswer,
        explanation: practiceExplanation,
        citation,
      } = getTeacherAnswer({
        question,
        subjectId: subjectFilter === 'all' ? undefined : subjectFilter,
        subjectName: selectedSubject?.name,
        materials: [...materials, ...teacherMaterials],
        chapters: [...curriculum.chapters, ...science2Chapters],
        mode,
      })
      const referenceLabel = exactReference || {
        'saved course material': 'Published course material',
        'Science 1 textbook': 'Textbook chapter and page',
        'curated explanation': 'Study guide',
      }[source]
      const sourceDetails = citation?.type === 'course-material'
        ? `${subjects.find(item => item.id === citation.subjectId)?.name || 'Course'} · ${exactReference || citation.title}`
        : referenceLabel
      const responseQuestion = sourceQuestion
      const responseAnswer = mode === 'Practice' ? (practiceAnswer || answer) : answer
      setMessages(m => [...m,
        { role: 'user', text: question },
        {
          role: 'assistant',
          question: responseQuestion,
          text: responseAnswer,
          source: sourceDetails,
          explanation: mode === 'Practice' ? practiceExplanation : undefined,
        },
      ])
      setInput('')
    } catch (error) {
      console.error('Science X AI Teacher could not search its learning materials', error)
      setAskError('The AI Teacher could not search the learning materials. Please try again.')
    } finally {
      setAsking(false)
    }
  }

  const guideName = subjectFilter === 'all'
    ? 'All Subjects Guide'
    : `${subjects.find(item => item.id === subjectFilter)?.name || 'Subject'} Guide`

  return <div className="content teacher-layout">
    <PageHeading eyebrow="PERSONAL AI TEACHER" title="Ask your teacher" text="Ask without choosing a subject. The teacher searches every local question bank, assessment, and published course MCQ, then matches the subject automatically." />
    <div className="chat-panel">
      <div className="chat-header">
        <span className="teacher-avatar"><Sparkles size={20} /></span>
        <div><strong>{guideName}</strong><small><i /> Automatic subject matching · local materials only</small></div>
        <Languages size={18} />
        <button className="icon-button" type="button" aria-label="Clear conversation" title="Clear conversation" onClick={() => setMessages([{ role: 'assistant', text: welcomeText }])}>
          <RotateCcw size={16} />
        </button>
      </div>
      <label className="teacher-subject-select">
        <span>Subject filter (optional)</span>
        <select value={subjectFilter} onChange={event => setSubjectFilter(event.target.value)}>
          <option value="all">Auto-detect across all subjects</option>
          {subjects.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>
      <div className="chat-modes">
        {['Beginner', 'Detailed', 'Quick revision', 'Practice'].map(m => <button key={m} className={mode === m ? 'active' : ''} onClick={() => setMode(m)}>{m}</button>)}
      </div>
      <div className="teacher-prompts" aria-label="Suggested questions">
        {['Explain a key idea', 'Help me solve a problem', 'Give me a practice question'].map(prompt => (
          <button key={prompt} type="button" onClick={() => {
            if (prompt === 'Give me a practice question') setMode('Practice')
            setInput(prompt)
          }}>{prompt}</button>
        ))}
      </div>
      {materialsStatus === 'loading' && <p className="teacher-material-status" role="status">Loading published questions from every subject…</p>}
      {materialsStatus === 'error' && <p className="teacher-material-status error" role="status">Published course materials could not be loaded: {materialsError} Built-in banks and assessments remain available.</p>}
      {localMaterialsStatus === 'loading' && <p className="teacher-material-status" role="status">Preparing built-in question banks…</p>}
      {localMaterialsStatus === 'error' && <p className="teacher-material-status error" role="alert">Built-in question banks could not be loaded: {localMaterialsError}</p>}
      {askError && <p className="teacher-material-status error" role="alert">{askError}</p>}
      <div className="messages" role="log" aria-label="Conversation">
        {messages.map((m, i) => <div key={i} className={`message ${m.role}`}>
          {m.role === 'assistant' && <span className="message-avatar"><Sparkles size={15} /></span>}
          <div className="message-body">
            {m.question
              ? <div className="teacher-qa-card">
                  <span className="teacher-qa-label">QUESTION</span>
                  <p>{m.question}</p>
                  <div className="teacher-qa-answer">
                    <strong>ANSWER</strong>
                    <p>{m.text}</p>
                    {m.explanation && <small>{m.explanation}</small>}
                  </div>
                </div>
              : <p>{m.text}</p>}
            {m.source && <small className="message-source">Reference: {m.source}</small>}
          </div>
        </div>)}
        <div ref={messagesEndRef} className="messages-end" aria-hidden="true" />
      </div>
      <div className="chat-input">
        <input value={input} onChange={e => setInput(e.target.value)} onKeyDown={e => e.key === 'Enter' && ask()} placeholder="Ask a question from any subject..." />
        <button onClick={ask} aria-label="Send question" disabled={!input.trim() || asking || materialsStatus === 'loading' || localMaterialsStatus === 'loading'}><Send size={18} /></button>
      </div>
    </div>
  </div>
}

function LabPage() {
  const [lab, setLab] = useState('orbit')
  const [zoom, setZoom] = useState(1)
  const [speed, setSpeed] = useState(1)
  const [distance, setDistance] = useState(65)
  const [gravityMass1, setGravityMass1] = useState(75)
  const [gravityMass2, setGravityMass2] = useState(80)
  const [gravityDistance, setGravityDistance] = useState(1)
  const [guided, setGuided] = useState(true)

  return <div className="content">
    <PageHeading eyebrow="INTERACTIVE LAB" title="Simulation Laboratory" text="Explore scientific ideas through visual, guided models." />
    <div className="lab-layout">
      <aside className="lab-tabs">
        {[
          ['gravity', 'Universal gravitation', Atom],
          ['orbit', 'Satellite orbit', Atom],
          ['lens', 'Convex lens', SunIcon],
          ['heat', 'Heat transfer', ThermometerIcon],
        ].map(([id, label, Icon]) => <button key={id} className={lab === id ? 'active' : ''} onClick={() => setLab(id)}><Icon size={19} /><span>{label}</span></button>)}
      </aside>
      <section className="lab-stage">
        <div className="lab-toolbar">
          <span>{lab === 'gravity' ? 'Universal Gravitation Model' : lab === 'orbit' ? 'Satellite Orbit Model' : lab === 'lens' ? 'Convex Lens Ray Diagram' : 'Heat Transfer Model'}</span>
          <div><button onClick={() => setZoom(v => Math.max(.8, v - .1))}><ZoomOut size={16} /></button><b>{Math.round(zoom * 100)}%</b><button onClick={() => setZoom(v => Math.min(1.6, v + .1))}><ZoomIn size={16} /></button></div>
        </div>
        {lab === 'gravity' && <GravityModel zoom={zoom} mass1={gravityMass1} mass2={gravityMass2} distance={gravityDistance} />}
        {lab === 'orbit' && <OrbitModel zoom={zoom} speed={speed} distance={distance} />}
        {lab === 'lens' && <LensModel zoom={zoom} distance={distance} />}
        {lab === 'heat' && <HeatModel zoom={zoom} />}
        <button className="reset" onClick={() => { setZoom(1); setSpeed(1); setDistance(65); setGravityMass1(75); setGravityMass2(80); setGravityDistance(1) }}><RotateCcw size={15} /> Reset</button>
      </section>
      <aside className="lab-controls">
        <label className="toggle-row"><span><b>Guided learning</b><small>Step-by-step hints</small></span><input type="checkbox" checked={guided} onChange={e => setGuided(e.target.checked)} /></label>
        {lab === 'gravity' && <>
          <Control label="Mahendra's mass (kg)" value={gravityMass1} min={20} max={150} onChange={setGravityMass1} />
          <Control label="Virat's mass (kg)" value={gravityMass2} min={20} max={150} onChange={setGravityMass2} />
          <Control label="Distance (m)" value={gravityDistance} min={1} max={10} onChange={setGravityDistance} />
        </>}
        {lab === 'orbit' && <>
          <Control label="Orbit speed" value={speed} min={.5} max={2} step={.1} onChange={setSpeed} />
          <Control label="Orbital height" value={distance} min={45} max={85} onChange={setDistance} />
        </>}
        {lab !== 'orbit' && lab !== 'gravity' && <Control label="Object distance" value={distance} min={45} max={85} onChange={setDistance} />}
        {guided && <div className="guided-card"><span>GUIDED STEP</span><p>{lab === 'gravity' ? 'Increase either mass to increase the force. Increase the distance and watch the force decrease rapidly because distance is squared.' : lab === 'orbit' ? 'Observe how tangential velocity and gravity together keep a satellite moving around Earth.' : lab === 'lens' ? 'Change the object distance and observe how a convex lens forms an image.' : 'Heat moves from the hotter object to the colder object until thermal equilibrium.'}</p></div>}
      </aside>
    </div>
  </div>
}

function GravityModel({ zoom, mass1, mass2, distance }) {
  const G = 6.67e-11
  const force = G * mass1 * mass2 / (distance * distance)
  const acceleration = force / mass1
  const velocityAfterOneSecond = acceleration
  const forceText = force.toExponential(3)
  const accelerationText = acceleration.toExponential(3)
  const spacing = 170 - distance * 8

  return (
    <div className="model-wrap gravity-model" style={{ transform: `scale(${zoom})` }}>
      <div className="gravity-stage">
        <div className="gravity-person person-a" style={{ left: `${spacing}px` }}>
          <span>MAHENDRA</span><b>{mass1} kg</b>
        </div>
        <div className="gravity-force-line">
          <span>← F</span><span>F →</span>
        </div>
        <div className="gravity-person person-b" style={{ right: `${spacing}px` }}>
          <span>VIRAT</span><b>{mass2} kg</b>
        </div>
      </div>
      <div className="gravity-results">
        <div><span>FORCE F</span><b>{forceText} N</b></div>
        <div><span>ACCELERATION</span><b>{accelerationText} m/s²</b></div>
        <div><span>SPEED AFTER 1 s</span><b>{velocityAfterOneSecond.toExponential(3)} m/s</b></div>
      </div>
      <p className="gravity-equation">F = Gm₁m₂/r² &nbsp; = &nbsp; {(G).toString()} × {mass1} × {mass2} ÷ {distance}²</p>
    </div>
  )
}

function OrbitModel({ zoom, speed, distance }) {
  return <div className="model-wrap" style={{ transform: `scale(${zoom})` }}>
    <div className="orbit-model" style={{ '--orbit': `${distance}%`, '--speed': `${12 / speed}s` }}>
      <div className="planet"><span>EARTH</span></div>
      <div className="orbit-ring"><div className="satellite"><span /></div></div>
    </div>
  </div>
}

function LensModel({ zoom, distance }) {
  return <div className="model-wrap lens-model" style={{ transform: `scale(${zoom})` }}>
    <div className="axis" />
    <div className="lens-shape" />
    <div className="object-arrow" style={{ left: `${100 - distance * .25}px` }} />
    <div className="ray ray-a" /><div className="ray ray-b" />
  </div>
}

function HeatModel({ zoom }) {
  return <div className="model-wrap heat-model" style={{ transform: `scale(${zoom})` }}>
    <div className="hot-object"><span>HOT</span><b>80°C</b></div>
    <div className="heat-arrows">→ → →</div>
    <div className="cold-object"><span>COLD</span><b>20°C</b></div>
  </div>
}

function Control({ label, value, min, max, step = 1, onChange }) {
  return <label className="control"><span><b>{label}</b><em>{value}</em></span><input type="range" value={value} min={min} max={max} step={step} onChange={e => onChange(Number(e.target.value))} /></label>
}

function QuizPage({ chapter, language, onQuizComplete }) {
  const [index, setIndex] = useState(0)
  const [answer, setAnswer] = useState(null)
  const [score, setScore] = useState(0)
  const [done, setDone] = useState(false)
  const [responses, setResponses] = useState([])
  const [saveWarning, setSaveWarning] = useState('')
  const hasHindiQuiz = Boolean(chapter.quizHindi?.length)
  const hasMarathiQuiz = Boolean(chapter.questions?.length)
  const quizLanguage = language === 'Hindi' && hasHindiQuiz
    ? 'Hindi'
    : language === 'Marathi' && hasMarathiQuiz
      ? 'Marathi'
      : 'English'
  const sourceQuestions = quizLanguage === 'Hindi'
    ? chapter.quizHindi
    : quizLanguage === 'Marathi'
      ? chapter.questions.map((question, questionIndex, allQuestions) => [
        question.question,
        question.answer,
        ...allQuestions.filter((_, index) => index !== questionIndex).map(item => item.answer).slice(0, 3),
      ])
      : quizData[chapter.id] || quizData.gravitation
  const questions = useMemo(
    () => sourceQuestions.map(question => [question[0], ...shuffleAnswers(question.slice(1))]),
    [chapter.id, quizLanguage],
  )
  const q = questions[index]
  const nextReviewDays = getReviewIntervalDays(score, questions.length)

  const choose = (option) => {
    if (answer !== null) return
    setAnswer(option)
    setResponses(current => [...current.slice(0, index), option, ...current.slice(index + 1)])
    if (option === q[1]) setScore(v => v + 1)
  }
  const reset = () => {
    setIndex(0)
    setAnswer(null)
    setScore(0)
    setDone(false)
    setResponses([])
    setSaveWarning('')
  }
  const next = () => {
    if (index === questions.length - 1) {
      if (onQuizComplete?.(chapter.id, score, questions.length) === false) {
        setSaveWarning('Your result is available now, but could not be saved on this device.')
      }
      setDone(true)
    }
    else { setIndex(v => v + 1); setAnswer(null) }
  }

  return <div className="content">
    <PageHeading eyebrow={language === 'Hindi' ? 'मूल्यांकन' : 'ASSESSMENT'} title={language === 'Hindi' ? 'अध्याय अभ्यास' : 'Chapter Practice'} text={`${language === 'Hindi' ? 'अध्याय' : 'Chapter'} ${chapter.number}: ${localized(language, chapter.title, chapter.titleHindi)}`} />
    {language !== 'English' && quizLanguage === 'English' && <p className="language-availability-note" role="status">This chapter’s quiz is currently available in English. Your lesson language is unchanged.</p>}
    <div className="quiz-layout">
      <aside className="quiz-info"><span className="eyebrow">CURRENT TEST</span><h3>{chapter.title}</h3><div className="quiz-progress" role="progressbar" aria-label="Quiz progress" aria-valuemin="0" aria-valuemax={questions.length} aria-valuenow={done ? questions.length : index}>{questions.map((_, i) => <span key={i} className={i < index || done ? 'done' : i === index ? 'current' : ''} />)}</div><p>{done ? `${questions.length} of ${questions.length}` : `${index + 1} of ${questions.length}`} questions</p></aside>
      <section className="quiz-card">
        {done ? <>
          <div className="quiz-result">
            <span><Trophy size={32} /></span>
            <h2>{score === questions.length ? 'Excellent!' : 'Practice complete!'}</h2>
            <p>You scored <b>{score} / {questions.length}</b> · This attempt: <b>{Math.round(score / questions.length * 100)}%</b></p>
            <p>Next spaced review: <b>{nextReviewDays} {nextReviewDays === 1 ? 'day' : 'days'}</b>.</p>
            {saveWarning && <p className="quiz-save-warning" role="status">{saveWarning}</p>}
            <button className="primary" onClick={reset}>Try again <RotateCcw size={16} /></button>
          </div>
          <section className="quiz-review" aria-label="Answer review">
            <h3>Review your answers</h3>
            {questions.map((question, questionIndex) => {
              const isCorrect = responses[questionIndex] === question[1]
              return <article className={isCorrect ? 'correct' : 'incorrect'} key={`${questionIndex}-${question[0]}`}>
                <b>{questionIndex + 1}. {question[0]}</b>
                <span>Your answer: {responses[questionIndex] || 'Not answered'}</span>
                {!isCorrect && <span>Correct answer: {question[1]}</span>}
              </article>
            })}
          </section>
        </> :
          <>
            <span className="question-count">QUESTION {index + 1}</span>
            <h2>{q[0]}</h2>
            <div className="answers">{q.slice(1).map(option => {
              const selected = answer === option
              const correct = answer !== null && option === q[1]
              return <button key={option} className={`${selected ? 'selected' : ''} ${correct ? 'correct' : ''}`} onClick={() => choose(option)}><span>{option}</span>{correct && <Check size={17} />}</button>
            })}</div>
            {answer !== null && <div className={`answer-note ${answer === q[1] ? 'right' : 'wrong'}`}><b>{answer === q[1] ? 'Correct!' : 'Not quite.'}</b> The answer is <strong>{q[1]}</strong>.</div>}
            <div className="quiz-footer"><span>Score: {score}</span><button className="primary" disabled={answer === null} onClick={next}>{index === questions.length - 1 ? 'Finish quiz' : 'Next question'} <ChevronRight size={16} /></button></div>
          </>}
      </section>
    </div>
  </div>
}

function QuestionBankPage({ chapter, openChapter, language }) {
  const [filter, setFilter] = useState('All')
  const [search, setSearch] = useState('')
  const [gravitationQuestions, setGravitationQuestions] = useState([])
  const [gravitationLoadStatus, setGravitationLoadStatus] = useState(chapter.id === 'gravitation' ? 'loading' : 'idle')
  const [gravitationLoadError, setGravitationLoadError] = useState('')
  const isGravitation = chapter.id === 'gravitation'

  useEffect(() => {
    if (!isGravitation) {
      setGravitationLoadStatus('idle')
      return
    }
    let active = true
    setGravitationLoadStatus('loading')
    setGravitationLoadError('')
    import('./gravitationQuestions')
      .then(module => {
        if (!active) return
        setGravitationQuestions(module.default)
        setGravitationLoadStatus('ready')
      })
      .catch(error => {
        console.error('Science X Gravitation question bank could not load', error)
        if (!active) return
        setGravitationLoadError(error.message)
        setGravitationLoadStatus('error')
      })
    return () => { active = false }
  }, [isGravitation])

  const englishOrMarathiQuestions = isGravitation
    ? gravitationQuestions
    : chapter.questions || []
  const questions = language === 'Hindi' && chapter.questionsHindi?.length
    ? chapter.questionsHindi
    : englishOrMarathiQuestions
  const query = search.trim().toLowerCase()
  const visibleQuestions = questions.filter(question =>
    (filter === 'All' || question.type === filter) &&
    (!query || `${question.section} ${question.question} ${question.answer}`.toLowerCase().includes(query))
  )

  return <div className="content question-bank">
    <PageHeading
      eyebrow="WORKED PRACTICE"
      title={`${localized(language, chapter.title, chapter.titleHindi)} ${language === 'Hindi' ? 'प्रश्न बैंक' : 'Question Bank'}`}
      text={language === 'Hindi'
        ? 'अध्याय की मुख्य अवधारणाओं पर चरणबद्ध उत्तर और व्याख्या।'
        : 'Original practice covering the chapter’s core ideas, with step-by-step answers and explanations.'}
    />
    {language === 'Hindi' && <p className="language-availability-note" role="status">This chapter’s worked question bank is currently available in English.</p>}
    {isGravitation && gravitationLoadStatus === 'loading' && <p role="status">Loading worked questions…</p>}
    {isGravitation && gravitationLoadStatus === 'error' && <p role="alert">Gravitation questions could not be loaded: {gravitationLoadError}</p>}
    {questions.length > 0 ? <>
      <div className="question-bank-tools">
        <label className="inline-search">
          <Search size={18} />
          <input
            aria-label="Search question bank"
            value={search}
            onChange={event => setSearch(event.target.value)}
            placeholder="Search questions and answers..."
          />
        </label>
        <div className="question-filters" aria-label="Filter questions">
          {['All', 'Concepts', 'Calculation', 'Project'].map(type => (
            <button key={type} className={filter === type ? 'active' : ''} onClick={() => setFilter(type)}>
              {type}
            </button>
          ))}
        </div>
        <span className="question-bank-count">{visibleQuestions.length} of {questions.length} questions</span>
      </div>
      <div className="question-bank-list">
        {visibleQuestions.map((question, index) => (
          <details className="bank-question" key={question.id || `${chapter.id}-${index}`}>
            <summary>
              <span className="bank-question-number">{String(index + 1).padStart(2, '0')}</span>
              <span className="bank-question-heading">
                <small>{question.practiceSet ? `Original Practice ${question.practiceSet} · ` : ''}{question.section} · {question.type}</small>
                <strong>{question.question}</strong>
              </span>
              <ChevronRight className="bank-question-chevron" size={18} />
            </summary>
            <div className="bank-solution">
              <h3>Worked solution</h3>
              <ol>{question.steps.map(step => <li key={step}>{step}</li>)}</ol>
              <div className="bank-answer"><b>Answer</b><p>{question.answer}</p></div>
              <p className="bank-explanation"><b>Why:</b> {question.explanation}</p>
            </div>
          </details>
        ))}
        {visibleQuestions.length === 0 && <p className="question-bank-empty">No questions match this search. Try another word or choose a different filter.</p>}
      </div>
    </> : isGravitation ? null : <section className="question-bank-coming">
      <h2>This chapter’s worked bank is coming next.</h2>
      <p>The first completed bank is for Gravitation. Choose it to practise its exercise topics with worked solutions.</p>
      <button className="primary" onClick={() => openChapter('gravitation')}>Open Gravitation <ChevronRight size={16} /></button>
    </section>}
  </div>
}

function SubjectQuestionBankPage({ subject }) {
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(0)
  const [answers, setAnswers] = useState({})
  const [materials, setMaterials] = useState([])
  const [loadStatus, setLoadStatus] = useState('loading')
  const [loadError, setLoadError] = useState('')
  const pageSize = 20
  const questions = useMemo(() => materials
    .flatMap(material => (material.payload.questions || []).map((question, index) => ({
      ...question,
      key: `${material.title}-${question.id ?? index}`,
      source: material.title,
    }))), [materials])
  const query = search.trim().toLocaleLowerCase()
  const filteredQuestions = useMemo(() => questions.filter(question =>
    `${question.category || ''} ${question.question} ${question.explanation || ''}`.toLocaleLowerCase().includes(query),
  ), [query, questions])
  const pageCount = Math.ceil(filteredQuestions.length / pageSize)
  const visibleQuestions = filteredQuestions.slice(page * pageSize, (page + 1) * pageSize)

  useEffect(() => {
    let active = true
    setLoadStatus('loading')
    setLoadError('')
    setPage(0)
    setAnswers({})
    loadLocalQuestionBankMaterials(subject.id)
      .then(questionBanks => {
        if (!active) return
        setMaterials(questionBanks)
        setLoadStatus('ready')
      })
      .catch(error => {
        console.error(`Science X ${subject.id} question bank could not load`, error)
        if (!active) return
        setLoadError(error.message)
        setLoadStatus('error')
      })
    return () => { active = false }
  }, [subject.id])

  function updateSearch(value) {
    setSearch(value)
    setPage(0)
  }

  return <div className="content question-bank">
    <PageHeading eyebrow="SUBJECT PRACTICE" title={`${subject.name} question bank`} text="Practice questions from locally available subject banks. Choose an option to check the answer and explanation." />
    <div className="question-bank-tools">
      <label className="inline-search">
        <Search size={18} />
        <input aria-label="Search subject question bank" value={search} onChange={event => updateSearch(event.target.value)} placeholder="Search questions…" />
      </label>
      <span className="question-bank-count">{loadStatus === 'ready' ? `${filteredQuestions.length} questions` : ''}</span>
    </div>
    {loadStatus === 'loading' && <p role="status">Loading subject question banks…</p>}
    {loadStatus === 'error' && <p role="alert">Question banks could not be loaded: {loadError}</p>}
    <div className="question-bank-list">
      {visibleQuestions.map((question, index) => {
        const selected = answers[question.key]
        const correct = selected === question.correctIndex
        return <article className="published-mcq-question" key={question.key}>
          <small className="subject-bank-source">{question.category || question.source} · {page * pageSize + index + 1}</small>
          <h4>{question.question}</h4>
          <div className="published-mcq-options">
            {question.options.map((option, optionIndex) => (
              <button
                type="button"
                key={`${question.key}-${optionIndex}`}
                disabled={selected !== undefined}
                className={selected !== undefined
                  ? optionIndex === question.correctIndex ? 'correct' : selected === optionIndex ? 'incorrect' : ''
                  : ''}
                aria-pressed={selected === optionIndex}
                onClick={() => setAnswers(current => ({ ...current, [question.key]: optionIndex }))}
              >{option}</button>
            ))}
          </div>
          {selected !== undefined && <p className={correct ? 'mcq-correct-answer' : 'mcq-incorrect-answer'}>
            {correct ? 'Correct!' : `Answer: ${question.options[question.correctIndex]}`}
            {question.explanation && <span> {question.explanation}</span>}
          </p>}
        </article>
      })}
      {loadStatus === 'ready' && !visibleQuestions.length && <p className="question-bank-empty">No questions match your search.</p>}
    </div>
    {pageCount > 1 && <div className="question-bank-pagination">
      <button className="secondary" type="button" disabled={page === 0} onClick={() => setPage(current => current - 1)}>Previous</button>
      <span>Page {page + 1} of {pageCount}</span>
      <button className="secondary" type="button" disabled={page + 1 >= pageCount} onClick={() => setPage(current => current + 1)}>Next</button>
    </div>}
  </div>
}

function readCommunityImage(file) {
  if (!file) return Promise.resolve(null)
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || !file.size || file.size > 2 * 1024 * 1024) {
    return Promise.reject(new Error('Choose a JPEG, PNG, or WebP image under 2 MB.'))
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('The image could not be read.'))
    reader.onload = () => {
      if (typeof reader.result !== 'string') {
        reject(new Error('The image could not be read.'))
        return
      }
      const separator = reader.result.indexOf(',')
      resolve({
        contentType: file.type,
        data: reader.result.slice(separator + 1),
        name: file.name,
      })
    }
    reader.readAsDataURL(file)
  })
}

function CommunityAnswerComposer({ onSubmit, busy }) {
  const [text, setText] = useState('')
  const [videoUrl, setVideoUrl] = useState('')
  const [image, setImage] = useState(null)
  const [error, setError] = useState('')
  async function submit(event) {
    event.preventDefault()
    setError('')
    try {
      await onSubmit({ text, videoUrl, image })
      setText('')
      setVideoUrl('')
      setImage(null)
    } catch (submitError) {
      setError(submitError.message)
    }
  }
  async function selectImage(event) {
    try {
      setImage(await readCommunityImage(event.target.files?.[0]))
      setError('')
    } catch (imageError) {
      setError(imageError.message)
    }
  }
  return <form className="community-compose community-answer-compose" onSubmit={submit}>
    <label>Solution text <textarea value={text} onChange={event => setText(event.target.value)} maxLength={5000} rows={3} placeholder="Explain the steps or key idea..." /></label>
    <label>Video solution link <input type="url" value={videoUrl} onChange={event => setVideoUrl(event.target.value)} maxLength={2048} placeholder="https://youtu.be/... (YouTube or Vimeo)" /></label>
    <label className="community-file-field">Solution image <input key={image?.name || 'empty'} type="file" accept="image/jpeg,image/png,image/webp" onChange={selectImage} /></label>
    {image && <div className="community-selected-file"><span>{image.name}</span><button type="button" className="secondary" onClick={() => setImage(null)}>Remove image</button></div>}
    {error && <p className="community-error" role="alert">{error}</p>}
    <button className="primary" type="submit" disabled={busy || (!text.trim() && !videoUrl.trim() && !image)}>
      {busy ? 'Posting solution…' : 'Post solution'} <Send size={15} />
    </button>
  </form>
}

function CommunityQuestionCard({ question, account, canModerate, verifiedBank, onAnswer, onVerify, onDelete, busyAnswerId }) {
  const [showAnswerForm, setShowAnswerForm] = useState(false)
  const isOwner = account.id === question.authorId
  const canDeleteQuestion = isOwner || canModerate
  return <article className="community-question-card">
    <div className="community-question-meta">
      <span className="community-subject-pill">{question.subjectName}</span>
      <span>Asked by {question.authorName} ({question.authorRole}) · {new Date(question.createdAt).toLocaleString()}</span>
      {question.verified
        ? <span className="community-verified">Verified by {question.verifiedByName || 'educator'}</span>
        : <span className="community-pending">Not yet verified</span>}
      {canDeleteQuestion && <button className="community-delete" type="button" onClick={() => onDelete('question', question.id)}>Remove</button>}
    </div>
    <div className="community-question-body">
      {question.text ? <p>{question.text}</p> : <p className="community-image-caption">Question shared as an image</p>}
      {question.imageUrl && <img className="community-attachment" src={question.imageUrl} alt={`Question attachment shared by ${question.authorName}`} loading="lazy" />}
    </div>
    <div className="community-answers">
      <h3>{verifiedBank ? 'Verified solution' : `Solutions (${question.answers.length})`}</h3>
      {question.answers.map(answer => {
        const canDeleteAnswer = account.id === answer.authorId || canModerate
        return <article className="community-answer" key={answer.id}>
          <div className="community-answer-meta">
            <b>{answer.authorName}</b><span>{answer.authorRole}</span>
            <time dateTime={new Date(answer.createdAt).toISOString()}>{new Date(answer.createdAt).toLocaleString()}</time>
            {answer.verified
              ? <span className="community-verified">Verified by {answer.verifiedByName || 'educator'}</span>
              : <span className="community-pending">Unverified solution</span>}
            {canDeleteAnswer && <button className="community-delete" type="button" onClick={() => onDelete('answer', answer.id)}>Remove</button>}
          </div>
          {answer.text && <p>{answer.text}</p>}
          {answer.imageUrl && <img className="community-attachment" src={answer.imageUrl} alt={`Solution image shared by ${answer.authorName}`} loading="lazy" />}
          {answer.videoUrl && <a className="community-video-link" href={answer.videoUrl} target="_blank" rel="noopener noreferrer">Watch video solution <ChevronRight size={15} /></a>}
          {canModerate && !answer.verified && <button className="secondary community-verify" type="button" onClick={() => onVerify(answer.id)}>Verify question and solution for bank</button>}
        </article>
      })}
      {!verifiedBank && <div className="community-answer-actions">
        <button className="secondary" type="button" onClick={() => setShowAnswerForm(value => !value)}>
          {showAnswerForm ? 'Cancel solution' : 'Share a solution'}
        </button>
      </div>}
      {showAnswerForm && !verifiedBank && <CommunityAnswerComposer
        onSubmit={details => onAnswer(question.id, details)}
        busy={busyAnswerId === question.id}
      />}
    </div>
  </article>
}

function CommunityPage({ account }) {
  const [tab, setTab] = useState('questions')
  const [questions, setQuestions] = useState([])
  const [verifiedQuestions, setVerifiedQuestions] = useState([])
  const [loadingByTab, setLoadingByTab] = useState({ questions: true, bank: false })
  const [loadingMoreByTab, setLoadingMoreByTab] = useState({ questions: false, bank: false })
  const [pageByTab, setPageByTab] = useState({ questions: 1, bank: 1 })
  const [hasMoreByTab, setHasMoreByTab] = useState({ questions: false, bank: false })
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [loadErrors, setLoadErrors] = useState({ questions: '', bank: '' })
  const [notice, setNotice] = useState('')
  const [search, setSearch] = useState('')
  const [subjectFilter, setSubjectFilter] = useState('all')
  const [questionSubject, setQuestionSubject] = useState('science1')
  const [questionText, setQuestionText] = useState('')
  const [questionImage, setQuestionImage] = useState(null)
  const [questionImageError, setQuestionImageError] = useState('')
  const canModerate = ['teacher', 'admin'].includes(account.role)
  const loadVersions = useRef({ questions: 0, bank: 0 })

  const load = useCallback(async (target, requestedPage = 1, append = false) => {
    const requestVersion = ++loadVersions.current[target]
    if (append) {
      setLoadingMoreByTab(current => ({ ...current, [target]: true }))
    } else {
      setLoadingByTab(current => ({ ...current, [target]: true }))
      setLoadingMoreByTab(current => ({ ...current, [target]: false }))
    }
    setLoadErrors(current => ({ ...current, [target]: '' }))
    try {
      const view = target === 'bank' ? '&view=bank' : ''
      const response = await fetch(`/api/course-content?action=community${view}&page=${requestedPage}`, { credentials: 'same-origin' })
      const result = await readApiJson(response)
      if (!response.ok) throw new Error(result.error || 'Could not load community questions.')
      if (requestVersion !== loadVersions.current[target]) return
      const update = target === 'bank' ? setVerifiedQuestions : setQuestions
      update(current => append ? [...current, ...(result.questions || []).filter(question => !current.some(item => item.id === question.id))] : result.questions || [])
      setPageByTab(current => ({ ...current, [target]: requestedPage }))
      setHasMoreByTab(current => ({ ...current, [target]: Boolean(result.hasMore) }))
    } catch (loadError) {
      if (requestVersion === loadVersions.current[target]) {
        setLoadErrors(current => ({ ...current, [target]: loadError.message }))
      }
    } finally {
      if (requestVersion === loadVersions.current[target]) {
        if (append) setLoadingMoreByTab(current => ({ ...current, [target]: false }))
        else setLoadingByTab(current => ({ ...current, [target]: false }))
      }
    }
  }, [])

  useEffect(() => {
    setPageByTab(current => ({ ...current, [tab]: 1 }))
    setHasMoreByTab(current => ({ ...current, [tab]: false }))
    void load(tab, 1)
  }, [load, tab])

  async function postQuestion(event) {
    event.preventDefault()
    setBusy('question')
    setError('')
    setNotice('')
    try {
      const response = await fetch('/api/course-content?action=community', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'question',
          subjectId: questionSubject,
          text: questionText,
          image: questionImage ? { contentType: questionImage.contentType, data: questionImage.data } : null,
        }),
      })
      const result = await readApiJson(response)
      if (!response.ok) throw new Error(result.error || 'Could not post your question.')
      setQuestionText('')
      setQuestionImage(null)
      setNotice('Your question is live. Everyone has been notified. A teacher or administrator must verify a solution before it enters the Question Bank.')
      await load('questions', 1)
    } catch (postError) {
      setError(postError.message)
    } finally {
      setBusy('')
    }
  }

  async function postAnswer(questionId, details) {
    setBusy(questionId)
    setError('')
    setNotice('')
    try {
      const response = await fetch('/api/course-content?action=community', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'answer',
          questionId,
          text: details.text,
          videoUrl: details.videoUrl,
          image: details.image ? { contentType: details.image.contentType, data: details.image.data } : null,
        }),
      })
      const result = await readApiJson(response)
      if (!response.ok) throw new Error(result.error || 'Could not post your solution.')
      setNotice('Solution posted. A teacher or administrator can verify it for the Question Bank.')
      await load('questions', 1)
    } finally {
      setBusy('')
    }
  }

  async function verifyAnswer(answerId) {
    setBusy(answerId)
    setError('')
    setNotice('')
    try {
      const response = await fetch('/api/course-content?action=community', {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ answerId }),
      })
      const result = await readApiJson(response)
      if (!response.ok) throw new Error(result.error || 'Could not verify this solution.')
      setNotice('Question and solution verified and added to the all-subject Question Bank.')
      await load(tab, 1)
    } catch (verifyError) {
      setError(verifyError.message)
    } finally {
      setBusy('')
    }
  }

  async function removeItem(kind, id) {
    if (!window.confirm(`Remove this ${kind} and its attached content?`)) return
    setBusy(id)
    setError('')
    try {
      const response = await fetch('/api/course-content?action=community', {
        method: 'DELETE',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, id }),
      })
      const result = await readApiJson(response)
      if (!response.ok) throw new Error(result.error || `Could not remove this ${kind}.`)
      setNotice(`${kind === 'question' ? 'Question and its solutions' : 'Solution'} removed.`)
      await load(tab, 1)
    } catch (removeError) {
      setError(removeError.message)
    } finally {
      setBusy('')
    }
  }

  async function selectQuestionImage(event) {
    try {
      setQuestionImage(await readCommunityImage(event.target.files?.[0]))
      setQuestionImageError('')
    } catch (imageError) {
      setQuestionImageError(imageError.message)
    }
  }

  const source = tab === 'bank' ? verifiedQuestions : questions
  const loading = loadingByTab[tab]
  const loadingMore = loadingMoreByTab[tab]
  const hasMore = hasMoreByTab[tab]
  const page = pageByTab[tab]
  const query = search.trim().toLowerCase()
  const visibleQuestions = source.filter(question =>
    (subjectFilter === 'all' || question.subjectId === subjectFilter) &&
    (!query || `${question.subjectName} ${question.text} ${question.answers.map(answer => answer.text).join(' ')}`.toLowerCase().includes(query))
  )

  return <div className="content community-page">
    <PageHeading eyebrow="LEARN TOGETHER" title="Community Q&A" text="Ask questions across subjects and learn from other students and educators." />
    <div className="community-tabs" role="group" aria-label="Community sections">
      <button type="button" aria-pressed={tab === 'questions'} className={tab === 'questions' ? 'active' : ''} onClick={() => setTab('questions')}>Questions & solutions</button>
      <button type="button" aria-pressed={tab === 'bank'} className={tab === 'bank' ? 'active' : ''} onClick={() => setTab('bank')}>Verified all-subject bank</button>
    </div>
    {notice && <p className="community-notice" role="status">{notice}</p>}
    {(error || loadErrors[tab]) && <p className="community-error" role="alert">{error || loadErrors[tab]}</p>}
    {tab === 'questions' && <section className="panel community-question-form">
      <div><span className="eyebrow">ASK THE COMMUNITY</span><h2>Post a question</h2><p>Questions appear immediately. Use text, an image, or both. Please don’t include personal or sensitive information.</p></div>
      <form className="community-compose" onSubmit={postQuestion}>
        <label>Subject
          <select value={questionSubject} onChange={event => setQuestionSubject(event.target.value)}>
            {subjects.map(subject => <option key={subject.id} value={subject.id}>{subject.name}</option>)}
          </select>
        </label>
        <label>Your question
          <textarea value={questionText} onChange={event => setQuestionText(event.target.value)} maxLength={3000} rows={4} required={!questionImage} placeholder="Describe what you’re trying to understand..." />
        </label>
        <label className="community-file-field">Question image
          <input key={questionImage?.name || 'empty'} type="file" accept="image/jpeg,image/png,image/webp" onChange={selectQuestionImage} />
          <small>JPEG, PNG or WebP · up to 2 MB</small>
        </label>
        {questionImage && <div className="community-selected-file"><span>{questionImage.name}</span><button type="button" className="secondary" onClick={() => setQuestionImage(null)}>Remove image</button></div>}
        {questionImageError && <p className="community-error" role="alert">{questionImageError}</p>}
        <button className="primary" type="submit" disabled={busy === 'question' || (!questionText.trim() && !questionImage)}>
          {busy === 'question' ? 'Posting…' : 'Post question and notify everyone'} <Send size={15} />
        </button>
      </form>
    </section>}
    <div className="community-tools">
      <label>Filter by subject
        <select value={subjectFilter} onChange={event => setSubjectFilter(event.target.value)}>
          <option value="all">All subjects</option>
          {subjects.map(subject => <option key={subject.id} value={subject.id}>{subject.name}</option>)}
        </select>
      </label>
      <label>Search questions and solutions
        <input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search..." />
      </label>
    </div>
    {loading && <p className="community-empty" role="status">Loading questions…</p>}
    {!loading && visibleQuestions.length > 0 && <div className="community-list">
      {visibleQuestions.map(question => <CommunityQuestionCard
        key={question.id}
        question={question}
        account={account}
        canModerate={canModerate}
        verifiedBank={tab === 'bank'}
        onAnswer={postAnswer}
        onVerify={verifyAnswer}
        onDelete={removeItem}
        busyAnswerId={busy}
      />)}
    </div>}
    {!loading && hasMore && <button className="secondary community-load-more" type="button" disabled={loadingMore} onClick={() => void load(tab, page + 1, true)}>
      {loadingMore ? 'Loading more…' : 'Load more'}
    </button>}
    {!loading && !visibleQuestions.length && <p className="community-empty">
      {tab === 'bank' ? 'No verified solutions yet. Educators can verify community solutions to add them here.' : 'No questions match this filter yet. Be the first to ask.'}
    </p>}
  </div>
}

function RevisionPage({ chapters, openChapter, language, setLanguage }) {
  const hasHindiNotes = chapters.some(chapter => chapter.objectivesHindi?.length)
  const marathiRevision = chapters.some(chapter => chapter.id?.startsWith('marathi-'))
  return <div className="content">
    <PageHeading
      eyebrow={language === 'Hindi' ? 'त्वरित पुनरावृत्ति' : 'QUICK REVISION'}
      title={language === 'Hindi' ? 'पुनरावृत्ति नोट्स' : 'Revision Notes'}
      text={language === 'Hindi' ? 'सभी अध्यायों के मुख्य उद्देश्यों को दोहराएँ।' : 'Review the key objectives for all ten chapters.'}
    />
    <label className="science2-quiz-language">
      <Languages size={16} />
      <span>{language === 'Hindi' ? 'पुनरावृत्ति की भाषा' : 'Revision language'}</span>
      <select value={language} onChange={event => setLanguage(event.target.value)} aria-label="Revision language">
        <option>{marathiRevision ? 'Marathi' : 'English'}</option>
        <option>Hindi</option>
      </select>
    </label>
    {language === 'Hindi' && !hasHindiNotes && <p className="language-availability-note" role="status">Hindi revision notes are not available for this subject yet.</p>}
    <div className="revision-grid">
      {chapters.map(c => <article key={c.id} className="revision-card">
        <span style={{ color: c.accent }}>{language === 'Hindi' ? 'अध्याय' : 'CHAPTER'} {String(c.number).padStart(2, '0')}</span>
        <h3>{language === 'Hindi' ? c.titleHindi || c.title : c.title}</h3>
        <ul>{(language === 'Hindi' ? c.objectivesHindi || c.objectives : c.objectives).slice(0, 3).map(o => <li key={o}><Check size={14} /> {o}</li>)}</ul>
        <button onClick={() => openChapter(c.id)}>{language === 'Hindi' ? 'अध्याय खोलें' : 'Open revision'} <ChevronRight size={15} /></button>
      </article>)}
    </div>
  </div>
}

export default App
