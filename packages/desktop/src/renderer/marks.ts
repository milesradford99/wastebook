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
import { InputRule, Mark, markInputRule } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';
import { LINK } from './doc.ts';
import { linkBeforeEnd, linkOk } from './links.ts';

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

// Links (step 17). A link is a mark too: `link`, with its address as `href`
// (saved as the run's `h`). Only an http, https or mailto address (`linkOk`);
// anything else is never made into a link, and pasted HTML with one is read
// as plain text.
//
// Made three ways: type an address and then a space or Chinese punctuation
// (it becomes a link, as in Logseq and Notion); type '[words](address)' (the
// words become a link to it, as in Markdown); or select words and paste an
// address over them (paste.ts). ⌘-click (Ctrl-click off macOS) opens it in
// the system's browser, through the main process, which checks it again. A
// plain click only places the caret, so the words can still be edited.
// Typing at the end of a link does not extend it (inclusive: false).
const MD_LINK = /\[([^[\]\n]+)\]\(([^()\s]+)\)$/;

/** Set once the window is up (main.ts): opens a link outside the app. Until then, and in Node tests, nothing opens. */
export const linkOpener: { run: ((href: string) => void) | null } = { run: null };

export const Link = Mark.create({
  name: LINK,
  inclusive: false,
  addAttributes: () => ({
    href: {
      default: null,
      parseHTML: (el) => el.getAttribute('href'),
      renderHTML: (a) => ({ href: a.href as string, title: a.href as string }),
    },
  }),
  parseHTML: () => [{ tag: 'a[href]', getAttrs: (el) => (linkOk((el as HTMLElement).getAttribute('href')) ? null : false) }],
  renderHTML: ({ HTMLAttributes }) => ['a', { ...HTMLAttributes, rel: 'noopener noreferrer' }, 0],
  addInputRules() {
    return [
      new InputRule({
        find: MD_LINK,
        handler: ({ state, range, match }) => {
          const [, words, href] = match;
          if (!words || !linkOk(href)) return null;
          state.tr.replaceWith(range.from, range.to, state.schema.text(words, [this.type.create({ href })]));
          state.tr.removeStoredMark(this.type);
        },
      }),
      new InputRule({
        // Called with the line's words up to the caret and what was just typed.
        find: (text) => {
          const at = linkBeforeEnd(text);
          return at ? { index: at.from, text: text.slice(at.from), data: at } : null;
        },
        handler: ({ state, range, match }) => {
          const { href } = match.data as { href: string };
          state.tr.addMark(range.from, range.from + href.length, this.type.create({ href }));
        },
      }),
    ];
  },
  addProseMirrorPlugins: () => [
    new Plugin({
      props: {
        // ⌘-click on a link opens it; the click does nothing else.
        handleClick: (_view, _pos, event) => {
          if (!(event.metaKey || event.ctrlKey)) return false;
          const href = (event.target as HTMLElement | null)?.closest?.('a')?.getAttribute('href');
          if (!linkOk(href)) return false;
          linkOpener.run?.(href);
          return true;
        },
        // The browser itself never follows a link in the page (app.ts refuses it too).
        handleDOMEvents: { click: (_view, event) => { if ((event.target as HTMLElement | null)?.closest?.('a')) event.preventDefault(); return false; } },
      },
    }),
  ],
});
