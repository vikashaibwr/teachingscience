const subjects = require('../../src/subjects.json')
const sections = require('../../src/contentSections.json')
const { HttpError } = require('./http.cjs')

const subjectIds = new Set(subjects.map(subject => subject.id))
const sectionIds = new Set(sections.map(section => section.id))

function validateCourseTarget(section, subjectId) {
  if (!sectionIds.has(section)) throw new HttpError(400, 'Choose a valid course section.')
  validateSubjectId(subjectId)
}

function validateSubjectId(subjectId) {
  if (!subjectIds.has(subjectId)) throw new HttpError(400, 'Choose a valid subject.')
}

function validateMcqPayload(payload) {
  if (!payload || !Array.isArray(payload.questions) || payload.questions.length < 1 || payload.questions.length > 100) {
    throw new HttpError(400, 'MCQ content must include 1 to 100 questions.')
  }

  for (const [index, question] of payload.questions.entries()) {
    if (!question || typeof question.question !== 'string' || question.question.trim().length < 1 || question.question.length > 2000) {
      throw new HttpError(400, `Question ${index + 1} needs text under 2,000 characters.`)
    }
    if (!Array.isArray(question.options) || question.options.length < 2 || question.options.length > 8 ||
      question.options.some(option => typeof option !== 'string' || !option.trim() || option.length > 500)) {
      throw new HttpError(400, `Question ${index + 1} needs 2 to 8 answer options.`)
    }
    if (!Number.isInteger(question.correctIndex) || question.correctIndex < 0 || question.correctIndex >= question.options.length) {
      throw new HttpError(400, `Question ${index + 1} has an invalid correctIndex.`)
    }
    if (question.explanation !== undefined &&
      (typeof question.explanation !== 'string' || question.explanation.length > 3000)) {
      throw new HttpError(400, `Question ${index + 1} explanation must be under 3,000 characters.`)
    }
  }
}

function normalizeMcqPayload(payload) {
  validateMcqPayload(payload)
  return {
    questions: payload.questions.map(question => ({
      question: question.question.trim(),
      options: question.options.map(option => option.trim()),
      correctIndex: question.correctIndex,
      ...(question.explanation !== undefined ? { explanation: question.explanation.trim() } : {}),
    })),
  }
}

function validateContentTitle(title) {
  if (typeof title !== 'string' || !title.trim() || title.trim().length > 160) {
    throw new HttpError(400, 'Content title must contain 1 to 160 characters.')
  }
  return title.trim()
}

module.exports = { normalizeMcqPayload, validateContentTitle, validateCourseTarget, validateMcqPayload, validateSubjectId }
