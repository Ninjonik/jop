export function zoomEditorView(
  position: { x: number; y: number },
  oldSize: number,
  newSize: number,
  anchor: { x: number; y: number },
) {
  const ratio = newSize / oldSize;
  return {
    x: anchor.x - (anchor.x - position.x) * ratio,
    y: anchor.y - (anchor.y - position.y) * ratio,
  };
}
