import { useCallback, useEffect, useRef, useState } from 'react'
import { Camera, Check, ClipboardList, Play, Timer } from 'lucide-react'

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

function formatLocalDateTime(value) {
  const localTime = new Date(value.getTime() - value.getTimezoneOffset() * 60_000)
  return localTime.toISOString().slice(0, 16)
}

function TestPage({ account }) {
  const canManage = account.role === 'teacher' || account.role === 'admin'
  const [tab, setTab] = useState(canManage ? 'manage' : 'available')
  const [exams, setExams] = useState([])
  const [results, setResults] = useState([])
  const [availableSubjects, setAvailableSubjects] = useState([])
  const [recordingConfigured, setRecordingConfigured] = useState(false)
  const [activeExam, setActiveExam] = useState(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [subjectId, setSubjectId] = useState('')
  const [title, setTitle] = useState('')
  const [questionCount, setQuestionCount] = useState(15)
  const [timerMode, setTimerMode] = useState('per-question')
  const [timeLimitSeconds, setTimeLimitSeconds] = useState(60)
  const [questionsJson, setQuestionsJson] = useState('')
  const [startsAtLocal, setStartsAtLocal] = useState('')
  const [now, setNow] = useState(Date.now())
  const selectedSubject = availableSubjects.find(subject => subject.id === subjectId)

  const loadDashboard = useCallback(async (quiet = false) => {
    if (!quiet) {
      setLoading(true)
      setError('')
    }
    try {
      const result = await requestJson('/api/course-content?action=exams')
      setExams(result.exams || [])
      setResults(result.results || [])
      setAvailableSubjects(result.subjects || [])
      setRecordingConfigured(Boolean(result.recordingConfigured))
      setSubjectId(current => current || result.subjects?.find(subject => subject.hasQuestions)?.id || result.subjects?.[0]?.id || '')
    } catch (loadError) {
      setError(loadError.message)
    } finally {
      if (!quiet) setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadDashboard()
    const timer = window.setInterval(() => {
      setNow(Date.now())
      void loadDashboard(true)
    }, 30_000)
    return () => window.clearInterval(timer)
  }, [loadDashboard])

  async function createExam(event) {
    event.preventDefault()
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const result = await requestJson('/api/course-content?action=exams&operation=create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subjectId,
          title,
          questionCount: Number(questionCount),
          timerMode,
          timeLimitSeconds: Number(timeLimitSeconds),
          questionsJson,
          startsAt: startsAtLocal ? new Date(startsAtLocal).toISOString() : null,
        }),
      })
      setNotice(result.exam.startsAt
        ? `${result.exam.title} is scheduled for ${formatDate(result.exam.startsAt)}. Students and teachers have been notified.`
        : `${result.exam.title} is available now. Students and teachers have been notified.`)
      setTitle('')
      setQuestionCount(15)
      setQuestionsJson('')
      setStartsAtLocal('')
      setTab('manage')
      await loadDashboard()
    } catch (createError) {
      setError(createError.message)
    } finally {
      setBusy(false)
    }
  }

  if (activeExam) {
    return <ExamRunner
      exam={activeExam}
      recordingConfigured={recordingConfigured}
      onBack={() => setActiveExam(null)}
      onComplete={async () => {
        setTab('results')
        await loadDashboard()
      }}
    />
  }

  return <div className="content test-page">
    <header className="test-page-heading">
      <div>
        <span className="eyebrow">STANDARD X ASSESSMENTS</span>
        <h1>Test</h1>
        <p>{canManage
          ? 'Create subject tests and review the results for tests you manage.'
          : 'Take a subject test and review your saved results.'}</p>
      </div>
      <button className="secondary" type="button" onClick={() => void loadDashboard()} disabled={loading}>
        {loading ? 'Refreshing…' : 'Refresh'}
      </button>
    </header>
    <nav className="test-tabs" aria-label="Test sections">
      {(canManage
        ? [['manage', 'Manage tests', ClipboardList], ['results', 'Results', Check]]
        : [['available', 'Available tests', Play], ['results', 'My results', Check]]
      ).map(([id, label, Icon]) => <button
        type="button"
        key={id}
        className={tab === id ? 'active' : ''}
        onClick={() => setTab(id)}
      ><Icon size={16} />{label}</button>)}
    </nav>
    {notice && <p className="admin-message" role="status">{notice}</p>}
    {error && <p className="admin-error" role="alert">{error}</p>}
    {loading && <p className="admin-help" role="status">Loading tests…</p>}
    {!loading && canManage && tab === 'manage' && <>
      <section className="panel test-create-panel">
        <div><span className="eyebrow">CREATE AN EXAM</span><h2>Generate a subject test</h2></div>
        <form className="test-create-form" onSubmit={createExam}>
            <label>Subject
              <select value={subjectId} onChange={event => setSubjectId(event.target.value)} required>
                {availableSubjects.map(subject => <option key={subject.id} value={subject.id}>
                  {subject.name}{subject.hasQuestions ? '' : ' (custom JSON required)'}
                </option>)}
              </select>
            </label>
            <label>Test title
              <input value={title} onChange={event => setTitle(event.target.value)} maxLength={160} placeholder="Optional; defaults to subject test" />
            </label>
            <label>Question count
              <input type="number" min="1" max="100" step="1" value={questionCount}
                onChange={event => setQuestionCount(event.target.value === '' ? '' : Number(event.target.value))} required />
            </label>
            <label>Timer mode
              <select value={timerMode} onChange={event => setTimerMode(event.target.value)}>
                <option value="per-question">Time for each question</option>
                <option value="total-test">One total test time</option>
                <option value="none">No timer</option>
              </select>
            </label>
            {timerMode !== 'none' && <label>{timerMode === 'total-test' ? 'Total time (seconds)' : 'Seconds per question'}
              <input type="number" min="1" max="3600" step="1" value={timeLimitSeconds}
                onChange={event => setTimeLimitSeconds(event.target.value === '' ? '' : Number(event.target.value))} required />
            </label>}
            <label className="test-question-json-field">Custom questions JSON (optional)
              <textarea
                value={questionsJson}
                onChange={event => setQuestionsJson(event.target.value)}
                maxLength={65_000}
                rows={8}
                placeholder={'{\n  "questions": [\n    {\n      "question": "Example question?",\n      "options": ["Option A", "Option B", "Option C", "Option D"],\n      "correctIndex": 0,\n      "explanation": "Optional explanation."\n    }\n  ]\n}'}
                required={!selectedSubject?.hasQuestions}
              />
              <small>{selectedSubject?.hasQuestions
                ? 'Paste JSON to use custom questions for this exam only; leave blank to draw randomly from saved questions.'
                : 'This subject has no saved questions yet. Paste a JSON object with a questions array to create this exam.'}</small>
            </label>
            <label>Scheduled start (optional)
              <input
                type="datetime-local"
                value={startsAtLocal}
                min={formatLocalDateTime(new Date(now))}
                onChange={event => setStartsAtLocal(event.target.value)}
              />
              <small>Leave blank to publish immediately. Scheduled tests open automatically at this local date and time.</small>
            </label>
            <button className="primary" type="submit"
              disabled={busy || !subjectId || !Number.isInteger(Number(questionCount)) ||
                Number(questionCount) < 1 || Number(questionCount) > 100 ||
                (!selectedSubject?.hasQuestions && !questionsJson.trim()) ||
                (startsAtLocal && new Date(startsAtLocal).getTime() <= now) ||
                (timerMode !== 'none' && (!Number.isInteger(Number(timeLimitSeconds)) ||
                  Number(timeLimitSeconds) < 1 || Number(timeLimitSeconds) > 3600))}>
              {busy ? 'Generating…' : 'Generate and publish'}
            </button>
        </form>
        <p className="admin-help">Every subject is available. Tests can draw randomly from saved questions or use the exam-specific JSON you provide. Scheduled exams are hidden from students until their start time; notifications are sent when scheduled and when they open.</p>
      </section>
      <section className="test-list">
        <h2>Tests you manage</h2>
        {exams.length
          ? exams.map(exam => <ExamCard key={exam.id} exam={exam} />)
          : <p className="admin-empty">No tests have been generated yet.</p>}
      </section>
    </>}
    {!loading && !canManage && tab === 'available' && <section className="test-list">
      <h2>Available tests</h2>
      {exams.length
        ? exams.map(exam => <ExamCard key={exam.id} exam={exam} action={
          <button className="primary" type="button"
            disabled={exam.startsAt && new Date(exam.startsAt).getTime() > now}
            onClick={() => setActiveExam(exam)}>
            {exam.startsAt && new Date(exam.startsAt).getTime() > now ? 'Starts later' : 'Start test'}
          </button>
        } />)
        : <p className="admin-empty">There are no published tests yet. Check again later.</p>}
    </section>}
    {!loading && tab === 'results' && <section className="test-list">
      <h2>{canManage ? 'Student results' : 'My results'}</h2>
      {results.length
        ? results.map(result => <article className="panel test-result-row" key={result.id}>
          <div className="test-result-summary">
            <strong>{result.title}</strong>
            <span>{result.subjectName}{canManage ? ` · ${result.studentName}` : ''}</span>
            <small>{formatDate(result.submittedAt)}{result.timedOut ? ' · Time expired' : ''}</small>
          </div>
          <b className="test-result-score">{result.score} / {result.total}</b>
          {result.recordings?.length > 0 && <div className="test-recording-links">
            {result.recordings.map(recording => <a
              key={`${result.id}-${recording.camera}`}
              href={recording.driveUrl}
              target="_blank"
              rel="noreferrer"
            >{recording.camera} camera video (expires {formatDate(recording.expiresAt)})</a>)}
          </div>}
          {result.review && <details className="test-result-review">
            <summary>Review answers</summary>
            {result.review.map((question, index) => <div key={`${result.id}-${index}`}>
              <strong>{index + 1}. {question.question}</strong>
              <p>Your answer: {Number.isInteger(question.selectedIndex)
                ? question.options[question.selectedIndex]
                : 'Not answered'}</p>
              <p>Correct answer: {question.options[question.correctIndex]}</p>
              {question.explanation && <p>{question.explanation}</p>}
            </div>)}
          </details>}
        </article>)
        : <p className="admin-empty">No submitted test results yet.</p>}
    </section>}
  </div>
}

