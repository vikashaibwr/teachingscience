const { test } = require('node:test')
const assert = require('node:assert/strict')
const { decodeImage } = require('../api/_lib/course-content/homework.cjs')

test('homework image decoding accepts supported signatures and rejects mismatches', () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff])
  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  const webp = Buffer.from('RIFF0000WEBP')

  assert.deepEqual(decodeImage('image/jpeg', jpeg.toString('base64')), jpeg)
  assert.deepEqual(decodeImage('image/png', png.toString('base64')), png)
  assert.deepEqual(decodeImage('image/webp', webp.toString('base64')), webp)
  assert.throws(() => decodeImage('image/png', jpeg.toString('base64')), /does not match/)
  assert.throws(() => decodeImage('image/svg+xml', '<svg/>'), /JPEG, PNG, or WebP/)
  assert.throws(() => decodeImage('image/png', 'not-base64'), /JPEG, PNG, or WebP/)
})
