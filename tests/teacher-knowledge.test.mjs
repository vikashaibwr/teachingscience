import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { getTeacherAnswer } from '../src/teacherKnowledge.mjs'

const hindiBank = JSON.parse(readFileSync(
  new URL('../befor10th/maharashtra_ssc_hindi_300_mcqs.json', import.meta.url),
  'utf8',
))
const mathematicsBank = JSON.parse(readFileSync(
  new URL('../befor10th/class9_to_class10_maharashtra_math_300_mcqs.json', import.meta.url),
  'utf8',
))

test('AI Teacher gives the stored Kepler period calculation', () => {
  const result = getTeacherAnswer({
    subjectId: 'science1',
    question: 'A planet moves from a circular orbit of radius R to one of radius 3R. If its original period is T, what is its new period?',
  })

  assert.match(result.text, /T_new = √27 T = 3√3 T/)
  assert.match(result.text, /about 5\.20 T/)
})

test('AI Teacher explains the SI units of mass, weight, g, and G', () => {
  const result = getTeacherAnswer({
    subjectId: 'science1',
    question: 'Match each quantity to its meaning and SI unit: mass, weight, acceleration due to gravity, and the universal gravitational constant G.',
  })

  assert.match(result.text, /kilogram \(kg\)/)
  assert.match(result.text, /newton \(N\)/)
  assert.match(result.text, /N·m²\/kg²/)
  assert.equal(result.question, 'Match each quantity to its meaning and SI unit: mass, weight, acceleration due to gravity, and the universal gravitational constant G.')
})

test('AI Teacher returns the curated question and answer together in Practice mode', () => {
  const question = 'Match each quantity to its meaning and SI unit: mass, weight, acceleration due to gravity, and the universal gravitational constant G.'
  const result = getTeacherAnswer({
    subjectId: 'science1',
    mode: 'Practice',
    question,
  })

  assert.equal(result.question, question)
  assert.match(result.text, /kilogram \(kg\)/)
  assert.match(result.text, /N·m²\/kg²/)
  assert.equal(result.answer, result.text)
})

test('AI Teacher answers curated Hindi grammar questions', () => {
  const sandhi = getTeacherAnswer({
    subjectId: 'hindi-grammar',
    question: '‘महोत्सव’ शब्द का सही संधि-विच्छेद क्या है?',
  })
  const automaticSamas = getTeacherAnswer({
    question: '‘राजपुत्र’ में कौन-सा समास है?',
  })
  const samas = getTeacherAnswer({
    subjectId: 'hindi-grammar',
    question: '‘राजपुत्र’ में कौन-सा समास है?',
  })

  assert.match(sandhi.text, /महा \+ उत्सव = महोत्सव/)
  assert.match(sandhi.text, /गुण संधि/)
  assert.match(automaticSamas.text, /तत्पुरुष समास/)
  assert.match(samas.text, /तत्पुरुष समास/)
  assert.match(samas.text, /राजा का पुत्र/)
})

test('AI Teacher automatically finds answers in any subject question bank', () => {
  const materials = [
    {
      subjectId: 'math1',
      title: 'Mathematics practice',
      payload: mathematicsBank,
    },
    {
      subjectId: 'hindi',
      title: hindiBank.title,
      payload: hindiBank,
    },
  ]
  const answer = getTeacherAnswer({
    question: hindiBank.questions[0].question,
    materials,
  })
  const mathAnswer = getTeacherAnswer({
    question: mathematicsBank.questions[0].question,
    materials,
  })
  const filtered = getTeacherAnswer({
    question: hindiBank.questions[0].question,
    subjectId: 'math1',
    subjectName: 'Mathematics 1',
    materials,
  })

  assert.match(answer.text, /Answer: रवि/)
  assert.match(answer.text, /सूर्य का पर्यायवाची/)
  assert.match(mathAnswer.text, /Answer: -3/)
  assert.equal(filtered.source, 'no local match')
})

