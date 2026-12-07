// Inline formatting (step 16d): bold, italic, strikethrough, inline code.
// Each is a mark on a stretch of a line's text, saved as the marks of a run
// of the block's content (core/content.ts), never as '**' in the text.
//
// Typed the way Markdown writes them, and the markers go: '**粗体**',
// '*斜体*' or '_斜体_', '~~删除~~', '`代码`'. Unlike Tiptap's own rules,
// these need no space before the opening marker, so they work right after a
// Chinese character ("今天**很重要**"). A marker inside a word of Latin
// letters or digits ('snake_case_name') is just text. Or with keys: ⌘B, ⌘I,
// ⌘E (code, as in Notion and Slack), ⌘⇧S (strikethrough, as in Notion).
//
// Code takes no other marks, and the markers do nothing inside it, so
// '**' in a code span stays as written.
import { Mark, markInputRule } from '@tiptap/core';

// Opening marker not right after another of its kind (or, for '*' and '_',
// after a Latin letter or a digit: a Chinese character is fine); no space just inside either marker; the closing
// marker is what was just typed. The last group is the text that gets the mark.
const BOLD = /(?<!\*)\*\*([^*\s](?:[^*]*[^*\s])?)\*\*$/;
const ITALIC_STAR = /(?<![*\p{Script=Latin}\p{N}])\*([^*\s](?:[^*]*[^*\s])?)\*$/u;
const ITALIC_UNDERSCORE = /(?<![_\p{Script=Latin}\p{N}])_([^_\s](?:[^_]*[^_\s])?)_$/u;
const STRIKE = /(?<!~)~~([^~\s](?:[^~]*[^~\s])?)~~$/;
const CODE = /(?<!`)`([^`]+)`$/;

/** The input rules' patterns, for tests. */
export const MARK_PATTERNS = { BOLD, ITALIC_STAR, ITALIC_UNDERSCORE, STRIKE, CODE };

export const Bold = Mark.create({
  name: 'bold',
  parseHTML: () => [{ tag: 'strong' }, { tag: 'b' }],
  renderHTML: () => ['strong', 0],
  addKeyboardShortcuts() { return { 'Mod-b': () => this.editor.commands.toggleMark(this.name) }; },
  addInputRules() { return [markInputRule({ find: BOLD, type: this.type })]; },
});

export const Italic = Mark.create({
  name: 'italic',
  parseHTML: () => [{ tag: 'em' }, { tag: 'i' }],
  renderHTML: () => ['em', 0],
  addKeyboardShortcuts() { return { 'Mod-i': () => this.editor.commands.toggleMark(this.name) }; },
  addInputRules() { return [markInputRule({ find: ITALIC_STAR, type: this.type }), markInputRule({ find: ITALIC_UNDERSCORE, type: this.type })]; },
});

export const Strike = Mark.create({
  name: 'strike',
  parseHTML: () => [{ tag: 's' }, { tag: 'del' }, { tag: 'strike' }],
  renderHTML: () => ['s', 0],
  addKeyboardShortcuts() { return { 'Mod-Shift-s': () => this.editor.commands.toggleMark(this.name) }; },
  addInputRules() { return [markInputRule({ find: STRIKE, type: this.type })]; },
});

export const Code = Mark.create({
  name: 'code',
  excludes: '_', // no bold or italic inside code
  code: true, // and no input rules: '**' typed in code stays as written
  parseHTML: () => [{ tag: 'code' }],
  renderHTML: () => ['code', 0],
  addKeyboardShortcuts() { return { 'Mod-e': () => this.editor.commands.toggleMark(this.name) }; },
  addInputRules() { return [markInputRule({ find: CODE, type: this.type })]; },
});

/** The marks, in the order of MARKS (rows.ts): the schema ranks marks in this order. */
export const Marks = [Bold, Italic, Strike, Code];
