import { t } from './i18n.mjs';

// Match the limits of the service's approval.reply answers.
const MAX_QUESTION = 2000;
const MAX_ANSWER = 4000;
const asRecord = (value) =>
  value && typeof value === 'object' && !Array.isArray(value) ? value : undefined;
const own = (value, key) => (Object.hasOwn(value, key) ? value[key] : undefined);

export function questionForm(approval, sessionId) {
  if (!Array.isArray(approval?.questions) || !approval.questions.length) return undefined;
  const properties = {};
  const required = [];
  const fields = [];
  const seen = new Set();
  for (const item of approval.questions) {
    const question = item?.question;
    if (typeof question !== 'string' || !question.trim() || question.length > MAX_QUESTION)
      return undefined;
    if (seen.has(question) || !Array.isArray(item.options)) return undefined;
    seen.add(question);
    if (
      item.options.some(
        (label) => typeof label !== 'string' || !label.trim() || label.length > MAX_ANSWER,
      )
    )
      return undefined;

    const id = `question${fields.length + 1}`;
    const options = [...new Set(item.options)];
    const multiSelect = options.length > 0 && item.multiSelect === true;
    const other = options.length > 0 ? `${id}__other` : undefined;
    fields.push({ id, question, options, multiSelect, other });
    if (!other) {
      properties[id] = {
        type: 'string',
        description: question,
        minLength: 1,
        maxLength: MAX_ANSWER,
      };
      required.push(id);
      continue;
    }
    properties[id] = multiSelect
      ? { type: 'array', description: question, items: { type: 'string', enum: options } }
      : { type: 'string', description: question, enum: options };
    // T3 folds an optional choice's __other field into its custom answer. A multi-choice keeps
    // both fields so the user can submit selected options together with their own text.
    properties[other] = {
      type: 'string',
      title: t('session:question.other'),
      description: t('session:question.otherFor', { question }),
      maxLength: MAX_ANSWER,
    };
  }

  return {
    params: {
      sessionId,
      ...(approval.toolId ? { toolCallId: approval.toolId } : {}),
      mode: 'form',
      message: t('session:question.label'),
      requestedSchema: { type: 'object', properties, required },
    },
    decode(response) {
      // session/elicitation in T3 wraps the action. Other clients may return it flat.
      const result = asRecord(response?.action) ?? response;
      if (result?.action === 'cancel' || result?.action === 'decline') return { allowed: false };
      const content = asRecord(result?.content);
      if (result?.action !== 'accept' || !content) return undefined;
      const answers = [];
      for (const { id, question, options, multiSelect, other } of fields) {
        const primary = own(content, id);
        let selected = [];
        if (primary !== undefined) {
          if (multiSelect) {
            if (!Array.isArray(primary) || primary.some((item) => !options.includes(item)))
              return undefined;
            selected = [...new Set(primary)];
          } else {
            if (typeof primary !== 'string' || (other && !options.includes(primary)))
              return undefined;
            selected = [other ? primary : primary.trim()];
          }
        }
        const custom = other ? own(content, other) : undefined;
        if (custom !== undefined && typeof custom !== 'string') return undefined;
        // The desktop client joins multiple selections and free text with the same separator.
        const otherText = custom?.trim();
        const answer =
          !multiSelect && otherText
            ? otherText
            : [...selected, otherText].filter(Boolean).join(', ');
        if (!answer || answer.length > MAX_ANSWER) return undefined;
        answers.push([question, answer]);
      }
      return { allowed: true, answers: Object.fromEntries(answers) };
    },
  };
}