test('AI Teacher separates a practice question from its answer', () => {
  const result = getTeacherAnswer({
    subjectId: 'math1',
    mode: 'Practice',
    question: 'Solve x + 2 = 5',
    materials: [{
      subjectId: 'math1',
      title: 'Algebra practice',
      payload: {
        questions: [{
          question: 'Solve x + 2 = 5',
          answer: 'x = 3',
          explanation: 'Subtract 2 from both sides.',
        }],
      },
    }],
  })

  assert.equal(result.question, 'Solve x + 2 = 5')
  assert.equal(result.answer, 'x = 3')
  assert.equal(result.explanation, 'Subtract 2 from both sides.')
  assert.equal(result.text, 'x = 3')

  const generic = getTeacherAnswer({
    subjectId: 'math1',
    mode: 'Practice',
    question: 'Give me a practice question',
    materials: [{
      subjectId: 'math1',
      title: 'Algebra practice',
      payload: { questions: [{ question: 'Solve y + 1 = 4', answer: 'y = 3' }] },
    }],
  })
  assert.equal(generic.question, 'Solve y + 1 = 4')
  assert.equal(generic.answer, 'y = 3')
})

test('AI Teacher includes worked question-bank steps in Detailed mode', () => {
  const result = getTeacherAnswer({
    subjectId: 'science1',
    mode: 'Detailed',
    question: 'How does the inverse-square gravitational force change with distance?',
    materials: [{
      subjectId: 'science1',
      title: 'Science question bank',
      payload: {
        questions: [{
          question: 'How does the inverse-square gravitational force change with distance?',
          answer: 'The force decreases with the square of the distance.',
          steps: ['Use F ∝ 1/r².', 'Doubling distance reduces force to one quarter.'],
          explanation: 'The distance is measured between the centres of the masses.',
        }],
      },
    }],
  })

  assert.match(result.text, /Answer: The force decreases with the square of the distance/)
  assert.match(result.text, /Doubling distance reduces force to one quarter/)
  assert.match(result.text, /Saved course material: Science question bank/)
})

test('AI Teacher retrieves saved subject MCQs and avoids unrelated material', () => {
  const materials = [{
    subjectId: 'math1',
    title: 'Algebra practice',
    payload: {
      questions: [{
        question: 'What is the solution of x + 2 = 5?',
        options: ['x = 2', 'x = 3'],
        correctIndex: 1,
        explanation: 'Subtract 2 from both sides.',
      }],
    },
  }]
  const saved = getTeacherAnswer({
    subjectId: 'math1',
    question: 'Find the value of x when x + 2 = 5',
    materials,
  })
  const unrelated = getTeacherAnswer({
    subjectId: 'hindi',
    subjectName: 'Hindi',
    question: 'Solve x + 2 = 5',
    materials,
  })

  assert.match(saved.text, /Answer: x = 3/)
  assert.match(saved.text, /Subtract 2 from both sides/)
  assert.equal(saved.question, 'What is the solution of x + 2 = 5?')
  assert.equal(unrelated.source, 'no local match')
  assert.match(unrelated.text, /Hindi question/)
})

test('AI Teacher returns an exact reference for saved course material', () => {
  const result = getTeacherAnswer({
    subjectId: 'math1',
    question: 'Solve x + 2 = 5',
    materials: [{
      subjectId: 'math1',
      title: 'Algebra practice',
      payload: {
        questions: [{
          question: 'Solve x + 2 = 5',
          answer: 'x = 3',
        }],
      },
    }],
  })

  assert.equal(result.reference, 'Algebra practice')
  assert.equal(result.citation.type, 'course-material')
  assert.equal(result.citation.title, 'Algebra practice')
})

test('AI Teacher returns a chapter and page reference for textbook answers', () => {
  const result = getTeacherAnswer({
    subjectId: 'science1',
    question: 'How does the gravitational force depend on distance?',
    chapters: [{
      number: 5,
      title: 'Gravitation',
      objectives: ['Understand inverse-square force'],
      pages: [{
        bookPage: 92,
        text: 'The gravitational force decreases with the square of the distance between objects.',
      }],
    }],
  })

  assert.equal(result.reference, 'Gravitation — Chapter 5, page 92')
  assert.equal(result.citation.type, 'textbook')
  assert.equal(result.citation.chapterNumber, 5)
  assert.equal(result.citation.bookPage, 92)
})
