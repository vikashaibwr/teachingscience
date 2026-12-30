import curriculum from './curriculum.json'

const pageModules = import.meta.glob('./science1-pages/*.json', { import: 'default' })
const loadedChapters = new Map()

async function loadScience1Chapter(chapterId) {
  if (loadedChapters.has(chapterId)) return loadedChapters.get(chapterId)
  const chapter = curriculum.chapters.find(item => item.id === chapterId)
  const loadPages = pageModules[`./science1-pages/${chapterId}.json`]
  if (!chapter || !loadPages) throw new Error(`Science 1 chapter "${chapterId}" is not available.`)
  const loaded = loadPages().then(pages => ({ ...chapter, pages }))
  loadedChapters.set(chapterId, loaded)
  try {
    const result = await loaded
    loadedChapters.set(chapterId, Promise.resolve(result))
    return result
  } catch (error) {
    loadedChapters.delete(chapterId)
    throw error
  }
}

function loadAllScience1Chapters() {
  return Promise.all(curriculum.chapters.map(chapter => loadScience1Chapter(chapter.id)))
}

export { loadAllScience1Chapters, loadScience1Chapter }
export default curriculum
