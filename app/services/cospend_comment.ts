// Cospend's bill comment is a varchar(300).
const COMMENT_LIMIT = 300

export function cospendComment(
  reference: string,
  ordersUrl: string,
  lines: string[],
  total: number
) {
  function build(visible: string[]) {
    const older = total - visible.length
    const more = older > 0 ? [`+ ${older} earlier ${older === 1 ? 'order' : 'orders'}`] : []
    return [reference, ...visible, ...more, ordersUrl].join('\n')
  }
  // An unusually long public URL should never prevent the bill from syncing.
  if (build([]).length > COMMENT_LIMIT) ordersUrl = ''

  const visible: string[] = []
  for (const line of lines) {
    if (build([...visible, line]).length > COMMENT_LIMIT) break
    visible.push(line)
  }
  return build(visible).trimEnd()
}
