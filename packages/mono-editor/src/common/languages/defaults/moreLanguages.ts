import { createRegexTokensProvider } from '../tokenization/createRegexTokensProvider';
import type { MonoTokensProvider } from '../tokenization/TokensProvider';
import { languages } from '../tokenization/TokensProvider';

/**
 * Extended Built-in Languages pack (30+ languages) — linear-time, ReDoS-safe regex tokenizers.
 */

const C_BLOCK_COMMENTS = [
  { pattern: /[\s\S]*?\*\//, type: 'comment', whenState: 1, nextState: 0 },
  { pattern: /[\s\S]+/, type: 'comment', whenState: 1, nextState: 1 },
  { pattern: /\/\/.*/, type: 'comment' },
  { pattern: /\/\*[\s\S]*?\*\//, type: 'comment' },
  { pattern: /\/\*[\s\S]*/, type: 'comment', nextState: 1 },
] as const;

export function createCSharpTokensProvider(languageId = 'csharp'): MonoTokensProvider {
  return createRegexTokensProvider({
    languageId,
    keywords: [
      'abstract', 'as', 'async', 'await', 'base', 'bool', 'break', 'byte', 'case', 'catch',
      'char', 'checked', 'class', 'const', 'continue', 'decimal', 'default', 'delegate', 'do',
      'double', 'else', 'enum', 'event', 'explicit', 'extern', 'false', 'finally', 'fixed',
      'float', 'for', 'foreach', 'get', 'global', 'goto', 'if', 'implicit', 'in', 'init', 'int',
      'interface', 'internal', 'is', 'lock', 'long', 'namespace', 'new', 'notnull', 'null',
      'object', 'operator', 'out', 'override', 'params', 'partial', 'private', 'protected',
      'public', 'readonly', 'record', 'ref', 'required', 'return', 'sbyte', 'sealed', 'set',
      'short', 'sizeof', 'stackalloc', 'static', 'string', 'struct', 'switch', 'this', 'throw',
      'true', 'try', 'typeof', 'uint', 'ulong', 'unchecked', 'unsafe', 'ushort', 'using', 'var',
      'virtual', 'void', 'volatile', 'when', 'where', 'while', 'with', 'yield',
    ],
    initialState: 0,
    rules: [
      ...C_BLOCK_COMMENTS,
      { pattern: /#\s*(?:if|else|elif|endif|region|endregion|pragma|define|undef|nullable|warning|error)\b.*/, type: 'macro' },
      { pattern: /\[[A-Za-z_][A-Za-z0-9_.]*(?:\([^)]*\))?\]/, type: 'decorator' },
      { pattern: /\$?@"(?:""|[^"])*"/, type: 'string' },
      { pattern: /\$?"(?:\\.|[^"\\])*"/, type: 'string' },
      { pattern: /'(?:\\.|[^'\\])'/, type: 'string' },
      { pattern: /0[xX][0-9a-fA-F_]+[uUlL]*|0[bB][01_]+|\d[\d_]*(?:\.[\d_]+)?(?:[eE][+-]?\d+)?[fFdDmMuUlL]*/, type: 'number' },
      { pattern: /\b(?:Task|ValueTask|List|Dictionary|IEnumerable|IList|Action|Func|Span|Memory|String|Object|Exception|Console|[A-Z][A-Za-z0-9_]*)\b/, type: 'type' },
      { pattern: /=>|\?\?=?|\?\.|::|==|!=|<=|>=|&&|\|\||[+\-*/%&|^!<>]=?/, type: 'operator' },
    ],
  });
}

export function createDartTokensProvider(languageId = 'dart'): MonoTokensProvider {
  return createRegexTokensProvider({
    languageId,
    keywords: [
      'abstract', 'as', 'assert', 'async', 'await', 'base', 'break', 'case', 'catch', 'class',
      'const', 'continue', 'covariant', 'default', 'deferred', 'do', 'dynamic', 'else', 'enum',
      'export', 'extends', 'extension', 'external', 'factory', 'false', 'final', 'finally',
      'for', 'Function', 'get', 'hide', 'if', 'implements', 'import', 'in', 'interface', 'is',
      'late', 'library', 'mixin', 'new', 'null', 'of', 'on', 'operator', 'part', 'required',
      'rethrow', 'return', 'sealed', 'set', 'show', 'static', 'super', 'switch', 'sync', 'this',
      'throw', 'true', 'try', 'typedef', 'var', 'void', 'when', 'while', 'with', 'yield',
    ],
    initialState: 0,
    rules: [
      ...C_BLOCK_COMMENTS,
      { pattern: /@[A-Za-z_][A-Za-z0-9_]*/, type: 'decorator' },
      { pattern: /r?"(?:\\.|[^"\\])*"/, type: 'string' },
      { pattern: /r?'(?:\\.|[^'\\])*'/, type: 'string' },
      { pattern: /0[xX][0-9a-fA-F]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/, type: 'number' },
      { pattern: /\b(?:int|double|num|bool|String|List|Map|Set|Future|Stream|Widget|State|BuildContext|Object|Never|[A-Z][A-Za-z0-9_]*)\b/, type: 'type' },
      { pattern: /=>|\?\?=?|\?\.|\.\.\.?|==|!=|<=|>=|&&|\|\||~\/|[+\-*/%&|^!<>]=?/, type: 'operator' },
    ],
  });
}

export function createScalaTokensProvider(languageId = 'scala'): MonoTokensProvider {
  return createRegexTokensProvider({
    languageId,
    keywords: [
      'abstract', 'case', 'catch', 'class', 'def', 'derives', 'do', 'else', 'end', 'enum',
      'export', 'extends', 'extension', 'false', 'final', 'finally', 'for', 'forSome', 'given',
      'if', 'implicit', 'import', 'inline', 'lazy', 'match', 'new', 'null', 'object', 'opaque',
      'open', 'override', 'package', 'private', 'protected', 'return', 'sealed', 'super', 'then',
      'this', 'throw', 'trait', 'transparent', 'true', 'try', 'type', 'using', 'val', 'var',
      'while', 'with', 'yield',
    ],
    initialState: 0,
    rules: [
      ...C_BLOCK_COMMENTS,
      { pattern: /@[A-Za-z_][A-Za-z0-9_]*/, type: 'decorator' },
      { pattern: /[sfraw]?"(?:\\.|[^"\\])*"/, type: 'string' },
      { pattern: /'(?:\\.|[^'\\])'/, type: 'string' },
      { pattern: /0[xX][0-9a-fA-F_]+[lL]?|\d[\d_]*(?:\.[\d_]+)?(?:[eE][+-]?\d+)?[fFdDlL]?/, type: 'number' },
      { pattern: /\b(?:Any|AnyVal|AnyRef|Unit|Boolean|Byte|Short|Int|Long|Float|Double|Char|String|Option|Some|None|Either|Try|Future|List|Seq|Map|Set|[A-Z][A-Za-z0-9_]*)\b/, type: 'type' },
      { pattern: /=>|<-|<:|>:|::|==|!=|<=|>=|&&|\|\||[+\-*/%&|^!<>]=?/, type: 'operator' },
    ],
  });
}

