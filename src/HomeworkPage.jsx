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
  const isAdmin = account.role === 'admin'
  const [studentName, setStudentName] = useState(account.name || '')
  const [destinationId, setDestinationId] = useState('')
  const [destinations, setDestinations] = useState([])
  const [destinationName, setDestinationName] = useState('')
  const [folderUrl, setFolderUrl] = useState('')
  const [file, setFile] = useState(null)
  const [submissions, setSubmissions] = useState([])
  const [homeworkEnabled, setHomeworkEnabled] = useState(false)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [destinationBusy, setDestinationBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const fileInputRef = useRef(null)

  const loadSubmissions = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const result = await requestJson('/api/course-content?action=homework')
      setSubmissions(result.submissions || [])
      setDestinations(result.destinations || [])
      setDestinationId(current => current || result.destinations?.[0]?.id || '')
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
          destinationId,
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

  async function addDestination(event) {
    event.preventDefault()
    setDestinationBusy(true)
    setError('')
    setNotice('')
    try {
      const result = await requestJson('/api/course-content?action=homework&operation=destinations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: destinationName, folderUrl }),
      })
      setNotice(`${result.destination.name} was added to the homework destinations.`)
      setDestinationName('')
      setFolderUrl('')
      await loadSubmissions()
    } catch (addError) {
      setError(addError.message)
    } finally {
      setDestinationBusy(false)
    }
  }

  async function removeDestination(destination) {
    setDestinationBusy(true)
    setError('')
    setNotice('')
    try {
      await requestJson('/api/course-content?action=homework&operation=destinations', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ destinationId: destination.id }),
      })
      setNotice(`${destination.name} was removed from the homework destinations. The Drive folder and existing submissions were not deleted.`)
      setDestinationId(current => current === destination.id ? '' : current)
      await loadSubmissions()
    } catch (removeError) {
      setError(removeError.message)
    } finally {
      setDestinationBusy(false)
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
    {isAdmin && <section className="panel homework-destination-panel">
      <div>
        <span className="eyebrow">HOMEWORK SETTINGS</span>
        <h2>Drive destinations</h2>
        <p>Add another existing folder from a Shared Drive the service account can access.</p>
      </div>
      {!homeworkEnabled && !loading && <p className="admin-help">Configure the private Drive connection before adding destinations.</p>}
      <form className="homework-destination-form" onSubmit={addDestination}>
        <label>Student-facing destination name
          <input value={destinationName} onChange={event => setDestinationName(event.target.value)} maxLength={100} required />
        </label>
        <label>Shared Drive folder URL or ID
          <input value={folderUrl} onChange={event => setFolderUrl(event.target.value)} placeholder="https://drive.google.com/drive/folders/…" required />
        </label>
        <button className="primary" type="submit"
          disabled={!homeworkEnabled || destinationBusy || !destinationName.trim() || !folderUrl.trim()}>
          {destinationBusy ? 'Saving…' : 'Add destination'}
        </button>
      </form>
      <div className="homework-destination-list">
        {destinations.map(destination => <div key={destination.id}>
          <span>{destination.name}{destination.isDefault ? ' · default folder' : ''}</span>
          {!destination.isDefault && <button className="secondary" type="button" disabled={destinationBusy}
            onClick={() => void removeDestination(destination)}>Remove</button>}
        </div>)}
      </div>
    </section>}
    {isStudent && <section className="panel homework-upload-panel">
      <div><span className="eyebrow">NEW SUBMISSION</span><h2>Save homework</h2></div>
      {!homeworkEnabled && !loading && <p className="admin-help">Google Drive homework storage is not configured yet. Ask an administrator to configure the private Drive connection.</p>}
      <form className="homework-upload-form" onSubmit={submitHomework}>
        <label>Student name
          <input value={studentName} onChange={event => setStudentName(event.target.value)} required maxLength={100} />
        </label>
        <label>Homework destination
          <select value={destinationId} onChange={event => setDestinationId(event.target.value)} required>
            {destinations.map(destination => <option key={destination.id} value={destination.id}>{destination.name}</option>)}
          </select>
        </label>
        <label>Homework image
          <input ref={fileInputRef} type="file" accept="image/jpeg,image/png,image/webp" onChange={chooseFile} required />
          <small>JPEG, PNG, or WebP · up to 3 MB</small>
        </label>
        <button className="primary" type="submit" disabled={!homeworkEnabled || busy || !studentName.trim() || !destinationId || !file}>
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
