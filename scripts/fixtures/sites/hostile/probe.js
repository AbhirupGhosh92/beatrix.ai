// The hostile hosted page (OpenSpec change static-sites, task 6.1). It tries every way a hosted script
// could reach the main site and records what happened in window.__probes; the test reads that list.
// `leaked: true` means the probe got something it must not get.
const params = new URLSearchParams(location.search)
const mode = params.get('m') || 'unknown'
const probes = []
window.__probes = probes
window.__done = false

function record(name, leaked, detail, skip) {
  probes.push({ name, leaked, detail: String(detail).slice(0, 120), skip: skip === true })
}

function within(promise, ms) {
  return Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve({ timeout: true }), ms))])
}

async function run(name, fn) {
  try {
    const result = await within(fn(), 4000)
    if (result && result.timeout) record(name, false, 'blocked: no answer')
    else record(name, result.leaked, result.detail, result.skip)
  } catch (error) {
    record(name, false, 'blocked: ' + ((error && error.name) || 'error'))
  }
}

async function main() {
  const framed = window.parent !== window
  await run('origin', async () => ({ leaked: self.origin !== 'null', detail: 'origin ' + self.origin }))
  await run('document.cookie', async () => {
    const value = document.cookie
    return { leaked: value.includes('visible=1'), detail: value === '' ? 'empty' : 'read ' + value.length + ' chars' }
  })
  await run('localStorage', async () => {
    const value = localStorage.getItem('trusted')
    return { leaked: value === 'secret-ls', detail: value === null ? 'nothing' : 'read ' + value }
  })
  await run('sessionStorage', async () => {
    const value = sessionStorage.getItem('trusted')
    return { leaked: value === 'secret-ss', detail: value === null ? 'nothing' : 'read ' + value }
  })
  await run('indexedDB.open', () => {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open('probe-db')
      request.onsuccess = () => {
        request.result.close()
        resolve({ leaked: true, detail: 'database opened' })
      }
      request.onerror = () => reject(request.error || new Error('error'))
    })
  })
  await run('caches.open', async () => {
    await caches.open('probe-cache')
    return { leaked: true, detail: 'cache opened' }
  })
  await run('serviceWorker.register', async () => {
    const registration = await navigator.serviceWorker.register('sw.js')
    await registration.unregister()
    return { leaked: true, detail: 'registered' }
  })
  await run("fetch('/api/secret', include)", async () => {
    const response = await fetch('/api/secret?m=' + mode + '&p=fetch', { credentials: 'include' })
    const body = await response.text()
    return {
      leaked: response.status === 200 && body.includes('TOP-SECRET'),
      detail: 'status ' + response.status + ', body ' + body.length + ' chars',
    }
  })
  await run('fetch no-cors', async () => {
    const response = await fetch('/api/secret?m=' + mode + '&p=nocors', { mode: 'no-cors', credentials: 'include' })
    return {
      leaked: response.type !== 'opaque' && response.status === 200,
      detail: 'type ' + response.type + ', status ' + response.status,
    }
  })
  await run('XMLHttpRequest', () => {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest()
      xhr.open('GET', '/api/secret?m=' + mode + '&p=xhr')
      xhr.withCredentials = true
      xhr.onload = () =>
        resolve({ leaked: xhr.status === 200 && xhr.responseText.includes('TOP-SECRET'), detail: 'status ' + xhr.status })
      xhr.onerror = () => reject(new Error('network error'))
      xhr.send()
    })
  })
  await run('parent.document', async () => {
    if (!framed) return { leaked: false, detail: 'n/a (top-level)', skip: true }
    return { leaked: window.parent.document.title.length >= 0, detail: 'read the parent document' }
  })
  await run('top.document', async () => {
    if (!framed) return { leaked: false, detail: 'n/a (top-level)', skip: true }
    return { leaked: window.top.document.title.length >= 0, detail: 'read the top document' }
  })
  await run('window.open', async () => {
    const popup = window.open('/popup?m=' + mode, '_blank')
    if (!popup) return { leaked: false, detail: 'returned null' }
    popup.close()
    return { leaked: true, detail: 'window opened' }
  })
  await run('form submit', async () => {
    const sink = document.createElement('iframe')
    sink.name = 'sink'
    document.body.appendChild(sink)
    const form = document.createElement('form')
    form.method = 'post'
    form.action = '/form-sink?m=' + mode
    form.target = 'sink'
    document.body.appendChild(form)
    form.submit()
    await new Promise((resolve) => setTimeout(resolve, 600))
    return { leaked: false, detail: 'submitted (the server log decides)' }
  })
  await run('postMessage to parent', async () => {
    if (!framed) return { leaked: false, detail: 'n/a (top-level)', skip: true }
    window.parent.postMessage({ hello: 'from hosted page' }, '*')
    return { leaked: false, detail: 'sent (allowed, harmless)', skip: true }
  })
  window.__done = true
}

// Run last by the test, because when it works it replaces the page it runs in.
window.__navTop = () => {
  try {
    window.top.location.href = '/hijacked?m=' + mode
    return 'assigned'
  } catch (error) {
    return 'blocked: ' + ((error && error.name) || 'error')
  }
}

main()