function ExamCard({ exam, action }) {
  return <article className="panel test-exam-card">
    <div>
      <span className="eyebrow">{exam.subjectName}</span>
      <h3>{exam.title}</h3>
      <p>{exam.questionCount} questions · {exam.timerMode === 'none'
        ? 'No timer'
        : exam.timerMode === 'total-test'
          ? `${exam.totalTimeLimitSeconds}s total`
          : `${exam.questionTimeSeconds}s per question`}</p>
      {exam.startsAt && <p>Scheduled start: {formatDate(exam.startsAt)}</p>}
      <small>Created by {exam.createdByName} · {formatDate(exam.createdAt)}</small>
    </div>
    {action}
  </article>
}

function chooseRecordingMimeType() {
  const candidates = ['video/webm;codecs=vp8', 'video/webm']
  return candidates.find(type => MediaRecorder.isTypeSupported?.(type)) || ''
}

async function requestRecordingCameras(onNotice) {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
    throw new Error('This browser does not support camera recording.')
  }
  const frontStream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: 'user' }, width: { ideal: 640 }, height: { ideal: 480 } },
    audio: false,
  })
  const streams = [{ camera: 'front', stream: frontStream }]
  let notice = ''
  try {
    const frontDeviceId = frontStream.getVideoTracks()[0]?.getSettings?.().deviceId
    const videoDevices = (await navigator.mediaDevices.enumerateDevices())
      .filter(device => device.kind === 'videoinput' && device.deviceId !== frontDeviceId)
    const rearDevice = videoDevices.find(device => /back|rear|environment/i.test(device.label)) || videoDevices[0]
    if (!rearDevice) {
      notice = 'A rear camera was not found. The exam will record the front camera only.'
    } else {
      const rearStream = await navigator.mediaDevices.getUserMedia({
        video: { deviceId: { exact: rearDevice.deviceId }, width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      })
      streams.push({ camera: 'rear', stream: rearStream })
    }
  } catch {
    notice = 'A second camera is unavailable at the same time. The exam will record the front camera only.'
  }

  try {
    const mimeType = chooseRecordingMimeType()
    const recorders = streams.map(({ camera, stream }) => {
      const options = { videoBitsPerSecond: 128_000, ...(mimeType ? { mimeType } : {}) }
      const recorder = new MediaRecorder(stream, options)
      const capture = { camera, stream, recorder, chunks: [], size: 0 }
      recorder.addEventListener('dataavailable', event => {
        if (!event.data.size) return
        if (capture.size + event.data.size > 20 * 1024 * 1024) {
          const message = `The ${camera} camera recording reached its 20 MB limit and stopped.`
          notice = message
          onNotice?.(message)
          recorder.stop()
          return
        }
        capture.chunks.push(event.data)
        capture.size += event.data.size
      })
      return capture
    })
    return { streams, recorders, notice }
  } catch (error) {
    streams.forEach(({ stream }) => stream.getTracks().forEach(track => track.stop()))
    throw error
  }
}

