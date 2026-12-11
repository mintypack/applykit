// A Draft button the owner pressed on the page, kept for the panel in session storage
export interface DraftRequest {
  frameId: number;
  id: string;
}

export function draftRequestKey(tabId: number): string {
  return `draftRequest:${tabId}`;
}