export function createLuaTokensProvider(languageId = 'lua'): MonoTokensProvider {
  return createRegexTokensProvider({
    languageId,
    keywords: [
      'and', 'break', 'do', 'else', 'elseif', 'end', 'false', 'for', 'function', 'goto', 'if',
      'in', 'local', 'nil', 'not', 'or', 'repeat', 'return', 'then', 'true', 'until', 'while',
    ],
    initialState: 0,
    rules: [
      { pattern: /[\s\S]*?\]\]/, type: 'comment', whenState: 1, nextState: 0 },
      { pattern: /[\s\S]+/, type: 'comment', whenState: 1, nextState: 1 },
      { pattern: /--\[\[[\s\S]*?\]\]/, type: 'comment' },
      { pattern: /--\[\[[\s\S]*/, type: 'comment', nextState: 1 },
      { pattern: /--.*/, type: 'comment' },
      { pattern: /"(?:\\.|[^"\\])*"/, type: 'string' },
      { pattern: /'(?:\\.|[^'\\])*'/, type: 'string' },
      { pattern: /0[xX][0-9a-fA-F]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/, type: 'number' },
      { pattern: /\b(?:print|pairs|ipairs|next|type|tonumber|tostring|require|pcall|xpcall|error|assert|select|setmetatable|getmetatable|table|string|math|io|os|coroutine)\b/, type: 'function' },
      { pattern: /\.\.\.?|==|~=|<=|>=|\/\/|[+\-*/%^#<>:=]/, type: 'operator' },
    ],
  });
}

export function createPerlTokensProvider(languageId = 'perl'): MonoTokensProvider {
  return createRegexTokensProvider({
    languageId,
    keywords: [
      'and', 'cmp', 'continue', 'CORE', 'do', 'else', 'elsif', 'eq', 'eval', 'for', 'foreach',
      'ge', 'given', 'goto', 'gt', 'if', 'last', 'le', 'local', 'lt', 'my', 'ne', 'next', 'no',
      'not', 'or', 'our', 'package', 'redo', 'require', 'return', 'say', 'state', 'sub', 'undef',
      'unless', 'until', 'use', 'when', 'while', 'xor', 'print', 'printf', 'die', 'warn', 'shift',
      'push', 'pop', 'unshift', 'splice', 'split', 'join', 'map', 'grep', 'sort', 'chomp',
    ],
    initialState: 0,
    rules: [
      { pattern: /#.*/, type: 'comment' },
      { pattern: /"(?:\\.|[^"\\])*"/, type: 'string' },
      { pattern: /'(?:\\.|[^'\\])*'/, type: 'string' },
      { pattern: /[$@%][A-Za-z_][A-Za-z0-9_:]*/, type: 'variable' },
      { pattern: /0[xX][0-9a-fA-F_]+|\d[\d_]*(?:\.[\d_]+)?(?:[eE][+-]?\d+)?/, type: 'number' },
      { pattern: /->|=>|=~|!~|::|\.\.\.?|==|!=|<=|>=|<=>|&&|\|\||[+\-*/%&|^!<>]=?/, type: 'operator' },
    ],
  });
}

export function createRTokensProvider(languageId = 'r'): MonoTokensProvider {
  return createRegexTokensProvider({
    languageId,
    keywords: [
      'if', 'else', 'repeat', 'while', 'function', 'for', 'in', 'next', 'break',
      'TRUE', 'FALSE', 'NULL', 'Inf', 'NaN', 'NA', 'NA_integer_', 'NA_real_', 'NA_complex_',
      'NA_character_', 'library', 'require', 'return', 'source',
    ],
    initialState: 0,
    rules: [
      { pattern: /#.*/, type: 'comment' },
      { pattern: /"(?:\\.|[^"\\])*"/, type: 'string' },
      { pattern: /'(?:\\.|[^'\\])*'/, type: 'string' },
      { pattern: /0[xX][0-9a-fA-F]+[lL]?|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?[iL]?/, type: 'number' },
      { pattern: /%[A-Za-z0-9_.><|*-]+%/, type: 'operator' },
      { pattern: /<-|<<-|->|->>|\|>|:::?|==|!=|<=|>=|&&|\|\||[+\-*/^$!<>~:=]/, type: 'operator' },
    ],
  });
}

export function createElixirTokensProvider(languageId = 'elixir'): MonoTokensProvider {
  return createRegexTokensProvider({
    languageId,
    keywords: [
      'after', 'alias', 'and', 'case', 'catch', 'cond', 'def', 'defdelegate', 'defexception',
      'defguard', 'defguardp', 'defimpl', 'defmacro', 'defmacrop', 'defmodule', 'defoverridable',
      'defp', 'defprotocol', 'defstruct', 'do', 'else', 'end', 'false', 'fn', 'for', 'if',
      'import', 'in', 'nil', 'not', 'or', 'quote', 'raise', 'receive', 'require', 'rescue',
      'super', 'throw', 'true', 'try', 'unless', 'unquote', 'use', 'when', 'with',
    ],
    initialState: 0,
    rules: [
      { pattern: /#.*/, type: 'comment' },
      { pattern: /@[a-z_][a-zA-Z0-9_]*/, type: 'decorator' },
      { pattern: /"(?:\\.|[^"\\])*"/, type: 'string' },
      { pattern: /'(?:\\.|[^'\\])*'/, type: 'string' },
      { pattern: /:[A-Za-z_][A-Za-z0-9_@]*[!?]?/, type: 'constant' },
      { pattern: /0[xX][0-9a-fA-F_]+|0[bB][01_]+|\d[\d_]*(?:\.[\d_]+)?(?:[eE][+-]?\d+)?/, type: 'number' },
      { pattern: /\b[A-Z][A-Za-z0-9_.]*\b/, type: 'type' },
      { pattern: /\|>|->|<-|<>|\+\+|--|===|!==|==|!=|<=|>=|&&|\|\||[+\-*/%&|^!<>]=?/, type: 'operator' },
    ],
  });
}

export function createHaskellTokensProvider(languageId = 'haskell'): MonoTokensProvider {
  return createRegexTokensProvider({
    languageId,
    keywords: [
      'as', 'case', 'class', 'data', 'default', 'deriving', 'do', 'else', 'forall', 'foreign',
      'hiding', 'if', 'import', 'in', 'infix', 'infixl', 'infixr', 'instance', 'let', 'mdo',
      'module', 'newtype', 'of', 'proc', 'qualified', 'rec', 'then', 'type', 'where',
    ],
    initialState: 0,
    rules: [
      { pattern: /[\s\S]*?-\}/, type: 'comment', whenState: 1, nextState: 0 },
      { pattern: /[\s\S]+/, type: 'comment', whenState: 1, nextState: 1 },
      { pattern: /\{-[\s\S]*?-\}/, type: 'comment' },
      { pattern: /\{-[\s\S]*/, type: 'comment', nextState: 1 },
      { pattern: /--.*/, type: 'comment' },
      { pattern: /"(?:\\.|[^"\\])*"/, type: 'string' },
      { pattern: /'(?:\\.|[^'\\])'/, type: 'string' },
      { pattern: /0[xX][0-9a-fA-F]+|0[oO][0-7]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/, type: 'number' },
      { pattern: /\b[A-Z][A-Za-z0-9_']*\b/, type: 'type' },
      { pattern: /::|->|<-|=>|\+\+|>>=|>>|<\$>|<\*>|==|\/=|<=|>=|&&|\|\||[+\-*/.$:<>|=\\]/, type: 'operator' },
    ],
  });
}

