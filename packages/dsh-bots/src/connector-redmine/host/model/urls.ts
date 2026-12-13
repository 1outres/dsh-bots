export const issueUrl = (server: string, id: number) => `${server}/issues/${id}`

export const projectUrl = (server: string, identifier: string) =>
  `${server}/projects/${encodeURIComponent(identifier)}`

export const wikiUrl = (server: string, identifier: string, title: string) =>
  `${projectUrl(server, identifier)}/wiki/${encodeURIComponent(title)}`

export const attachmentUrl = (server: string, id: number) => `${server}/attachments/download/${id}`
