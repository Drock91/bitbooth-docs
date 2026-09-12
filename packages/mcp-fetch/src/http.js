export async function responseJson(response) {
  if (typeof response?.json === 'function') return response.json();
  const text = typeof response?.text === 'function' ? await response.text() : '';
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}

export function responseHeader(response, name) {
  if (typeof response?.headers?.get === 'function') return response.headers.get(name);
  const headers = response?.headers ?? {};
  return headers[name] ?? headers[name.toLowerCase()] ?? headers[name.toUpperCase()] ?? null;
}