export function createClojureTokensProvider(languageId = 'clojure'): MonoTokensProvider {
  return createRegexTokensProvider({
    languageId,
    keywords: [
      'def', 'defn', 'defn-', 'defmacro', 'defmulti', 'defmethod', 'defprotocol', 'defrecord',
      'deftype', 'defonce', 'ns', 'let', 'letfn', 'fn', 'if', 'if-not', 'if-let', 'when',
      'when-not', 'when-let', 'cond', 'case', 'do', 'loop', 'recur', 'try', 'catch', 'finally',
      'throw', 'new', 'set!', 'quote', 'var', 'true', 'false', 'nil', 'and', 'or', 'not',
      'for', 'doseq', 'dotimes', 'while', 'require', 'import', 'refer', 'use',
    ],
    initialState: 0,
    rules: [
      { pattern: /;.*/, type: 'comment' },
      { pattern: /"(?:\\.|[^"\\])*"/, type: 'string' },
      { pattern: /::?[A-Za-z0-9_*+!?/-]+/, type: 'constant' },
      { pattern: /\\[A-Za-z0-9]+/, type: 'string' },
      { pattern: /0[xX][0-9a-fA-F]+|[+-]?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?[MN]?/, type: 'number' },
      { pattern: /#\{|\^|@|~@|~|'|`|->|->>/, type: 'operator' },
    ],
  });
}

export function createZigTokensProvider(languageId = 'zig'): MonoTokensProvider {
  return createRegexTokensProvider({
    languageId,
    keywords: [
      'addrspace', 'align', 'allowzero', 'and', 'anyframe', 'anytype', 'asm', 'async', 'await',
      'break', 'callconv', 'catch', 'comptime', 'const', 'continue', 'defer', 'else', 'enum',
      'errdefer', 'error', 'export', 'extern', 'false', 'fn', 'for', 'if', 'inline', 'linksection',
      'noalias', 'noinline', 'nosuspend', 'null', 'opaque', 'or', 'orelse', 'packed', 'pub',
      'resume', 'return', 'struct', 'suspend', 'switch', 'test', 'threadlocal', 'true', 'try',
      'undefined', 'union', 'unreachable', 'var', 'volatile', 'while',
    ],
    initialState: 0,
    rules: [
      { pattern: /\/\/.*/, type: 'comment' },
      { pattern: /@[A-Za-z_][A-Za-z0-9_]*/, type: 'macro' },
      { pattern: /"(?:\\.|[^"\\])*"/, type: 'string' },
      { pattern: /'(?:\\.|[^'\\])'/, type: 'string' },
      { pattern: /0[xX][0-9a-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|\d[\d_]*(?:\.[\d_]+)?(?:[eE][+-]?\d+)?/, type: 'number' },
      { pattern: /\b(?:void|bool|noreturn|type|anyerror|comptime_int|comptime_float|usize|isize|f16|f32|f64|f128|[ui]\d+|[A-Z][A-Za-z0-9_]*)\b/, type: 'type' },
      { pattern: /=>|\.\.\.?|\+\+|\*\*|==|!=|<=|>=|[+\-*/%&|^!<>]=?/, type: 'operator' },
    ],
  });
}

export function createNimTokensProvider(languageId = 'nim'): MonoTokensProvider {
  return createRegexTokensProvider({
    languageId,
    keywords: [
      'addr', 'and', 'as', 'asm', 'bind', 'block', 'break', 'case', 'cast', 'concept', 'const',
      'continue', 'converter', 'defer', 'discard', 'distinct', 'div', 'do', 'elif', 'else',
      'end', 'enum', 'except', 'export', 'finally', 'for', 'from', 'func', 'if', 'import', 'in',
      'include', 'interface', 'is', 'isnot', 'iterator', 'let', 'macro', 'method', 'mixin', 'mod',
      'nil', 'not', 'notin', 'object', 'of', 'or', 'out', 'proc', 'ptr', 'raise', 'ref', 'return',
      'shl', 'shr', 'static', 'template', 'try', 'tuple', 'type', 'using', 'var', 'when', 'while',
      'xor', 'yield', 'true', 'false',
    ],
    initialState: 0,
    rules: [
      { pattern: /#.*/, type: 'comment' },
      { pattern: /\{\.[\s\S]*?\.\}/, type: 'decorator' },
      { pattern: /r?"(?:\\.|[^"\\])*"/, type: 'string' },
      { pattern: /'(?:\\.|[^'\\])'/, type: 'string' },
      { pattern: /0[xX][0-9a-fA-F_]+|0[bB][01_]+|\d[\d_]*(?:\.[\d_]+)?(?:[eE][+-]?\d+)?(?:'?[iuf]\d+)?/, type: 'number' },
      { pattern: /\b(?:int|int8|int16|int32|int64|uint|float|float32|float64|bool|char|string|seq|array|openArray|Table|Option|[A-Z][A-Za-z0-9_]*)\b/, type: 'type' },
      { pattern: /\.\.<?|==|!=|<=|>=|->|[+\-*/%&|^!<>:=]/, type: 'operator' },
    ],
  });
}

export function createOCamlTokensProvider(languageId = 'ocaml'): MonoTokensProvider {
  return createRegexTokensProvider({
    languageId,
    keywords: [
      'and', 'as', 'assert', 'asr', 'begin', 'class', 'constraint', 'do', 'done', 'downto',
      'else', 'end', 'exception', 'external', 'false', 'for', 'fun', 'function', 'functor',
      'if', 'in', 'include', 'inherit', 'initializer', 'land', 'lazy', 'let', 'lor', 'lsl',
      'lsr', 'lxor', 'match', 'method', 'mod', 'module', 'mutable', 'new', 'nonrec', 'object',
      'of', 'open', 'or', 'private', 'rec', 'sig', 'struct', 'then', 'to', 'true', 'try',
      'type', 'val', 'virtual', 'when', 'while', 'with',
    ],
    initialState: 0,
    rules: [
      { pattern: /[\s\S]*?\*\)/, type: 'comment', whenState: 1, nextState: 0 },
      { pattern: /[\s\S]+/, type: 'comment', whenState: 1, nextState: 1 },
      { pattern: /\(\*[\s\S]*?\*\)/, type: 'comment' },
      { pattern: /\(\*[\s\S]*/, type: 'comment', nextState: 1 },
      { pattern: /"(?:\\.|[^"\\])*"/, type: 'string' },
      { pattern: /'(?:\\.|[^'\\])'/, type: 'string' },
      { pattern: /'[a-z_][a-zA-Z0-9_]*/, type: 'type' },
      { pattern: /0[xX][0-9a-fA-F_]+|\d[\d_]*(?:\.[\d_]+)?(?:[eE][+-]?\d+)?/, type: 'number' },
      { pattern: /\b[A-Z][A-Za-z0-9_']*\b/, type: 'type' },
      { pattern: /->|<-|\|>|::|;;|:=|<>|<=|>=|&&|\|\||[+\-*/.@<>:=|]/, type: 'operator' },
    ],
  });
}

export function createFSharpTokensProvider(languageId = 'fsharp'): MonoTokensProvider {
  return createRegexTokensProvider({
    languageId,
    keywords: [
      'abstract', 'and', 'as', 'assert', 'base', 'begin', 'class', 'default', 'delegate', 'do',
      'done', 'downcast', 'downto', 'elif', 'else', 'end', 'exception', 'extern', 'false',
      'finally', 'for', 'fun', 'function', 'global', 'if', 'in', 'inherit', 'inline', 'interface',
      'internal', 'lazy', 'let', 'let!', 'match', 'member', 'module', 'mutable', 'namespace',
      'new', 'null', 'of', 'open', 'or', 'override', 'private', 'public', 'rec', 'return',
      'return!', 'select', 'static', 'struct', 'then', 'to', 'true', 'try', 'type', 'upcast',
      'use', 'use!', 'val', 'void', 'when', 'while', 'with', 'yield', 'yield!', 'async', 'task',
    ],
    initialState: 0,
    rules: [
      { pattern: /[\s\S]*?\*\)/, type: 'comment', whenState: 1, nextState: 0 },
      { pattern: /[\s\S]+/, type: 'comment', whenState: 1, nextState: 1 },
      { pattern: /\/\/.*/, type: 'comment' },
      { pattern: /\(\*[\s\S]*?\*\)/, type: 'comment' },
      { pattern: /\(\*[\s\S]*/, type: 'comment', nextState: 1 },
      { pattern: /\[<[^\]]*>\]/, type: 'decorator' },
      { pattern: /\$?@?"(?:\\.|[^"\\])*"/, type: 'string' },
      { pattern: /'(?:\\.|[^'\\])'/, type: 'string' },
      { pattern: /0[xX][0-9a-fA-F_]+|\d[\d_]*(?:\.[\d_]+)?(?:[eE][+-]?\d+)?[fFmMuUlL]*/, type: 'number' },
      { pattern: /\b[A-Z][A-Za-z0-9_]*\b/, type: 'type' },
      { pattern: /\|>|<\||->|<-|::|<>|<=|>=|&&|\|\||[+\-*/%<>:=|]/, type: 'operator' },
    ],
  });
}

