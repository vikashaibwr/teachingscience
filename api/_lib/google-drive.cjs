const { createSign } = require('node:crypto')
const { HttpError } = require('./http.cjs')

const DRIVE_API = 'https://www.googleapis.com/drive/v3'
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const globalForDrive = globalThis

function requiredEnvironment(name) {
  const value = process.env[name]
  if (!value) throw new HttpError(503, `Google Drive is not configured: set ${name}.`)
  return value
}

function isConfigured(parentFolderEnvironmentVariable) {
  return Boolean(
    process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL &&
    process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY &&
    process.env[parentFolderEnvironmentVariable],
  )
}

function encodeBase64Url(value) {
  return Buffer.from(value).toString('base64url')
}

async function getAccessToken() {
  const cached = globalForDrive.scienceDriveAccessToken
  if (cached && cached.expiresAt > Date.now() + 60_000) return cached.value

  const clientEmail = requiredEnvironment('GOOGLE_SERVICE_ACCOUNT_EMAIL')
  const privateKey = requiredEnvironment('GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY').replace(/\\n/g, '\n')
  const issuedAt = Math.floor(Date.now() / 1000)
  const unsignedToken = [
    encodeBase64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' })),
    encodeBase64Url(JSON.stringify({
      iss: clientEmail,
      scope: 'https://www.googleapis.com/auth/drive',
      aud: TOKEN_URL,
      iat: issuedAt,
      exp: issuedAt + 3600,
    })),
  ].join('.')
  const signer = createSign('RSA-SHA256')
  signer.update(unsignedToken)
  const assertion = `${unsignedToken}.${signer.sign(privateKey, 'base64url')}`
  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  })
  if (!response.ok) throw new HttpError(503, 'Google Drive authentication failed. Check the server-side service account settings.')
  const tokenResult = await response.json()
  if (typeof tokenResult.access_token !== 'string' || !Number.isFinite(tokenResult.expires_in)) {
    throw new HttpError(503, 'Google Drive returned an invalid access token.')
  }
  globalForDrive.scienceDriveAccessToken = {
    value: tokenResult.access_token,
    expiresAt: Date.now() + tokenResult.expires_in * 1000,
  }
  return tokenResult.access_token
}

async function driveRequest(url, options = {}) {
  const token = await getAccessToken()
  const response = await fetch(url, {
    ...options,
    headers: {
      ...options.headers,
      Authorization: `Bearer ${token}`,
    },
  })
  if (!response.ok) {
    if (response.status === 404) return null
    throw new HttpError(502, `Google Drive request failed with status ${response.status}.`)
  }
  if (response.status === 204) return null
  return response.json()
}

async function findOrCreateFolder(name, parentId) {
  const escapedName = name.replace(/\\/g, '\\\\').replace(/'/g, "\\'")
  const query = [
    `'${parentId}' in parents`,
    `name = '${escapedName}'`,
    "mimeType = 'application/vnd.google-apps.folder'",
    'trashed = false',
  ].join(' and ')
  const search = await driveRequest(
    `${DRIVE_API}/files?q=${encodeURIComponent(query)}&pageSize=100&corpora=allDrives&includeItemsFromAllDrives=true&supportsAllDrives=true&fields=files(id,name)`,
  )
  const existing = search.files?.[0]
  if (existing?.id) return existing.id
  const folder = await driveRequest(`${DRIVE_API}/files?supportsAllDrives=true&fields=id`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name,
      mimeType: 'application/vnd.google-apps.folder',
      parents: [parentId],
    }),
  })
  if (!folder?.id) throw new HttpError(502, 'Google Drive did not create the requested folder.')
  return folder.id
}

async function getSharedDriveFolder(folderId) {
  const file = await driveRequest(
    `${DRIVE_API}/files/${encodeURIComponent(folderId)}?supportsAllDrives=true&fields=id,name,mimeType,trashed,driveId,capabilities(canAddChildren)`,
  )
  if (!file) throw new HttpError(404, 'The folder was not found or the service account cannot access it.')
  if (file.mimeType !== 'application/vnd.google-apps.folder' || file.trashed || !file.driveId ||
    !file.capabilities?.canAddChildren) {
    throw new HttpError(400, 'Choose an active Shared Drive folder where the service account can add files.')
  }
  return { id: file.id, name: file.name, driveId: file.driveId }
}

async function uploadFile({ name, mimeType, data, parentId }) {
  const form = new FormData()
  form.append('metadata', new Blob([JSON.stringify({
    name,
    mimeType,
    parents: [parentId],
  })], { type: 'application/json' }))
  form.append('file', new Blob([data], { type: mimeType }), name)
  const uploaded = await driveRequest(
    `${DRIVE_UPLOAD_API}/files?uploadType=multipart&supportsAllDrives=true&fields=id,name,webViewLink`,
    { method: 'POST', body: form },
  )
  if (!uploaded?.id) throw new HttpError(502, 'Google Drive did not return the uploaded file.')
  return { id: uploaded.id, name: uploaded.name, webViewLink: uploaded.webViewLink || '' }
}

async function deleteFile(fileId) {
  const result = await driveRequest(`${DRIVE_API}/files/${encodeURIComponent(fileId)}?supportsAllDrives=true`, {
    method: 'DELETE',
  })
  return result
}

module.exports = {
  deleteFile,
  findOrCreateFolder,
  getSharedDriveFolder,
  isConfigured,
  requiredEnvironment,
  uploadFile,
}
