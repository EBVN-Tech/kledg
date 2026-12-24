import type { ProviderAccount, ProviderTransaction } from '../types'
import type { HelloAssoClientOptions } from './client'

export class HelloAssoProvider {
  constructor(
    private readonly credentials: HelloAssoClientOptions,
    private readonly config: unknown,
  ) {}

  async listAccounts(): Promise<ProviderAccount[]> {
    return []
  }

  async syncTransactions(_accountExternalId: string, _since?: Date): Promise<ProviderTransaction[]> {
    return []
  }
}