export function createErlangTokensProvider(languageId = 'erlang'): MonoTokensProvider {
  return createRegexTokensProvider({
    languageId,
    keywords: [
      'after', 'and', 'andalso', 'band', 'begin', 'bnot', 'bor', 'bsl', 'bsr', 'bxor', 'case',
      'catch', 'cond', 'div', 'end', 'fun', 'if', 'let', 'not', 'of', 'or', 'orelse', 'receive',
      'rem', 'try', 'when', 'xor', 'true', 'false', 'ok', 'error',
    ],
    initialState: 0,
    rules: [
      { pattern: /%.*/, type: 'comment' },
      { pattern: /-(?:module|export|import|include|include_lib|define|record|spec|type|behaviour|callback|compile|ifdef|ifndef|else|endif)\b/, type: 'macro' },
      { pattern: /"(?:\\.|[^"\\])*"/, type: 'string' },
      { pattern: /'(?:\\.|[^'\\])*'/, type: 'constant' },
      { pattern: /\?[A-Za-z_][A-Za-z0-9_]*/, type: 'macro' },
      { pattern: /\b[A-Z_][A-Za-z0-9_]*\b/, type: 'variable' },
      { pattern: /\d+#[0-9a-fA-F]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/, type: 'number' },
      { pattern: /->|<-|=>|:=|=:=|=\/=|==|\/=|=<|>=|\+\+|--|!|[+\-*/=<>|]/, type: 'operator' },
    ],
  });
}

export function createJuliaTokensProvider(languageId = 'julia'): MonoTokensProvider {
  return createRegexTokensProvider({
    languageId,
    keywords: [
      'abstract', 'baremodule', 'begin', 'break', 'catch', 'const', 'continue', 'do', 'else',
      'elseif', 'end', 'export', 'false', 'finally', 'for', 'function', 'global', 'if', 'import',
      'in', 'isa', 'let', 'local', 'macro', 'module', 'mutable', 'nothing', 'primitive', 'quote',
      'return', 'struct', 'true', 'try', 'type', 'using', 'where', 'while',
    ],
    initialState: 0,
    rules: [
      { pattern: /[\s\S]*?=#/, type: 'comment', whenState: 1, nextState: 0 },
      { pattern: /[\s\S]+/, type: 'comment', whenState: 1, nextState: 1 },
      { pattern: /#=[\s\S]*?=#/, type: 'comment' },
      { pattern: /#=[\s\S]*/, type: 'comment', nextState: 1 },
      { pattern: /#.*/, type: 'comment' },
      { pattern: /@[A-Za-z_][A-Za-z0-9_!]*/, type: 'macro' },
      { pattern: /"(?:\\.|[^"\\])*"/, type: 'string' },
      { pattern: /'(?:\\.|[^'\\])'/, type: 'string' },
      { pattern: /:[A-Za-z_][A-Za-z0-9_!]*/, type: 'constant' },
      { pattern: /0[xX][0-9a-fA-F_]+|0[bB][01_]+|\d[\d_]*(?:\.[\d_]+)?(?:[eEfF][+-]?\d+)?/, type: 'number' },
      { pattern: /\b(?:Any|Int|Int8|Int16|Int32|Int64|UInt|Float32|Float64|Bool|Char|String|Symbol|Vector|Matrix|Array|Dict|Set|Tuple|NamedTuple|[A-Z][A-Za-z0-9_]*)\b/, type: 'type' },
      { pattern: /::|<:|>:|\|>|->|=>|===|!==|==|!=|<=|>=|&&|\|\||[+\-*/%^\\<>!=]=?/, type: 'operator' },
    ],
  });
}

export function createGroovyTokensProvider(languageId = 'groovy'): MonoTokensProvider {
  return createRegexTokensProvider({
    languageId,
    keywords: [
      'abstract', 'as', 'assert', 'boolean', 'break', 'byte', 'case', 'catch', 'char', 'class',
      'const', 'continue', 'def', 'default', 'do', 'double', 'else', 'enum', 'extends', 'false',
      'final', 'finally', 'float', 'for', 'goto', 'if', 'implements', 'import', 'in', 'instanceof',
      'int', 'interface', 'long', 'native', 'new', 'null', 'package', 'private', 'protected',
      'public', 'return', 'short', 'static', 'strictfp', 'super', 'switch', 'synchronized',
      'this', 'throw', 'throws', 'trait', 'transient', 'true', 'try', 'var', 'void', 'volatile',
      'while',
    ],
    initialState: 0,
    rules: [
      ...C_BLOCK_COMMENTS,
      { pattern: /@[A-Za-z_][A-Za-z0-9_]*/, type: 'decorator' },
      { pattern: /"(?:\\.|[^"\\])*"/, type: 'string' },
      { pattern: /'(?:\\.|[^'\\])*'/, type: 'string' },
      { pattern: /0[xX][0-9a-fA-F_]+|\d[\d_]*(?:\.[\d_]+)?(?:[eE][+-]?\d+)?[gGdDfFlL]?/, type: 'number' },
      { pattern: /\b[A-Z][A-Za-z0-9_]*\b/, type: 'type' },
      { pattern: /->|\?:|\?\.|<=>|=~|==~|\.\.<?|==|!=|<=|>=|&&|\|\||[+\-*/%&|^!<>]=?/, type: 'operator' },
    ],
  });
}

