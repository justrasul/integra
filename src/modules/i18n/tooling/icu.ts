import {
  type LiteralElement,
  type MessageFormatElement,
  parse,
  TYPE,
} from '@formatjs/icu-messageformat-parser';
import { printAST } from '@formatjs/icu-messageformat-parser/printer.js';

// ICU MessageFormat 1 helpers shared by the pseudo-locale generator and the catalog linter.
// Everything works on the parser's AST, so ICU syntax (arguments, plural keywords, tags) is never
// touched by text transformations.

export type ArgumentType =
  | 'string'
  | 'number'
  | 'date'
  | 'time'
  | 'select'
  | 'plural'
  | 'selectordinal'
  | 'tag';

export interface Choice {
  argument: string;
  kind: 'select' | 'plural' | 'selectordinal';
  options: string[];
}

/** Parses without the parser's own "other" check so the linter can report it as its own error class. */
export function parseMessage(message: string): MessageFormatElement[] {
  return parse(message, { requiresOtherClause: false, shouldParseSkeletons: true });
}

export function printMessage(ast: MessageFormatElement[]): string {
  return printAST(ast);
}

function walk(ast: MessageFormatElement[], visit: (el: MessageFormatElement) => void): void {
  for (const el of ast) {
    visit(el);
    if (el.type === TYPE.select || el.type === TYPE.plural) {
      for (const option of Object.values(el.options)) walk(option.value, visit);
    } else if (el.type === TYPE.tag) {
      walk(el.children, visit);
    }
  }
}

function argumentType(el: MessageFormatElement): ArgumentType | undefined {
  switch (el.type) {
    case TYPE.argument:
      return 'string';
    case TYPE.number:
      return 'number';
    case TYPE.date:
      return 'date';
    case TYPE.time:
      return 'time';
    case TYPE.select:
      return 'select';
    case TYPE.plural:
      return el.pluralType === 'ordinal' ? 'selectordinal' : 'plural';
    case TYPE.tag:
      return 'tag';
    default:
      return undefined;
  }
}

/** Every argument and tag name with the set of ways the message uses it, e.g. count → {plural}. */
export function collectArguments(ast: MessageFormatElement[]): Map<string, Set<ArgumentType>> {
  const found = new Map<string, Set<ArgumentType>>();
  walk(ast, (el) => {
    const type = argumentType(el);
    if (!type || !('value' in el)) return;
    const types = found.get(el.value) ?? new Set<ArgumentType>();
    types.add(type);
    found.set(el.value, types);
  });
  return found;
}

/** Renders the argument map as a stable string such as "count:plural, name:string". */
export function describeArguments(args: Map<string, Set<ArgumentType>>): string {
  return [...args.entries()]
    .map(([name, types]) => `${name}:${[...types].sort().join('|')}`)
    .sort()
    .join(', ');
}

export function collectChoices(ast: MessageFormatElement[]): Choice[] {
  const choices: Choice[] = [];
  walk(ast, (el) => {
    if (el.type === TYPE.select) {
      choices.push({ argument: el.value, kind: 'select', options: Object.keys(el.options) });
    } else if (el.type === TYPE.plural) {
      choices.push({
        argument: el.value,
        kind: el.pluralType === 'ordinal' ? 'selectordinal' : 'plural',
        options: Object.keys(el.options),
      });
    }
  });
  return choices;
}

/** All literal text of the message (every branch), for "is there anything to translate" checks. */
export function literalText(ast: MessageFormatElement[]): string {
  let text = '';
  walk(ast, (el) => {
    if (el.type === TYPE.literal) text += `${el.value} `;
  });
  return text;
}

/** A deep copy of the AST with every literal passed through `transform`; ICU syntax is kept as is. */
export function mapLiterals(
  ast: MessageFormatElement[],
  transform: (text: string) => string,
): MessageFormatElement[] {
  return ast.map((el): MessageFormatElement => {
    switch (el.type) {
      case TYPE.literal: {
        const copy: LiteralElement = { type: TYPE.literal, value: transform(el.value) };
        return copy;
      }
      case TYPE.select:
      case TYPE.plural: {
        const options = Object.fromEntries(
          Object.entries(el.options).map(([key, option]) => [
            key,
            { value: mapLiterals(option.value, transform) },
          ]),
        );
        return { ...el, options };
      }
      case TYPE.tag:
        return { ...el, children: mapLiterals(el.children, transform) };
      default:
        return { ...el };
    }
  });
}

/** Adds the plural categories a locale needs but the message lacks, each a copy of `other`. */
export function completePluralCategories(
  ast: MessageFormatElement[],
  categoriesFor: (type: 'cardinal' | 'ordinal') => readonly string[],
): MessageFormatElement[] {
  return ast.map((el): MessageFormatElement => {
    if (el.type === TYPE.plural) {
      const options = Object.fromEntries(
        Object.entries(el.options).map(([key, option]) => [
          key,
          { value: completePluralCategories(option.value, categoriesFor) },
        ]),
      );
      const other = options.other;
      if (other) {
        for (const category of categoriesFor(el.pluralType === 'ordinal' ? 'ordinal' : 'cardinal')) {
          options[category] ??= { value: structuredClone(other.value) };
        }
      }
      return { ...el, options };
    }
    if (el.type === TYPE.select) {
      const options = Object.fromEntries(
        Object.entries(el.options).map(([key, option]) => [
          key,
          { value: completePluralCategories(option.value, categoriesFor) },
        ]),
      );
      return { ...el, options };
    }
    if (el.type === TYPE.tag) {
      return { ...el, children: completePluralCategories(el.children, categoriesFor) };
    }
    return el;
  });
}

/** CLDR plural categories that Intl knows for a locale. */
export function pluralCategoriesOf(locale: string, type: 'cardinal' | 'ordinal'): string[] {
  return [...new Intl.PluralRules(locale, { type }).resolvedOptions().pluralCategories];
}
