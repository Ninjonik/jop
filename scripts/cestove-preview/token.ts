export async function getDisToken() {
  return 'isolated-preview';
}
export async function disFetch<T>(): Promise<T> {
  throw new Error('Isolated preview: no remote DIS reads.');
}