export function createObjCTokensProvider(languageId = 'objective-c'): MonoTokensProvider {
  return createRegexTokensProvider({
    languageId,
    keywords: [
      'auto', 'break', 'case', 'char', 'const', 'continue', 'default', 'do', 'double', 'else',
      'enum', 'extern', 'float', 'for', 'goto', 'if', 'inline', 'int', 'long', 'register',
      'return', 'short', 'signed', 'sizeof', 'static', 'struct', 'switch', 'typedef', 'union',
      'unsigned', 'void', 'volatile', 'while', 'BOOL', 'YES', 'NO', 'nil', 'Nil', 'NULL', 'id',
      'Class', 'SEL', 'IMP', 'self', 'super', 'instancetype', 'nonatomic', 'atomic', 'strong',
      'weak', 'copy', 'assign', 'readonly', 'readwrite', 'nullable', 'nonnull',
    ],
    initialState: 0,
    rules: [
      ...C_BLOCK_COMMENTS,
      { pattern: /#\s*(?:import|include|define|ifdef|ifndef|if|elif|else|endif|pragma|undef)\b.*/, type: 'macro' },
      { pattern: /@(?:interface|implementation|protocol|end|property|synthesize|dynamic|class|selector|encode|synchronized|try|catch|finally|throw|autoreleasepool|available|optional|required|package|private|protected|public)\b/, type: 'keyword' },
      { pattern: /@"(?:\\.|[^"\\])*"/, type: 'string' },
      { pattern: /"(?:\\.|[^"\\])*"/, type: 'string' },
      { pattern: /'(?:\\.|[^'\\])'/, type: 'string' },
      { pattern: /0[xX][0-9a-fA-F]+[uUlL]*|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?[fFlLuU]*/, type: 'number' },
      { pattern: /\b(?:NS[A-Z][A-Za-z0-9_]*|UI[A-Z][A-Za-z0-9_]*|CG[A-Z][A-Za-z0-9_]*|CF[A-Z][A-Za-z0-9_]*)\b/, type: 'type' },
      { pattern: /->|==|!=|<=|>=|&&|\|\||[+\-*/%&|^!<>]=?/, type: 'operator' },
    ],
  });
}

export function createSolidityTokensProvider(languageId = 'solidity'): MonoTokensProvider {
  return createRegexTokensProvider({
    languageId,
    keywords: [
      'abstract', 'anonymous', 'as', 'assembly', 'break', 'calldata', 'catch', 'constant',
      'constructor', 'continue', 'contract', 'delete', 'do', 'else', 'emit', 'enum', 'error',
      'event', 'external', 'fallback', 'false', 'for', 'function', 'if', 'immutable', 'import',
      'indexed', 'interface', 'internal', 'is', 'library', 'mapping', 'memory', 'modifier',
      'new', 'override', 'payable', 'pragma', 'private', 'public', 'pure', 'receive', 'return',
      'returns', 'revert', 'storage', 'struct', 'true', 'try', 'type', 'unchecked', 'using',
      'view', 'virtual', 'while', 'wei', 'gwei', 'ether', 'seconds', 'minutes', 'hours', 'days',
    ],
    initialState: 0,
    rules: [
      ...C_BLOCK_COMMENTS,
      { pattern: /"(?:\\.|[^"\\])*"/, type: 'string' },
      { pattern: /'(?:\\.|[^'\\])*'/, type: 'string' },
      { pattern: /0[xX][0-9a-fA-F_]+|\d[\d_]*(?:\.[\d_]+)?(?:[eE][+-]?\d+)?/, type: 'number' },
      { pattern: /\b(?:address|bool|string|bytes\d*|uint\d*|int\d*|fixed|ufixed|[A-Z][A-Za-z0-9_]*)\b/, type: 'type' },
      { pattern: /=>|\*\*|==|!=|<=|>=|&&|\|\||[+\-*/%&|^!<>]=?/, type: 'operator' },
    ],
  });
}

export function createGraphQLTokensProvider(languageId = 'graphql'): MonoTokensProvider {
  return createRegexTokensProvider({
    languageId,
    keywords: [
      'query', 'mutation', 'subscription', 'fragment', 'on', 'type', 'interface', 'union',
      'enum', 'input', 'scalar', 'schema', 'extend', 'implements', 'directive', 'repeatable',
      'true', 'false', 'null',
    ],
    initialState: 0,
    rules: [
      { pattern: /#.*/, type: 'comment' },
      { pattern: /@[A-Za-z_][A-Za-z0-9_]*/, type: 'decorator' },
      { pattern: /\$[A-Za-z_][A-Za-z0-9_]*/, type: 'variable' },
      { pattern: /"(?:\\.|[^"\\])*"/, type: 'string' },
      { pattern: /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/, type: 'number' },
      { pattern: /\b(?:ID|Int|Float|String|Boolean|[A-Z][A-Za-z0-9_]*)\b/, type: 'type' },
      { pattern: /\.\.\.|[=!|&:()[\]{}]/, type: 'punctuation' },
    ],
  });
}

export function createProtobufTokensProvider(languageId = 'protobuf'): MonoTokensProvider {
  return createRegexTokensProvider({
    languageId,
    keywords: [
      'syntax', 'edition', 'import', 'weak', 'public', 'package', 'option', 'message', 'enum',
      'service', 'rpc', 'returns', 'stream', 'oneof', 'map', 'reserved', 'extensions', 'extend',
      'repeated', 'optional', 'required', 'group', 'to', 'max', 'true', 'false',
    ],
    initialState: 0,
    rules: [
      ...C_BLOCK_COMMENTS,
      { pattern: /"(?:\\.|[^"\\])*"/, type: 'string' },
      { pattern: /'(?:\\.|[^'\\])*'/, type: 'string' },
      { pattern: /0[xX][0-9a-fA-F]+|[+-]?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/, type: 'number' },
      { pattern: /\b(?:double|float|int32|int64|uint32|uint64|sint32|sint64|fixed32|fixed64|sfixed32|sfixed64|bool|string|bytes|[A-Z][A-Za-z0-9_.]*)\b/, type: 'type' },
      { pattern: /[=;,<>()[\]{}]/, type: 'punctuation' },
    ],
  });
}

export function createPrismaTokensProvider(languageId = 'prisma'): MonoTokensProvider {
  return createRegexTokensProvider({
    languageId,
    keywords: [
      'datasource', 'generator', 'model', 'enum', 'type', 'view', 'true', 'false', 'null',
    ],
    initialState: 0,
    rules: [
      ...C_BLOCK_COMMENTS,
      { pattern: /@@?[A-Za-z_][A-Za-z0-9_.]*/, type: 'decorator' },
      { pattern: /"(?:\\.|[^"\\])*"/, type: 'string' },
      { pattern: /\d+(?:\.\d+)?/, type: 'number' },
      { pattern: /\b(?:String|Boolean|Int|BigInt|Float|Decimal|DateTime|Json|Bytes|Unsupported|[A-Z][A-Za-z0-9_]*)\b/, type: 'type' },
      { pattern: /[=?\[\]{}():,]/, type: 'punctuation' },
    ],
  });
}

