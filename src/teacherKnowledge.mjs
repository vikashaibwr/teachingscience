const stopWords = new Set([
  'a', 'about', 'and', 'are', 'can', 'does', 'for', 'from', 'how', 'i', 'is', 'it', 'of', 'the', 'to', 'what', 'when', 'where', 'which', 'why',
  'क्या', 'कैसे', 'किस', 'का', 'की', 'के', 'में', 'से', 'है', 'और', 'को',
])

const curatedAnswers = [
  {
    subjectId: 'science1',
    question: 'A planet moves from a circular orbit of radius R to one of radius 3R. If its original period is T, what is its new period?',
    requiredGroups: [
      ['orbit', 'orbital motion', 'कक्षा'],
      ['period', 'आवर्तकाल'],
      ['3r', '3 r', 'three times', 'तीन गुना'],
    ],
    answer: [
      'Worked solution',
      '1. Kepler’s third law gives T² ∝ r³.',
      '2. For the new orbit, T_new² / T² = (3R)³ / R³ = 27.',
      '3. Take the positive square root: T_new = √27 T = 3√3 T ≈ 5.20 T.',
      'Answer: The new period is 3√3 T (about 5.20 T).',
      'Why: The period does not grow directly with radius. Kepler’s law relates the square of the period to the cube of the orbital radius.',
    ].join('\n'),
  },
  {
    subjectId: 'science1',
    question: 'Match each quantity to its meaning and SI unit: mass, weight, acceleration due to gravity, and the universal gravitational constant G.',
    requiredGroups: [
      ['mass'],
      ['weight'],
      ['acceleration due to gravity', 'acceleration', 'g'],
      ['universal gravitational constant', 'gravitational constant'],
      ['si unit', 'unit'],
    ],
    answer: [
      'Worked answer',
      '1. Mass measures inertia; its SI unit is the kilogram (kg).',
      '2. Weight is the gravitational force on an object; its SI unit is the newton (N).',
      '3. Acceleration due to gravity is acceleration caused by gravity; its SI unit is m/s².',
      '4. G is the universal proportionality constant in Newton’s law of gravitation; its SI unit is N·m²/kg².',
      'Answer: Mass — inertia, kg; weight — gravitational force, N; g — acceleration due to gravity, m/s²; G — universal constant, N·m²/kg².',
      'Why: Mass and weight are different physical quantities. G is universal, while g changes with location.',
    ].join('\n'),
  },
  {
    subjectId: 'hindi-grammar',
    question: '‘महोत्सव’ शब्द का सही संधि-विच्छेद क्या है?',
    requiredGroups: [['महोत्सव'], ['संधि', 'विच्छेद']],
    answer: 'महा + उत्सव = महोत्सव। यहाँ आ और उ के मेल से ओ बनता है। यह गुण संधि है।',
  },
  {
    subjectId: 'hindi-grammar',
    question: '‘राजपुत्र’ में कौन-सा समास है?',
    requiredGroups: [['राजपुत्र'], ['समास', 'विग्रह', 'कौन']],
    answer: 'राजपुत्र में तत्पुरुष समास है। विग्रह: राजा का पुत्र। यहाँ संबंध कारक का लोप है, इसलिए यह षष्ठी तत्पुरुष समास है।',
  },
]

function normalizeText(value) {
  return String(value || '')
    .normalize('NFC')
    .toLocaleLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim()
}

function tokenize(value) {
  return [...new Set(normalizeText(value)
    .split(/\s+/)
    .filter(token => (token.length > 1 || /^\d+$/.test(token) || /^[a-z]$/.test(token)) && !stopWords.has(token)))]
}

function containsTerm(text, term) {
  const normalizedTerm = normalizeText(term)
  if (normalizedTerm.length <= 2) return tokenize(text).includes(normalizedTerm)
  return ` ${normalizeText(text)} `.includes(` ${normalizedTerm} `)
}

function matchesCuratedAnswer(question, subjectId) {
  const normalizedQuestion = normalizeText(question)
  return curatedAnswers.find(entry =>
    (!subjectId || subjectId === 'all' || entry.subjectId === subjectId) &&
    entry.requiredGroups.every(group => group.some(term => containsTerm(normalizedQuestion, term))),
  )
}

function overlapScore(queryTokens, text) {
  const textTokens = new Set(tokenize(text))
  const overlap = [...queryTokens].filter(token => textTokens.has(token)).length
  const minimum = queryTokens.size < 3 ? 1 : 2
  if (overlap < minimum || overlap / queryTokens.size < 0.2) return 0
  return overlap / queryTokens.size
}

