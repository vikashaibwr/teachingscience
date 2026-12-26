const { randomInt } = require('node:crypto')
const { readdirSync, readFileSync, statSync } = require('node:fs')
const path = require('node:path')
const { HttpError } = require('./http.cjs')
const subjects = require('../../src/subjects.json')

const questionBankDirectory = path.resolve(process.cwd(), 'befor10th')

function getSubjectId(bank, fileName) {
  const source = `${bank.subject || ''} ${bank.title || ''} ${fileName || ''}`
    .replace(/[_-]+/g, ' ')
    .toLowerCase()

  if (/मराठी|marathi grammar/.test(source)) return /grammar|व्याकरण/.test(source) ? 'marathi-grammar' : 'marathi'
  if (/हिंदी|hindi grammar/.test(source)) return /grammar|व्याकरण/.test(source) ? 'hindi-grammar' : 'hindi'
  if (/english grammar/.test(source)) return 'english-grammar'
  if (/english/.test(source)) return 'english'
  if (/marathi/.test(source)) return 'marathi'
  if (/\bmath(?:ematics)?\s*(?:part\s*)?2\b/.test(source)) return 'math2'
  if (/\bmath(?:ematics)?\s*(?:part\s*)?1\b/.test(source)) return 'math1'
  if (/\bmath(?:ematics)?\b/.test(source)) return 'math1'
  if (/\bscience\s*(?:part\s*)?2\b/.test(source)) return 'science2'
  if (/\bscience\s*(?:part\s*)?1\b/.test(source)) return 'science1'
  if (/\bscience\b/.test(source)) return 'science1'
  if (/\bhindi\b/.test(source)) return /grammar/.test(source) ? 'hindi-grammar' : 'hindi'
  if (/\bmarathi\b/.test(source)) return /grammar/.test(source) ? 'marathi-grammar' : 'marathi'
  if (/\bhistory\b/.test(source)) return 'history'
  if (/\bcivics\b/.test(source)) return 'civics'
  if (/\bgeography\b/.test(source)) return 'geography'
  return ''
}

function readQuestionBanks() {
  let fileNames
  try {
    fileNames = readdirSync(questionBankDirectory, { withFileTypes: true })
      .filter(entry => entry.isFile() && /\.json$/i.test(entry.name))
      .map(entry => entry.name)
      .sort((left, right) => left.localeCompare(right))
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }

  return fileNames.map(fileName => {
    const filePath = path.join(questionBankDirectory, fileName)
    if (statSync(filePath).size > 5 * 1024 * 1024) {
      throw new HttpError(413, `Question bank "${fileName}" is larger than 5 MB.`)
    }

    let bank
    try {
      bank = JSON.parse(readFileSync(filePath, 'utf8'))
    } catch (error) {
      if (error instanceof SyntaxError) {
        throw new HttpError(500, `Question bank "${fileName}" is not valid JSON.`)
      }
      throw error
    }
    if (!bank || typeof bank !== 'object' || !Array.isArray(bank.questions)) {
      throw new HttpError(500, `Question bank "${fileName}" must contain a questions array.`)
    }
    return { bank, fileName, subjectId: getSubjectId(bank, fileName) }
  })
}

function shuffle(items) {
  const shuffled = [...items]
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swapIndex = randomInt(index + 1)
    ;[shuffled[index], shuffled[swapIndex]] = [shuffled[swapIndex], shuffled[index]]
  }
  return shuffled
}

function validQuestion(question) {
  return question && typeof question.question === 'string' && question.question.trim() &&
    Array.isArray(question.options) && question.options.length >= 2 && question.options.length <= 8 &&
    question.options.every(option => typeof option === 'string' && option.trim()) &&
    Number.isInteger(question.correctIndex) && question.correctIndex >= 0 &&
    question.correctIndex < question.options.length
}

async function getQuestionPool(database, subjectId) {
  const pool = []
  for (const { bank, fileName, subjectId: bankSubjectId } of readQuestionBanks()) {
    if (bankSubjectId !== subjectId) continue
    for (const question of bank.questions) {
      if (!validQuestion(question)) {
        throw new HttpError(500, `Question data in "${fileName}" is invalid.`)
      }
      pool.push(question)
    }
  }

  const publishedItems = await database.collection('content_items')
    .find({ type: 'mcq', status: 'published', subjectId })
    .toArray()
  for (const item of publishedItems) {
    for (const question of item.payload?.questions || []) {
      if (!validQuestion(question)) {
        throw new HttpError(500, `Published question content "${item.title}" is invalid.`)
      }
      pool.push(question)
    }
  }
  return pool
}

async function getAvailableSubjectIds(database) {
  const available = new Set(readQuestionBanks()
    .filter(({ bank, subjectId }) => bank.questions.some(validQuestion) &&
      subjects.some(subject => subject.id === subjectId))
    .map(bank => bank.subjectId))
  const publishedItems = await database.collection('content_items')
    .find({ type: 'mcq', status: 'published' })
    .toArray()
  for (const item of publishedItems) {
    if (subjects.some(subject => subject.id === item.subjectId) &&
      Array.isArray(item.payload?.questions) && item.payload.questions.some(validQuestion)) {
      available.add(item.subjectId)
    }
  }
  return [...available]
}

function selectRandomQuestions(pool, count) {
  return shuffle(pool).slice(0, count).map(source => {
    const optionIndexes = shuffle(source.options.map((_, index) => index))
    return {
      question: source.question.trim(),
      options: optionIndexes.map(index => source.options[index].trim()),
      correctIndex: optionIndexes.indexOf(source.correctIndex),
      explanation: typeof source.explanation === 'string' ? source.explanation.trim() : '',
    }
  })
}

module.exports = {
  getAvailableSubjectIds,
  getQuestionPool,
  getSubjectId,
  readQuestionBanks,
  selectRandomQuestions,
  validQuestion,
}