export function createHclTokensProvider(languageId = 'hcl'): MonoTokensProvider {
  return createRegexTokensProvider({
    languageId,
    keywords: [
      'resource', 'data', 'variable', 'output', 'locals', 'module', 'provider', 'terraform',
      'required_providers', 'backend', 'dynamic', 'for_each', 'count', 'depends_on', 'lifecycle',
      'provisioner', 'connection', 'for', 'in', 'if', 'true', 'false', 'null',
    ],
    initialState: 0,
    rules: [
      ...C_BLOCK_COMMENTS,
      { pattern: /#.*/, type: 'comment' },
      { pattern: /"(?:\\.|[^"\\])*"/, type: 'string' },
      { pattern: /\b(?:string|number|bool|list|set|map|object|tuple|any)\b/, type: 'type' },
      { pattern: /\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/, type: 'number' },
      { pattern: /[A-Za-z_][A-Za-z0-9_-]*(?=\s*=)/, type: 'property' },
      { pattern: /=>|==|!=|<=|>=|&&|\|\||[+\-*/%?=:]/, type: 'operator' },
    ],
  });
}

export function createScssTokensProvider(languageId = 'scss'): MonoTokensProvider {
  return createRegexTokensProvider({
    languageId,
    keywords: [
      'and', 'or', 'not', 'in', 'from', 'through', 'to', 'as', 'with', 'hide', 'show',
      'true', 'false', 'null', 'important', 'default', 'global', 'optional',
    ],
    initialState: 0,
    rules: [
      ...C_BLOCK_COMMENTS,
      { pattern: /@[A-Za-z_-][A-Za-z0-9_-]*/, type: 'keyword' },
      { pattern: /\$[A-Za-z_-][A-Za-z0-9_-]*/, type: 'variable' },
      { pattern: /"(?:\\.|[^"\\])*"/, type: 'string' },
      { pattern: /'(?:\\.|[^'\\])*'/, type: 'string' },
      { pattern: /#[0-9a-fA-F]{3,8}\b/, type: 'constant' },
      { pattern: /[+-]?\d+(?:\.\d+)?(?:px|rem|em|vh|vw|vmin|vmax|ch|ex|cm|mm|in|pt|pc|deg|rad|turn|s|ms|fr|%)?/, type: 'number' },
      { pattern: /--[A-Za-z0-9_-]+/, type: 'variable' },
      { pattern: /[.#][A-Za-z_-][A-Za-z0-9_-]*/, type: 'tag' },
      { pattern: /[A-Za-z-]+(?=\s*:)/, type: 'property' },
    ],
  });
}

export function createLessTokensProvider(languageId = 'less'): MonoTokensProvider {
  return createRegexTokensProvider({
    languageId,
    keywords: ['when', 'and', 'not', 'or', 'true', 'false', 'important', 'extend', 'all'],
    initialState: 0,
    rules: [
      ...C_BLOCK_COMMENTS,
      { pattern: /@(?:import|media|keyframes|supports|font-face|charset|namespace|plugin)\b/, type: 'keyword' },
      { pattern: /@[A-Za-z_-][A-Za-z0-9_-]*/, type: 'variable' },
      { pattern: /"(?:\\.|[^"\\])*"/, type: 'string' },
      { pattern: /'(?:\\.|[^'\\])*'/, type: 'string' },
      { pattern: /#[0-9a-fA-F]{3,8}\b/, type: 'constant' },
      { pattern: /[+-]?\d+(?:\.\d+)?(?:px|rem|em|vh|vw|%|s|ms|deg|fr)?/, type: 'number' },
      { pattern: /[.#][A-Za-z_-][A-Za-z0-9_-]*/, type: 'tag' },
      { pattern: /[A-Za-z-]+(?=\s*:)/, type: 'property' },
    ],
  });
}

export function createSfcMarkupTokensProvider(languageId: string): MonoTokensProvider {
  return createRegexTokensProvider({
    languageId,
    keywords: [
      'import', 'export', 'default', 'from', 'const', 'let', 'var', 'function', 'return',
      'if', 'else', 'for', 'of', 'in', 'async', 'await', 'type', 'interface', 'true', 'false',
      'null', 'undefined', 'class', 'extends', 'new', 'typeof',
    ],
    initialState: 0,
    rules: [
      { pattern: /[\s\S]*?-->/, type: 'comment', whenState: 1, nextState: 0 },
      { pattern: /[\s\S]+/, type: 'comment', whenState: 1, nextState: 1 },
      { pattern: /<!--[\s\S]*?-->/, type: 'comment' },
      { pattern: /<!--[\s\S]*/, type: 'comment', nextState: 1 },
      { pattern: /\/\/.*/, type: 'comment' },
      { pattern: /\/\*[\s\S]*?\*\//, type: 'comment' },
      { pattern: /^---$/, type: 'macro' },
      { pattern: /\{\{[\s\S]*?\}\}/, type: 'variable' },
      { pattern: /<\/?[A-Za-z_][A-Za-z0-9_.:-]*/, type: 'tag' },
      { pattern: /\/?>/, type: 'tag' },
      { pattern: /(?:v-[a-z-]+|on:[a-z]+|bind:[a-z]+|class:[a-z-]+|@[a-z.-]+|:[a-z.-]+)/, type: 'decorator' },
      { pattern: /"(?:\\.|[^"\\])*"/, type: 'string' },
      { pattern: /'(?:\\.|[^'\\])*'/, type: 'string' },
      { pattern: /`(?:\\.|[^`\\])*`/, type: 'string' },
      { pattern: /[A-Za-z_][A-Za-z0-9_:-]*(?=\s*=)/, type: 'attribute' },
      { pattern: /\b\d+(?:\.\d+)?\b/, type: 'number' },
    ],
  });
}

export function createMakefileTokensProvider(languageId = 'makefile'): MonoTokensProvider {
  return createRegexTokensProvider({
    languageId,
    keywords: [
      'ifeq', 'ifneq', 'ifdef', 'ifndef', 'else', 'endif', 'include', '-include', 'sinclude',
      'define', 'endef', 'export', 'unexport', 'override', 'vpath', 'undefine',
    ],
    initialState: 0,
    rules: [
      { pattern: /#.*/, type: 'comment' },
      { pattern: /^\.[A-Z_]+(?=\s*:)/, type: 'macro' },
      { pattern: /^[A-Za-z0-9_./-]+(?=\s*:(?!=))/, type: 'function' },
      { pattern: /\$\([^)]+\)|\$\{[^}]+\}|\$[@%<?^+*]/, type: 'variable' },
      { pattern: /"(?:\\.|[^"\\])*"/, type: 'string' },
      { pattern: /'[^']*'/, type: 'string' },
      { pattern: /[A-Za-z_][A-Za-z0-9_]*(?=\s*(?::|\+|\?)?=)/, type: 'property' },
      { pattern: /:=|\+=|\?=|::|=|;/, type: 'operator' },
    ],
  });
}

export function createCMakeTokensProvider(languageId = 'cmake'): MonoTokensProvider {
  return createRegexTokensProvider({
    languageId,
    keywords: [
      'cmake_minimum_required', 'project', 'add_executable', 'add_library', 'target_link_libraries',
      'target_include_directories', 'target_compile_definitions', 'target_compile_options',
      'find_package', 'include', 'include_directories', 'add_subdirectory', 'set', 'unset',
      'option', 'message', 'install', 'if', 'elseif', 'else', 'endif', 'foreach', 'endforeach',
      'while', 'endwhile', 'function', 'endfunction', 'macro', 'endmacro', 'return',
      'PUBLIC', 'PRIVATE', 'INTERFACE', 'REQUIRED', 'STATIC', 'SHARED', 'ON', 'OFF', 'TRUE', 'FALSE',
      'AND', 'OR', 'NOT', 'STREQUAL', 'MATCHES', 'EXISTS', 'DEFINED',
    ],
    initialState: 0,
    rules: [
      { pattern: /#.*/, type: 'comment' },
      { pattern: /\$\{[^}]+\}|\$ENV\{[^}]+\}/, type: 'variable' },
      { pattern: /"(?:\\.|[^"\\])*"/, type: 'string' },
      { pattern: /\b\d+(?:\.\d+)*\b/, type: 'number' },
    ],
  });
}

export function createIniTokensProvider(languageId = 'ini'): MonoTokensProvider {
  return createRegexTokensProvider({
    languageId,
    keywords: ['true', 'false', 'yes', 'no', 'on', 'off', 'null'],
    initialState: 0,
    rules: [
      { pattern: /[;#].*/, type: 'comment' },
      { pattern: /^\[[^\]]+\]/, type: 'heading' },
      { pattern: /"(?:\\.|[^"\\])*"/, type: 'string' },
      { pattern: /'[^']*'/, type: 'string' },
      { pattern: /\$\{[^}]+\}|\$[A-Za-z_][A-Za-z0-9_]*/, type: 'variable' },
      { pattern: /^[A-Za-z0-9_.-]+(?=\s*[=:])/, type: 'property' },
      { pattern: /[+-]?\d+(?:\.\d+)?/, type: 'number' },
      { pattern: /[=:]/, type: 'operator' },
    ],
  });
}

export function createPowerShellTokensProvider(languageId = 'powershell'): MonoTokensProvider {
  return createRegexTokensProvider({
    languageId,
    keywords: [
      'begin', 'break', 'catch', 'class', 'continue', 'data', 'define', 'do', 'dynamicparam',
      'else', 'elseif', 'end', 'enum', 'exit', 'filter', 'finally', 'for', 'foreach', 'from',
      'function', 'hidden', 'if', 'in', 'param', 'process', 'return', 'static', 'switch',
      'throw', 'trap', 'try', 'until', 'using', 'var', 'while', 'workflow',
    ],
    initialState: 0,
    rules: [
      { pattern: /[\s\S]*?#>/, type: 'comment', whenState: 1, nextState: 0 },
      { pattern: /[\s\S]+/, type: 'comment', whenState: 1, nextState: 1 },
      { pattern: /<#[\s\S]*?#>/, type: 'comment' },
      { pattern: /<#[\s\S]*/, type: 'comment', nextState: 1 },
      { pattern: /#.*/, type: 'comment' },
      { pattern: /\[[A-Za-z0-9_.[\]]+\]/, type: 'type' },
      { pattern: /\$[A-Za-z0-9_:?^]+/, type: 'variable' },
      { pattern: /"(?:`.|[^"`])*"/, type: 'string' },
      { pattern: /'(?:''|[^'])*'/, type: 'string' },
      { pattern: /-(?:eq|ne|gt|ge|lt|le|like|notlike|match|notmatch|contains|in|and|or|not|is|as|f|replace|split|join)\b/i, type: 'operator' },
      { pattern: /-[A-Za-z][A-Za-z0-9_]*/, type: 'attribute' },
      { pattern: /\b[A-Z][a-z]+-[A-Z][A-Za-z0-9]+\b/, type: 'function' },
      { pattern: /0[xX][0-9a-fA-F]+|\d+(?:\.\d+)?/, type: 'number' },
    ],
  });
}

