/* A tiny syntax highlighter for C/C++ and Markdown. No dependencies. */
(function (DP) {
  'use strict';

  var esc = DP.util.esc;

  var KEYWORDS = toSet(
    'alignas alignof auto break case catch class const constexpr const_cast continue decltype default delete do ' +
    'else enum explicit extern false final for friend goto if inline mutable namespace new noexcept nullptr ' +
    'operator override private protected public register reinterpret_cast return sizeof static static_assert ' +
    'static_cast struct switch template this throw true try typedef typename union using virtual volatile while'
  );
  var TYPES = toSet(
    'bool char short int long float double void signed unsigned size_t ptrdiff_t uintptr_t intptr_t ' +
    'int8_t uint8_t int16_t uint16_t int32_t uint32_t int64_t uint64_t std NULL'
  );

  function toSet(words) {
    var s = Object.create(null);
    words.split(/\s+/).forEach(function (w) { if (w) s[w] = true; });
    return s;
  }

  // comment | string/char | preprocessor line | number | identifier
  var TOKEN = /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|(^[ \t]*#[^\n]*)|(\b(?:0[xX][0-9a-fA-F]+|\d+(?:\.\d+)?)[uUlLfF]*\b)|([A-Za-z_]\w*)/gm;

  function wrap(cls, text) {
    return '<span class="tok-' + cls + '">' + esc(text) + '</span>';
  }

  function highlightC(src) {
    var out = '';
    var last = 0;
    var m;
    TOKEN.lastIndex = 0;
    while ((m = TOKEN.exec(src))) {
      out += esc(src.slice(last, m.index));
      var t = m[0];
      if (m[1]) out += wrap('com', t);
      else if (m[2]) out += wrap('str', t);
      else if (m[3]) out += wrap('pre', t);
      else if (m[4]) out += wrap('num', t);
      else if (KEYWORDS[t]) out += wrap('kw', t);
      else if (TYPES[t] || /_t$/.test(t)) out += wrap('type', t);
      else if (/^[A-Z][A-Z0-9_]+$/.test(t)) out += wrap('const', t);
      else if (/^[A-Z]/.test(t)) out += wrap('type', t);
      else if (/^\s*\(/.test(src.slice(TOKEN.lastIndex, TOKEN.lastIndex + 4))) out += wrap('fn', t);
      else out += esc(t);
      last = TOKEN.lastIndex;
    }
    return out + esc(src.slice(last));
  }

  function highlightMarkdown(src) {
    return src.split('\n').map(function (line) {
      if (/^#{1,6}\s/.test(line)) return wrap('kw', line);
      var html = esc(line);
      html = html.replace(/&lt;!--[\s\S]*?--&gt;/g, function (c) { return '<span class="tok-com">' + c + '</span>'; });
      html = html.replace(/\*\*([^*]+)\*\*/g, '<span class="tok-type">**$1**</span>');
      html = html.replace(/^(\s*- )(\[ \])/, '$1<span class="tok-num">$2</span>');
      return html;
    }).join('\n');
  }

  DP.highlight = function (code, langId) {
    if (langId === 'cpp' || langId === 'c') return highlightC(code);
    if (langId === 'sheet' || langId === 'md') return highlightMarkdown(code);
    return esc(code);
  };
})(window.DP);
