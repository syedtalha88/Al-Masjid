// F99, DECISIONS #248: `dir="auto"` on an element takes the direction of the first letter, so an Urdu text that begins
// with "10:00 AM" or a Latin name is laid out left to right. Text people typed is shown with <FreeText>; the fields
// (<TextField dir="auto">, <TextArea dir="auto">) work the direction out themselves and stay allowed.

/** @type {import('eslint').Rule.RuleModule} */
export const noAutoDirection = {
  meta: {
    type: 'problem',
    docs: { description: 'Show typed text with <FreeText> instead of dir="auto" (DECISIONS #248).' },
    schema: [],
    messages: {
      auto: 'dir="auto" goes by the first letter only. Show typed text with <FreeText> from @mc/ui/components, or set the direction of a known language with directionOf(locale).',
    },
  },
  create(context) {
    return {
      /** @param {any} node */
      JSXAttribute(node) {
        if (node.name.name !== 'dir' || node.value?.type !== 'Literal' || node.value.value !== 'auto') return;
        const element = node.parent.name;
        if (element.type === 'JSXIdentifier' && /^[a-z]/.test(element.name))
          context.report({ node, messageId: 'auto' });
      },
    };
  },
};
