const { readdirSync, statSync } = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const assert = require('node:assert/strict')

const apiDirectory = path.join(__dirname, '..', 'api')

function listFunctionFiles(directory) {
  return readdirSync(directory).flatMap(name => {
    const filePath = path.join(directory, name)
    const stat = statSync(filePath)
    if (stat.isDirectory()) {
      return name.startsWith('_') ? [] : listFunctionFiles(filePath)
    }
    return filePath.endsWith('.js') ? [filePath] : []
  })
}

test('Hobby deployment stays within Vercel’s 12 serverless function limit', () => {
  const functionFiles = listFunctionFiles(apiDirectory)
  assert.ok(functionFiles.length <= 12, `Found ${functionFiles.length} functions: ${functionFiles.join(', ')}`)
  assert.ok(functionFiles.some(filePath => filePath === path.join(apiDirectory, 'auth.js')))
  assert.ok(functionFiles.some(filePath => filePath === path.join(apiDirectory, 'course-content.js')))
})