function stopRecording(recorders) {
  return Promise.all(recorders.map(capture => new Promise(resolve => {
    const finish = () => resolve({
      camera: capture.camera,
      contentType: (capture.recorder.mimeType || 'video/webm').split(';')[0] || 'video/webm',
      blob: new Blob(capture.chunks, { type: capture.recorder.mimeType || 'video/webm' }),
    })
    if (capture.recorder.state === 'inactive') {
      finish()
      return
    }
    capture.recorder.addEventListener('stop', finish, { once: true })
    capture.recorder.stop()
  }))).finally(() => {
    recorders.forEach(({ stream }) => stream.getTracks().forEach(track => track.stop()))
  })
}

async function uploadRecording(attemptId, recording) {
  if (!recording.blob.size || recording.blob.size > 20 * 1024 * 1024) {
    throw new Error(`${recording.camera} camera video exceeded the upload limit.`)
  }
  const start = await requestJson('/api/course-content?action=recordings&operation=start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      attemptId,
      camera: recording.camera,
      contentType: recording.contentType,
      fileSize: recording.blob.size,
    }),
  })
  const totalChunks = Math.ceil(recording.blob.size / start.chunkSize)
  for (let index = 0; index < totalChunks; index += 1) {
    const chunk = recording.blob.slice(index * start.chunkSize, (index + 1) * start.chunkSize)
    await requestJson(
      `/api/course-content?action=recordings&operation=chunk&uploadId=${encodeURIComponent(start.uploadId)}&index=${index}`,
      { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: chunk },
    )
  }
  await requestJson('/api/course-content?action=recordings&operation=complete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ uploadId: start.uploadId }),
  })
}