export function createBatchTokensProvider(languageId = 'bat'): MonoTokensProvider {
  return createRegexTokensProvider({
    languageId,
    keywords: [
      'echo', 'ECHO', 'off', 'OFF', 'on', 'ON', 'set', 'SET', 'setlocal', 'SETLOCAL', 'endlocal',
      'ENDLOCAL', 'if', 'IF', 'else', 'ELSE', 'for', 'FOR', 'in', 'IN', 'do', 'DO', 'goto', 'GOTO',
      'call', 'CALL', 'exit', 'EXIT', 'exist', 'EXIST', 'not', 'NOT', 'defined', 'DEFINED',
      'equ', 'neq', 'lss', 'leq', 'gtr', 'geq', 'cd', 'dir', 'copy', 'move', 'del', 'mkdir', 'rmdir',
      'pause', 'title', 'cls', 'start', 'pushd', 'popd', 'shift', 'errorlevel', 'ERRORLEVEL',
    ],
    initialState: 0,
    rules: [
      { pattern: /^\s*(?:REM\b|::).*/i, type: 'comment' },
      { pattern: /^:[A-Za-z0-9_-]+/, type: 'heading' },
      { pattern: /%[^%\s]+%|![^!\s]+!|%%?[A-Za-z0-9~]+/, type: 'variable' },
      { pattern: /"(?:[^"])*"/, type: 'string' },
      { pattern: /\b\d+\b/, type: 'number' },
      { pattern: /&&|\|\||>>|>|<|\||=/, type: 'operator' },
    ],
  });
}

export function createGlslTokensProvider(languageId = 'glsl'): MonoTokensProvider {
  return createRegexTokensProvider({
    languageId,
    keywords: [
      'attribute', 'const', 'uniform', 'varying', 'buffer', 'shared', 'coherent', 'volatile',
      'restrict', 'readonly', 'writeonly', 'layout', 'centroid', 'flat', 'smooth', 'noperspective',
      'patch', 'sample', 'break', 'continue', 'do', 'for', 'while', 'switch', 'case', 'default',
      'if', 'else', 'subroutine', 'in', 'out', 'inout', 'invariant', 'precise', 'discard',
      'return', 'struct', 'true', 'false', 'lowp', 'mediump', 'highp', 'precision',
    ],
    initialState: 0,
    rules: [
      ...C_BLOCK_COMMENTS,
      { pattern: /#\s*(?:version|extension|define|undef|if|ifdef|ifndef|else|elif|endif|pragma|line|error)\b.*/, type: 'macro' },
      { pattern: /\b(?:void|bool|int|uint|float|double|vec[234]|dvec[234]|bvec[234]|ivec[234]|uvec[234]|mat[234](?:x[234])?|sampler[123]D|samplerCube|sampler2DShadow|image2D)\b/, type: 'type' },
      { pattern: /\b(?:gl_[A-Za-z0-9_]+)\b/, type: 'variable' },
      { pattern: /0[xX][0-9a-fA-F]+[uU]?|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?[fFuU]?/, type: 'number' },
      { pattern: /==|!=|<=|>=|&&|\|\||[+\-*/%&|^!<>]=?/, type: 'operator' },
    ],
  });
}

export function createLatexTokensProvider(languageId = 'latex'): MonoTokensProvider {
  return createRegexTokensProvider({
    languageId,
    initialState: 0,
    rules: [
      { pattern: /%.*/, type: 'comment' },
      { pattern: /\\(?:begin|end|documentclass|usepackage|section|subsection|subsubsection|chapter|part|title|author|date|maketitle|newcommand|renewcommand|label|ref|cite|includegraphics|caption)\b/, type: 'keyword' },
      { pattern: /\\[A-Za-z@]+\*?/, type: 'function' },
      { pattern: /\$\$[\s\S]*?\$\$|\$[^$\n]+\$/, type: 'string' },
      { pattern: /\[[^\]]*\]/, type: 'attribute' },
      { pattern: /[{}&^_~]/, type: 'operator' },
    ],
  });
}

