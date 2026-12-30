import science2Curriculum from './science2Curriculum.json'

const chapters = science2Curriculum.chapters.map((chapter, index, allChapters) => {
  const lastBookPage = (allChapters[index + 1]?.pageStart || 121) - 1
  return {
    ...chapter,
    pages: Array.from({ length: lastBookPage - chapter.pageStart + 1 }, (_, pageIndex) => {
      const bookPage = chapter.pageStart + pageIndex
      return { bookPage, pdfPage: bookPage + 10 }
    }),
  }
})

export default chapters
