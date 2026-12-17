const API_URL = (import.meta.env.VITE_API_URL || '')
  .replace(/\/+$/, '')
  .replace(/\/api$/, '');

export async function api(path, options = {}) {
  const token = localStorage.getItem('vanikhata-token')
  const response = await fetch(`${API_URL}/api/${String(path).replace(/^\/+/, '').replace(/^api\/+/, '')}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    if (response.status === 401) {
      localStorage.removeItem('vanikhata-token')
      localStorage.removeItem('vanikhata-user')
      window.dispatchEvent(new Event('auth-expired'))
    }
    throw new Error(data.detail || `Request failed (${response.status})`)
  }
  return data
}

export function websocketUrl(path, token) {
  const origin = API_URL || window.location.origin
  const url = new URL(`/api${path}`, origin)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  url.searchParams.set('token', token)
  return url.toString()
}

export const money = value => `₹${Number(value || 0).toLocaleString('en-IN')}`