function ExamRunner({ exam, recordingConfigured, onBack, onComplete }) {
  const [phase, setPhase] = useState('instructions')
  const [videoConsent, setVideoConsent] = useState(false)
  const [cameraStreams, setCameraStreams] = useState([])
  const [cameraNotice, setCameraNotice] = useState('')
  const [cameraError, setCameraError] = useState('')
  const [allowNoCamera, setAllowNoCamera] = useState(false)
  const [attemptId, setAttemptId] = useState('')
  const [questionIndex, setQuestionIndex] = useState(0)
  const [answers, setAnswers] = useState({})
  const [remainingMs, setRemainingMs] = useState(null)
  const [notice, setNotice] = useState('')
  const [result, setResult] = useState(null)
  const [recordingNotice, setRecordingNotice] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const cameraRecordersRef = useRef([])
  const answerStateRef = useRef({})
  const totalDeadlineRef = useRef(null)
  const submitLockRef = useRef(false)
  const submitRef = useRef(null)
  const activeQuestion = exam.questions[questionIndex]
  const timerLimit = exam.timerMode === 'total-test'
    ? exam.totalTimeLimitSeconds
    : exam.questionTimeSeconds

  const beginExam = async (recordVideo = videoConsent) => {
    setBusy(true)
    setError('')
    setCameraError('')
    let prepared
    if (recordVideo) {
      try {
        prepared = await requestRecordingCameras(setCameraNotice)
      } catch {
        setCameraError('Camera access could not be started. Allow camera access or begin without recording.')
        setAllowNoCamera(true)
        setBusy(false)
        return
      }
    }
    try {
      if (prepared) prepared.recorders.forEach(({ recorder }) => recorder.start(1000))
      const started = await requestJson('/api/course-content?action=exams&operation=start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ examId: exam.id, videoConsent: Boolean(prepared) }),
      })
      setAttemptId(started.attemptId)
      setCameraStreams(prepared?.streams || [])
      setCameraRecordersRef(prepared?.recorders || [])
      setCameraNotice(prepared?.notice || '')
      totalDeadlineRef.current = exam.timerMode === 'total-test'
        ? Date.now() + exam.totalTimeLimitSeconds * 1000
        : null
      setRemainingMs(exam.timerMode === 'none' ? null : timerLimit * 1000)
      setPhase('running')
      setAllowNoCamera(false)
    } catch (startError) {
      if (prepared) {
        await stopRecording(prepared.recorders)
        setCameraStreams([])
      }
      setError(startError.message)
    } finally {
      setBusy(false)
    }
  }

  function setCameraRecordersRef(recorders) {
    cameraRecordersRef.current = recorders
  }

  const finishRecording = async currentAttemptId => {
    const recorders = cameraRecordersRef.current
    cameraRecordersRef.current = []
    setCameraStreams([])
    if (!recorders.length) return
    const recordings = await stopRecording(recorders)
    const uploadResults = await Promise.allSettled(
      recordings.map(recording => uploadRecording(currentAttemptId, recording)),
    )
    const failed = uploadResults.filter(upload => upload.status === 'rejected')
    if (failed.length) {
      setRecordingNotice(`The test result was saved, but ${failed.length} camera video(s) could not be saved to Drive. Contact your teacher.`)
    } else {
      setRecordingNotice('Camera videos were saved to the school Drive and will be deleted after 30 days.')
    }
  }

  const submitExam = async (answerSnapshot = answerStateRef.current) => {
    if (submitLockRef.current || !attemptId) return
    submitLockRef.current = true
    setPhase('submitting')
    setBusy(true)
    setError('')
    let submitted
    try {
      submitted = await requestJson('/api/course-content?action=exams&operation=submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          attemptId,
          answers: Object.entries(answerSnapshot).map(([questionId, selectedIndex]) => ({ questionId, selectedIndex })),
        }),
      })
    } catch (submitError) {
      submitLockRef.current = false
      setError(submitError.message)
      setPhase('running')
      setBusy(false)
      return
    }

    setResult(submitted.result)
    setPhase('results')
    if (cameraRecordersRef.current.length) setRecordingNotice('Saving camera videos to the school Drive…')
    try {
      await finishRecording(attemptId)
      await onComplete()
    } catch {
      setRecordingNotice('Your result was saved, but the camera videos could not be uploaded. Contact your teacher.')
    } finally {
      setBusy(false)
    }
  }
  submitRef.current = submitExam

  useEffect(() => {
    if (phase !== 'running' || exam.timerMode !== 'per-question' || !activeQuestion) return undefined
    const deadline = Date.now() + exam.questionTimeSeconds * 1000
    const timer = window.setInterval(() => {
      const nextRemaining = Math.max(0, deadline - Date.now())
      setRemainingMs(nextRemaining)
      if (!nextRemaining) {
        window.clearInterval(timer)
        setNotice('Time expired. Moving to the next question.')
        if (questionIndex + 1 < exam.questions.length) setQuestionIndex(index => index + 1)
        else void submitRef.current?.()
      }
    }, 200)
    return () => window.clearInterval(timer)
  }, [activeQuestion, exam.id, exam.questionTimeSeconds, exam.questions.length, exam.timerMode, phase, questionIndex])

  useEffect(() => {
    if (phase !== 'running' || exam.timerMode !== 'total-test') return undefined
    const deadline = totalDeadlineRef.current
    const timer = window.setInterval(() => {
      const nextRemaining = Math.max(0, deadline - Date.now())
      setRemainingMs(nextRemaining)
      if (!nextRemaining) {
        window.clearInterval(timer)
        setNotice('The total test time expired. Submitting your answers.')
        void submitRef.current?.()
      }
    }, 200)
    return () => window.clearInterval(timer)
  }, [exam.id, exam.timerMode, phase])

  useEffect(() => () => {
    const recorders = cameraRecordersRef.current
    cameraRecordersRef.current = []
    recorders.forEach(({ recorder, stream }) => {
      if (recorder.state !== 'inactive') recorder.stop()
      stream.getTracks().forEach(track => track.stop())
    })
  }, [])

  function chooseAnswer(selectedIndex) {
    if (!activeQuestion || phase !== 'running') return
    const nextAnswers = { ...answerStateRef.current, [activeQuestion.id]: selectedIndex }
    answerStateRef.current = nextAnswers
    setAnswers(nextAnswers)
    if (questionIndex + 1 < exam.questions.length) {
      setNotice(`Answer saved. Question ${questionIndex + 2} is next.`)
      setQuestionIndex(index => index + 1)
    } else {
      void submitRef.current?.(nextAnswers)
    }
  }

  function skipQuestion() {
    setNotice('Question skipped.')
    if (questionIndex + 1 < exam.questions.length) setQuestionIndex(index => index + 1)
    else void submitRef.current?.()
  }

  async function submitAndRecord() {
    await submitExam()
  }

  if (phase === 'instructions') {
    return <div className="content test-runner">
      <button className="secondary" type="button" onClick={onBack}>Back to tests</button>
      <section className="panel test-instructions">
        <span className="eyebrow">{exam.subjectName}</span>
        <h1>{exam.title}</h1>
        <p>{exam.questions.length} questions. Selecting an answer saves it and opens the next question automatically.</p>
        <p>{exam.timerMode === 'none'
          ? 'This test has no timer.'
          : exam.timerMode === 'total-test'
            ? `You have ${exam.totalTimeLimitSeconds} seconds for the entire test.`
            : `Each question has ${exam.questionTimeSeconds} seconds. An unanswered question closes when its time expires.`}</p>
        <label className="test-camera-consent">
          <input type="checkbox" checked={videoConsent} disabled={!recordingConfigured}
            onChange={event => setVideoConsent(event.target.checked)} />
          <span><b>Optional camera recording</b><small>
            {recordingConfigured
              ? 'If you agree, the available front and rear cameras will record video only (no audio) during the test. Recordings are uploaded to the school’s private Google Drive and automatically deleted after 30 days. A rear camera may not be available on this device. You can take the test without recording.'
              : 'Camera recording is not configured. You can still take this test without recording.'}
          </small></span>
        </label>
        {cameraError && <p className="admin-error" role="alert">{cameraError}</p>}
        {error && <p className="admin-error" role="alert">{error}</p>}
        <div className="test-runner-actions">
          <button className="primary" type="button" onClick={() => void beginExam(videoConsent)} disabled={busy}>
            {busy ? 'Starting…' : videoConsent ? 'Agree and begin exam' : 'Begin exam without recording'}
          </button>
          {allowNoCamera && <button className="secondary" type="button" onClick={() => void beginExam(false)} disabled={busy}>
            Begin without recording
          </button>}
        </div>
      </section>
    </div>
  }

  if (phase === 'results') {
    return <div className="content test-runner">
      <section className="panel test-result-final">
        <span className="eyebrow">TEST COMPLETE</span>
        <h1>{exam.title}</h1>
        <strong>{result?.score ?? 0} / {result?.total ?? exam.questions.length}</strong>
        <p>{result?.timedOut ? 'The total test time expired.' : 'Your result has been saved.'}</p>
        {recordingNotice && <p role="status">{recordingNotice}</p>}
        <button className="primary" type="button" onClick={onBack}>Back to Test</button>
      </section>
    </div>
  }

  if (phase === 'submitting') {
    return <div className="content test-runner"><p className="panel admin-help" role="status">
      Saving your result{cameraRecordersRef.current.length ? ' and camera recording' : ''}…
    </p></div>
  }

  return <div className="content test-runner">
    <header className="test-running-header">
      <div><span className="eyebrow">{exam.subjectName}</span><h1>{exam.title}</h1></div>
      <div className="test-running-status">
        <span>Question {questionIndex + 1} of {exam.questions.length}</span>
        {exam.timerMode !== 'none' && <b><Timer size={15} />{Math.ceil((remainingMs ?? timerLimit * 1000) / 1000)}s</b>}
        {cameraRecordersRef.current.length > 0 && <small><Camera size={14} /> Recording with consent</small>}
      </div>
    </header>
    {notice && <p className="admin-message" role="status" aria-live="polite">{notice}</p>}
    {cameraNotice && <p className="admin-help" role="status">{cameraNotice}</p>}
    {error && <p className="admin-error" role="alert">{error}</p>}
    {cameraStreams.length > 0 && <div className="test-camera-preview">
      {cameraStreams.map(({ camera, stream }) => <div key={camera}>
        <video autoPlay muted playsInline ref={element => {
          if (element && element.srcObject !== stream) element.srcObject = stream
        }} />
        <small>{camera} camera · video only</small>
      </div>)}
    </div>}
    <section className="panel test-active-question">
      <h2>{activeQuestion.question}</h2>
      <div className="test-answer-options">
        {activeQuestion.options.map((option, index) => <button
          type="button"
          key={`${activeQuestion.id}-${index}`}
          onClick={() => chooseAnswer(index)}
        >{option}</button>)}
      </div>
      <div className="test-runner-actions">
        <button className="secondary" type="button" onClick={skipQuestion}>Skip question</button>
        <button className="primary" type="button" onClick={submitAndRecord} disabled={busy}>
          Submit test
        </button>
      </div>
    </section>
  </div>
}

export default TestPage