function findStoredAnswer(question, subjectId, materials, mode) {
  const queryTokens = new Set(tokenize(question))
  const matches = []
  for (const material of materials) {
    if (subjectId && subjectId !== 'all' &&
      material.subjectId !== subjectId && !material.subjectIds?.includes(subjectId)) continue
    for (const item of material.payload?.questions || []) {
      const options = Array.isArray(item.options) ? item.options : []
      const steps = Array.isArray(item.steps) ? item.steps : []
      const searchableText = [
        material.title,
        item.question,
        ...options,
        item.answer,
        item.explanation,
        ...steps,
      ].filter(Boolean).join(' ')
      const score = overlapScore(queryTokens, searchableText)
      if (score === 0) continue
      matches.push({ score, material, item })
    }
  }
  matches.sort((a, b) => b.score - a.score)
  let match = matches[0]
  if (!match && mode === 'Practice') {
    for (const material of materials) {
      if (subjectId && subjectId !== 'all' &&
        material.subjectId !== subjectId && !material.subjectIds?.includes(subjectId)) continue
      const item = material.payload?.questions?.find(candidate => candidate?.question)
      if (item) {
        match = { score: 1, material, item }
        break
      }
    }
  }
  if (!match) return null

  const options = Array.isArray(match.item.options) ? match.item.options : []
  const answer = options[match.item.correctIndex] || match.item.answer
  if (typeof answer !== 'string') return null
  if (mode === 'Practice') {
    return {
      text: answer,
      question: match.item.question,
      answer,
      explanation: match.item.explanation || '',
      reference: match.material.title,
      citation: {
        type: 'course-material',
        title: match.material.title,
        subjectId: match.material.subjectId,
        question: match.item.question,
      },
    }
  }
  if (mode === 'Quick revision') {
    return {
      text: `Quick revision: ${answer}\nSaved course material: ${match.material.title}`,
      question: match.item.question,
      reference: match.material.title,
      citation: {
        type: 'course-material',
        title: match.material.title,
        subjectId: match.material.subjectId,
        question: match.item.question,
      },
    }
  }
  const steps = Array.isArray(match.item.steps) ? match.item.steps : []
  const text = [
    `Answer: ${answer}`,
    mode === 'Detailed' && steps.length
      ? `Steps:\n${steps.map((step, index) => `${index + 1}. ${step}`).join('\n')}`
      : '',
    match.item.explanation ? `Why: ${match.item.explanation}` : '',
    `Saved course material: ${match.material.title}`,
  ].filter(Boolean).join('\n')
  return {
    text,
    reference: match.material.title,
    citation: {
      type: 'course-material',
      title: match.material.title,
      subjectId: match.material.subjectId,
      question: match.item.question,
    },
    question: match.item.question,
  }
}

function findTextbookAnswer(question, chapters, mode) {
  const queryTokens = new Set(tokenize(question))
  const matches = []
  for (const chapter of chapters) {
    for (const page of chapter.pages || []) {
      const sentences = page.text
        .replace(/\n/g, ' ')
        .split(/(?<=[.!?।])\s+/)
        .filter(sentence => tokenize(sentence).length > 3)
      for (const sentence of sentences) {
        const score = overlapScore(queryTokens, sentence)
        if (score > 0) matches.push({ score, chapter, page, sentence: sentence.trim() })
      }
    }
  }
  matches.sort((a, b) => b.score - a.score)
  const relevant = matches.slice(0, mode === 'Detailed' ? 3 : 1)
  if (!relevant.length) return null

  const source = relevant[0]
  const explanation = relevant.map(match => match.sentence).join('\n')
  const reference = `${source.chapter.title} — Chapter ${source.chapter.number}, page ${source.page.bookPage}`
  const citation = {
    type: 'textbook',
    title: source.chapter.title,
    chapterNumber: source.chapter.number,
    bookPage: source.page.bookPage,
  }
  if (mode === 'Quick revision') {
    return {
      text: `Quick revision — ${source.chapter.title}\n${source.sentence.slice(0, 360)}\nSource: Chapter ${source.chapter.number}, page ${source.page.bookPage}.`,
      reference,
      citation,
    }
  }
  if (mode === 'Detailed') {
    return {
      text: `Explanation from ${source.chapter.title}\n${explanation}\nKey learning objectives: ${source.chapter.objectives.join('; ')}.\nSource: Chapter ${source.chapter.number}, page ${source.page.bookPage}.`,
      reference,
      citation,
    }
  }
  return {
    text: `In simple terms: ${source.sentence.slice(0, 500)}\nSource: Chapter ${source.chapter.number}, page ${source.page.bookPage}.`,
    reference,
    citation,
  }
}

export function getTeacherAnswer({
  question,
  subjectId,
  subjectName = subjectId && subjectId !== 'all' ? subjectId : 'subject',
  materials = [],
  chapters = [],
  mode = 'Beginner',
}) {
  const curated = matchesCuratedAnswer(question, subjectId)
  if (curated) return {
    text: curated.answer,
    source: 'curated explanation',
    reference: 'Built-in curated study guide',
    citation: { type: 'curated', title: 'Built-in curated study guide' },
    question: curated.question,
    answer: mode === 'Practice' ? curated.answer : undefined,
  }

  const savedAnswer = findStoredAnswer(question, subjectId, materials, mode)
  if (savedAnswer) return {
    text: typeof savedAnswer === 'string' ? savedAnswer : savedAnswer.text,
    source: 'saved course material',
    reference: typeof savedAnswer === 'string' ? undefined : savedAnswer.reference,
    citation: typeof savedAnswer === 'string' ? undefined : savedAnswer.citation,
    question: typeof savedAnswer === 'string' ? undefined : savedAnswer.question || savedAnswer.citation?.question,
    answer: typeof savedAnswer === 'string' ? undefined : savedAnswer.answer,
    explanation: typeof savedAnswer === 'string' ? undefined : savedAnswer.explanation,
  }

  const textbookAnswer = findTextbookAnswer(
    question,
    !subjectId || subjectId === 'all' || subjectId === 'science1' ? chapters : [],
    mode,
  )
  if (textbookAnswer) return {
    text: textbookAnswer.text,
    source: 'Science 1 textbook',
    reference: textbookAnswer.reference,
    citation: textbookAnswer.citation,
  }

  return {
    text: subjectId && subjectId !== 'all'
      ? `I don’t have a saved answer for that ${subjectName} question yet. Try another wording, or ask your teacher to add course material for this topic.`
      : 'I couldn’t find a close match in the available question banks or published course materials. Try including a key term from the question.',
    source: 'no local match',
  }
}
