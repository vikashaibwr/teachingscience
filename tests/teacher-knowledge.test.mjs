import { test } from 'node:test'
import assert from 'node:assert/strict'
import { getTeacherAnswer } from '../src/teacherKnowledge.mjs'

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
})

test('AI Teacher answers curated Hindi grammar questions', () => {
  const sandhi = getTeacherAnswer({
    subjectId: 'hindi-grammar',
    question: '‘महोत्सव’ शब्द का सही संधि-विच्छेद क्या है?',
  })
  const samas = getTeacherAnswer({
    subjectId: 'hindi-grammar',
    question: '‘राजपुत्र’ में कौन-सा समास है?',
  })

  assert.match(sandhi.text, /महा \+ उत्सव = महोत्सव/)
  assert.match(sandhi.text, /गुण संधि/)
  assert.match(samas.text, /तत्पुरुष समास/)
  assert.match(samas.text, /राजा का पुत्र/)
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
    question: 'Solve x + 2 = 5',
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
  assert.equal(unrelated.source, 'no local match')
  assert.match(unrelated.text, /Hindi question/)
})
