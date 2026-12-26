import { useCallback, useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'

const GOOGLE_FORM_URL = 'https://docs.google.com/forms/d/e/1FAIpQLSeis-9Y4kXO_kXgxJQT8NSVuCZj2xCScutSfyO8Y9b-Sn3LeQ/viewform?storage_access_granted=true&embedded=true'
const GOOGLE_FORM_EDIT_URL = 'https://docs.google.com/forms/d/1ClXpyLw15VGacqEoZd8_trYzK6jbh2VIkXRwuLdtj6Q/edit'

async function requestJson(url) {
  const response = await fetch(url, { credentials: 'same-origin' })
  let result
  try {
    result = await response.json()
  } catch {
    throw new Error(`The server returned an invalid response (${response.status}).`)
  }
  if (!response.ok) throw new Error(result.error || 'The request could not be completed.')
  return result
}

function formatDate(value) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString()
}

function HomeworkPage({ account }) {
  const isStudent = account.role === 'student'
  const isAdmin = account.role === 'admin'
  const [submissions, setSubmissions] = useState([])
  const [loading, setLoading] = useState(!isStudent)
  const [error, setError] = useState('')

  const loadPreviousSubmissions = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const result = await requestJson('/api/course-content?action=homework')
      setSubmissions(result.submissions || [])
    } catch (loadError) {
      setError(loadError.message)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!isStudent) void loadPreviousSubmissions()
  }, [isStudent, loadPreviousSubmissions])

  return <div className="content homework-page">
    <header className="test-page-heading">
      <div>
        <span className="eyebrow">STUDENT WORK</span>
        <h1>Homework</h1>
        <p>{isStudent
          ? 'Complete the embedded form to submit your homework.'
          : 'Homework is collected through the embedded Google Form. Form responses are managed in Google Forms.'}</p>
      </div>
      {!isStudent && <button className="secondary" type="button" onClick={() => void loadPreviousSubmissions()} disabled={loading}>
        <RefreshCw size={15} />{loading ? 'Refreshing…' : 'Refresh previous uploads'}
      </button>}
    </header>
    {error && <p className="admin-error" role="alert">{error}</p>}
    {isStudent
      ? <section className="panel homework-form-panel">
        <p className="admin-help">Your response and uploaded files are stored by Google Forms. If the form asks, sign in to a Google account to upload a file.</p>
        <iframe
          className="homework-google-form"
          src={GOOGLE_FORM_URL}
          title="Student homework submission form"
          width="100%"
          height="1500"
          loading="lazy"
        />
      </section>
      : <section className="panel homework-form-info">
        <p>New form submissions and uploaded files are stored in the Google Form’s Responses tab and its linked Drive folder. They do not appear in the older in-app Drive upload list below.</p>
        {isAdmin && <a className="secondary" href={GOOGLE_FORM_EDIT_URL} target="_blank" rel="noreferrer">Open Google Form settings</a>}
      </section>}
    {!isStudent && <section className="homework-submissions">
      <h2>Previous in-app Drive uploads</h2>
      {loading && <p className="admin-help" role="status">Loading previous uploads…</p>}
      {!loading && submissions.length === 0 && <p className="admin-empty">No previous in-app Drive uploads were found.</p>}
      {submissions.map(submission => <article className="panel homework-submission-row" key={submission.id}>
        <div>
          <strong>{submission.studentName}</strong>
          <span>{submission.documentType} · {formatDate(submission.submittedAt)}</span>
          <small>{submission.fileName}</small>
        </div>
        {submission.driveUrl && <a className="secondary" href={submission.driveUrl} target="_blank" rel="noreferrer">Open in Drive</a>}
      </article>)}
    </section>}
  </div>
}

export default HomeworkPage
