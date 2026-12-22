/** What to paste where, for each AI client, so it can read this Pulse. */
export type ClientId = 'claude-code' | 'codex' | 'cursor' | 'copilot' | 'gemini' | 'claude' | 'chatgpt' | 'other'

export interface Client {
  id: ClientId
  label: string
  /** Name the Skills installer knows it by. */
  agent?: string
  /** File the snippet goes into; without it the snippet is a command. */
  file?: string
  /** Runs on the vendor's servers, so Pulse must be reachable from the internet. */
  hosted?: boolean
  snippet?: (url: string, key: string) => string
}

const json = (value: unknown) => JSON.stringify(value, null, 2)
const bearer = (key: string) => ({ Authorization: `Bearer ${key}` })

export const CLIENTS: Client[] = [
  {
    id: 'claude-code',
    label: 'Claude Code',
    agent: 'claude-code',
    snippet: (url, key) => `claude mcp add --transport http pulse ${url} --header "Authorization: Bearer ${key}"`,
  },
  {
    id: 'codex',
    label: 'Codex',
    agent: 'codex',
    file: '~/.codex/config.toml',
    snippet: (url, key) => `[mcp_servers.pulse]\nurl = "${url}"\nhttp_headers = { "Authorization" = "Bearer ${key}" }`,
  },
  {
    id: 'cursor',
    label: 'Cursor',
    agent: 'cursor',
    file: '~/.cursor/mcp.json',
    snippet: (url, key) => json({ mcpServers: { pulse: { url, headers: bearer(key) } } }),
  },
  {
    id: 'copilot',
    label: 'VS Code Copilot',
    agent: 'github-copilot',
    file: '~/.copilot/mcp-config.json',
    snippet: (url, key) => json({ mcpServers: { pulse: { type: 'http', url, headers: bearer(key) } } }),
  },
  {
    id: 'gemini',
    label: 'Gemini CLI',
    agent: 'gemini-cli',
    snippet: (url, key) => `gemini mcp add --transport http --header "Authorization: Bearer ${key}" pulse ${url}`,
  },
  {
    id: 'claude',
    label: 'Claude',
    hosted: true,
    snippet: (url, key) => `${url}\nAuthorization: Bearer ${key}`,
  },
  // Only signs in with OAuth, which Pulse does not offer: the page says what to do instead.
  { id: 'chatgpt', label: 'ChatGPT' },
  {
    id: 'other',
    label: '',
    agent: 'universal',
    snippet: (url, key) => json({ mcpServers: { pulse: { type: 'http', url, headers: bearer(key) } } }),
  },
]

/** Addresses only this computer or network can open. */
export const isPrivateHost = (host: string) =>
  /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[::1\])|\.(local|lan|internal)$/.test(host)
