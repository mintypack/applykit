// The text to show for a thrown value
export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
