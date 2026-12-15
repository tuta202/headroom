/**
 * A student starting or finishing a question. This build collects nothing, so
 * this does nothing; the hook stays so a deployment that wants counts has one
 * place to add them (and the privacy page has to change with it).
 */
export function trackLearn(
  _event: 'learn_start' | 'learn_finish',
  _question: string,
): void {}
