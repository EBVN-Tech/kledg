/**
 * Runs the synchronization of a connection and says whether the bank was read.
 * The route answers 200 even when the read failed: `success` of its body tells.
 */
export async function requestSync(integrationId: string): Promise<boolean> {
  try {
    const response = await fetch(`/api/integrations/${integrationId}/sync`, { method: 'POST' })
    if (!response.ok) return false
    const { success } = (await response.json()) as { success?: boolean }
    return success === true
  } catch {
    // The connection is saved: the caller says the read failed and how to run it again
    return false
  }
}
