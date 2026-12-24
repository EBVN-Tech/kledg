export interface HelloAssoClientOptions {
  clientId: string
  clientSecret: string
  apiUrl?: string
  fetch?: typeof fetch
  now?: () => Date
}

export class HelloAssoClient {
  constructor(private readonly options: HelloAssoClientOptions) {}

  async getAccessToken(): Promise<string> {
    return ''
  }
}
