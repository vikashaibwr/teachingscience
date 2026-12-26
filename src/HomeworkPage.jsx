import { useCallback, useEffect, useRef, useState } from 'react'
import { FileUp, RefreshCw } from 'lucide-react'

async function requestJson(url, options = {}) {
  const response = await fetch(url, { credentials: 'same-origin', ...options })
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

function readImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result !== 'string') {
        reject(new Error('The image could not be read.'))
        return
      }
      const separator = reader.result.indexOf(',')
      if (separator < 0) {
        reject(new Error('The image data is invalid.'))
        return
      }
      resolve(reader.result.slice(separator + 1))
    }
    reader.onerror = () => reject(new Error('The image could not be read.'))
    reader.readAsDataURL(file)
  })
}

function HomeworkPage({ account }) {
  const isStudent = account.role === 'student'
  const [studentName, setStudentName] = useState(account.name || '')
  const [documentType, setDocumentType] = useState('Homework')
  const [file, setFile] = useState(null)
  const [submissions, setSubmissions] = useState([])
  const [homeworkEnabled, setHomeworkEnabled] = useState(false)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const fileInputRef = useRef(null)

  const loadSubmissions = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const result = await requestJson('/api/course-content?action=homework')
      setSubmissions(result.submissions || [])
      setHomeworkEnabled(Boolean(result.driveConfigured))
    } catch (loadError) {
      setError(loadError.message)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void loadSubmissions() }, [loadSubmissions])

  function chooseFile(event) {
    const selected = event.target.files?.[0] || null
    setError('')
    setNotice('')
    if (!selected) {
      setFile(null)
      return
    }
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(selected.type)) {
      setFile(null)
      setError('Choose a JPEG, PNG, or WebP image.')
      event.target.value = ''
      return
    }
    if (selected.size > 3 * 1024 * 1024) {
      setFile(null)
      setError('The image must be 3 MB or smaller.')
      event.target.value = ''
      return
    }
    setFile(selected)
  }

  async function submitHomework(event) {
    event.preventDefault()
    if (!file) {
      setError('Choose an image of your homework.')
      return
    }
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const data = await readImage(file)
      const result = await requestJson('/api/course-content?action=homework', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          studentName,
          documentType,
          contentType: file.type,
          data,
        }),
      })
      setNotice(`Homework saved as ${result.submission.fileName}.`)
      setFile(null)
      if (fileInputRef.current) fileInputRef.current.value = ''
      setStudentName(account.name || '')
      await loadSubmissions()
    } catch (submitError) {
      setError(submitError.message)
    } finally {
      setBusy(false)
    }
  }

  return <div className="content homework-page">
    <header className="test-page-heading">
      <div>
        <span className="eyebrow">STUDENT WORK</span>
        <h1>Homework</h1>
        <p>{isStudent
          ? 'Upload a clear image of your homework. Your submission is saved privately in the school Drive.'
          : 'Review homework images submitted by Standard X students.'}</p>
      </div>
      <button className="secondary" type="button" onClick={() => void loadSubmissions()} disabled={loading}>
        <RefreshCw size={15} />{loading ? 'Refreshing…' : 'Refresh'}
      </button>
    </header>
    {notice && <p className="admin-message" role="status">{notice}</p>}
    {error && <p className="admin-error" role="alert">{error}</p>}
    {isStudent && <section className="panel homework-upload-panel">
      <div><span className="eyebrow">NEW SUBMISSION</span><h2>Save homework</h2></div>
      {!homeworkEnabled && !loading && <p className="admin-help">Google Drive homework storage is not configured yet. Ask an administrator to configure the private Drive connection.</p>}
      <form className="homework-upload-form" onSubmit={submitHomework}>
        <label>Student name
          <input value={studentName} onChange={event => setStudentName(event.target.value)} required maxLength={100} />
        </label>
        <label>Document type
          <select value={documentType} onChange={event => setDocumentType(event.target.value)}>
            <option>Homework</option>
            <option>Assignment</option>
            <option>Project</option>
            <option>Other</option>
          </select>
        </label>
        <label>Homework image
          <input ref={fileInputRef} type="file" accept="image/jpeg,image/png,image/webp" onChange={chooseFile} required />
          <small>JPEG, PNG, or WebP · up to 3 MB</small>
        </label>
        <button className="primary" type="submit" disabled={!homeworkEnabled || busy || !studentName.trim() || !file}>
          <FileUp size={16} />{busy ? 'Saving…' : 'Upload homework'}
        </button>
      </form>
    </section>}
    <section className="homework-submissions">
      <h2>{isStudent ? 'My submissions' : 'Student submissions'}</h2>
      {loading && <p className="admin-help" role="status">Loading submissions…</p>}
      {!loading && submissions.length === 0 && <p className="admin-empty">No homework images have been submitted yet.</p>}
      {submissions.map(submission => <article className="panel homework-submission-row" key={submission.id}>
        <div>
          <strong>{submission.studentName}</strong>
          <span>{submission.documentType} · {formatDate(submission.submittedAt)}</span>
          <small>{submission.fileName}</small>
        </div>
        {submission.driveUrl && <a className="secondary" href={submission.driveUrl} target="_blank" rel="noreferrer">Open in Drive</a>}
      </article>)}
    </section>
  </div>
}

export default HomeworkPage