export function createNginxTokensProvider(languageId = 'nginx'): MonoTokensProvider {
  return createRegexTokensProvider({
    languageId,
    keywords: [
      'http', 'server', 'location', 'upstream', 'events', 'stream', 'mail', 'map', 'geo', 'types',
      'if', 'set', 'return', 'rewrite', 'break', 'include', 'listen', 'server_name', 'root',
      'index', 'try_files', 'proxy_pass', 'proxy_set_header', 'proxy_http_version', 'fastcgi_pass',
      'ssl_certificate', 'ssl_certificate_key', 'add_header', 'access_log', 'error_log', 'gzip',
      'worker_processes', 'worker_connections', 'keepalive_timeout', 'client_max_body_size',
      'on', 'off', 'default_server', 'ssl', 'http2', 'permanent', 'redirect', 'last',
    ],
    initialState: 0,
    rules: [
      { pattern: /#.*/, type: 'comment' },
      { pattern: /\$[A-Za-z_][A-Za-z0-9_]*/, type: 'variable' },
      { pattern: /"(?:\\.|[^"\\])*"/, type: 'string' },
      { pattern: /'[^']*'/, type: 'string' },
      { pattern: /\b\d+(?:\.\d+)?[kKmMgGsShHdD]?\b/, type: 'number' },
      { pattern: /~\*?|\^~|=|;|[{}]/, type: 'operator' },
    ],
  });
}

export function createAsmTokensProvider(languageId = 'asm'): MonoTokensProvider {
  return createRegexTokensProvider({
    languageId,
    keywords: [
      'mov', 'movzx', 'movsx', 'lea', 'push', 'pop', 'add', 'sub', 'mul', 'imul', 'div', 'idiv',
      'inc', 'dec', 'neg', 'and', 'or', 'xor', 'not', 'shl', 'shr', 'sar', 'rol', 'ror', 'cmp',
      'test', 'jmp', 'je', 'jne', 'jz', 'jnz', 'jg', 'jge', 'jl', 'jle', 'ja', 'jae', 'jb', 'jbe',
      'call', 'ret', 'nop', 'int', 'syscall', 'hlt', 'ldr', 'str', 'stp', 'ldp', 'bl', 'bx', 'b',
      'beq', 'bne', 'section', 'global', 'extern', 'db', 'dw', 'dd', 'dq', 'resb', 'resw', 'resd',
      'byte', 'word', 'dword', 'qword', 'ptr', 'equ', 'times',
    ],
    initialState: 0,
    rules: [
      { pattern: /[;#].*/, type: 'comment' },
      { pattern: /\/\/.*/, type: 'comment' },
      { pattern: /^[A-Za-z_.][A-Za-z0-9_.$]*:/, type: 'heading' },
      { pattern: /\.[A-Za-z_][A-Za-z0-9_]*/, type: 'macro' },
      { pattern: /"(?:\\.|[^"\\])*"/, type: 'string' },
      { pattern: /'(?:\\.|[^'\\])*'/, type: 'string' },
      { pattern: /%?(?:[re]?(?:ax|bx|cx|dx|si|di|bp|sp|ip)|r(?:8|9|1[0-5])[dwb]?|[abcd][hl]|xmm\d+|ymm\d+|zmm\d+|[xw](?:[0-2]?\d|30)|lr|fp|pc)\b/i, type: 'variable' },
      { pattern: /0[xX][0-9a-fA-F]+|[0-9][0-9a-fA-F]*[hH]\b|0[bB][01]+|\b\d+\b/, type: 'number' },
    ],
  });
}

export function registerMoreLanguages(): void {
  const entries: Array<[string, () => MonoTokensProvider]> = [
    ['csharp', () => createCSharpTokensProvider('csharp')],
    ['cs', () => createCSharpTokensProvider('cs')],
    ['dart', () => createDartTokensProvider('dart')],
    ['scala', () => createScalaTokensProvider('scala')],
    ['lua', () => createLuaTokensProvider('lua')],
    ['perl', () => createPerlTokensProvider('perl')],
    ['r', () => createRTokensProvider('r')],
    ['elixir', () => createElixirTokensProvider('elixir')],
    ['haskell', () => createHaskellTokensProvider('haskell')],
    ['clojure', () => createClojureTokensProvider('clojure')],
    ['zig', () => createZigTokensProvider('zig')],
    ['nim', () => createNimTokensProvider('nim')],
    ['ocaml', () => createOCamlTokensProvider('ocaml')],
    ['fsharp', () => createFSharpTokensProvider('fsharp')],
    ['erlang', () => createErlangTokensProvider('erlang')],
    ['julia', () => createJuliaTokensProvider('julia')],
    ['groovy', () => createGroovyTokensProvider('groovy')],
    ['objective-c', () => createObjCTokensProvider('objective-c')],
    ['objc', () => createObjCTokensProvider('objc')],
    ['solidity', () => createSolidityTokensProvider('solidity')],
    ['graphql', () => createGraphQLTokensProvider('graphql')],
    ['protobuf', () => createProtobufTokensProvider('protobuf')],
    ['proto', () => createProtobufTokensProvider('proto')],
    ['prisma', () => createPrismaTokensProvider('prisma')],
    ['hcl', () => createHclTokensProvider('hcl')],
    ['terraform', () => createHclTokensProvider('terraform')],
    ['scss', () => createScssTokensProvider('scss')],
    ['sass', () => createScssTokensProvider('sass')],
    ['less', () => createLessTokensProvider('less')],
    ['vue', () => createSfcMarkupTokensProvider('vue')],
    ['svelte', () => createSfcMarkupTokensProvider('svelte')],
    ['astro', () => createSfcMarkupTokensProvider('astro')],
    ['makefile', () => createMakefileTokensProvider('makefile')],
    ['cmake', () => createCMakeTokensProvider('cmake')],
    ['ini', () => createIniTokensProvider('ini')],
    ['properties', () => createIniTokensProvider('properties')],
    ['dotenv', () => createIniTokensProvider('dotenv')],
    ['powershell', () => createPowerShellTokensProvider('powershell')],
    ['ps1', () => createPowerShellTokensProvider('ps1')],
    ['bat', () => createBatchTokensProvider('bat')],
    ['glsl', () => createGlslTokensProvider('glsl')],
    ['wgsl', () => createGlslTokensProvider('wgsl')],
    ['latex', () => createLatexTokensProvider('latex')],
    ['tex', () => createLatexTokensProvider('tex')],
    ['nginx', () => createNginxTokensProvider('nginx')],
    ['asm', () => createAsmTokensProvider('asm')],
  ];
  for (const [, factory] of entries) {
    languages.registerTokensProvider(factory());
  }
}
