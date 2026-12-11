/**
 * Markdown + TeX preview for Papers (and the same delimiter rules as Planner notes).
 * $…$ / \(…\) inline; $$…$$ / \[…\] display. `$10 and $20` is not math.
 * Requires global `katex` when rendering equations.
 */
(function (root) {
  function esc(s) {
    return String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function renderTex(tex, displayMode) {
    if (typeof katex === "undefined") {
      return '<code class="md-tex-missing">' + esc(tex) + "</code>";
    }
    return katex.renderToString(tex, {
      throwOnError: false,
      displayMode: Boolean(displayMode),
      output: "html",
      trust: false,
    });
  }

  function findInlineDollarClose(chunk, from) {
    if (from >= chunk.length || /\s/.test(chunk[from])) return -1;
    for (var j = from; j < chunk.length; j++) {
      if (chunk[j] === "`") {
        var closeTick = chunk.indexOf("`", j + 1);
        if (closeTick < 0) return -1;
        j = closeTick;
        continue;
      }
      if (chunk[j] === "$" && chunk[j - 1] !== "\\") {
        if (/\s/.test(chunk[j - 1])) continue;
        if (j + 1 < chunk.length && /\d/.test(chunk[j + 1])) continue;
        if (j === from) continue;
        return j;
      }
    }
    return -1;
  }

  function splitInlineMath(chunk) {
    var out = [];
    var i = 0;
    var text = "";
    function flush() {
      if (text) {
        out.push({ kind: "text", value: text });
        text = "";
      }
    }
    while (i < chunk.length) {
      if (chunk[i] === "`") {
        var close = chunk.indexOf("`", i + 1);
        if (close < 0) {
          text += chunk.slice(i);
          break;
        }
        text += chunk.slice(i, close + 1);
        i = close + 1;
        continue;
      }
      if (chunk.slice(i, i + 2) === "\\(") {
        var closeP = chunk.indexOf("\\)", i + 2);
        if (closeP >= 0) {
          flush();
          out.push({ kind: "math", value: chunk.slice(i + 2, closeP).trim() });
          i = closeP + 2;
          continue;
        }
      }
      if (chunk[i] === "$" && chunk[i + 1] !== "$") {
        var next = findInlineDollarClose(chunk, i + 1);
        if (next >= 0) {
          flush();
          out.push({ kind: "math", value: chunk.slice(i + 1, next) });
          i = next + 1;
          continue;
        }
      }
      text += chunk[i];
      i += 1;
    }
    flush();
    return out.length ? out : [{ kind: "text", value: chunk }];
  }

  function formatStyled(chunk) {
    var tokenRe =
      /(\*\*[^*]+\*\*|__[^_]+__|\*[^*]+\*|_[^_]+_|`[^`]+`|\[[^\]]+\]\([^)]+\))/g;
    var html = "";
    var last = 0;
    var m;
    while ((m = tokenRe.exec(chunk)) !== null) {
      if (m.index > last) html += esc(chunk.slice(last, m.index));
      var tok = m[0];
      if (tok.slice(0, 2) === "**" || tok.slice(0, 2) === "__") {
        html += "<strong>" + esc(tok.slice(2, -2)) + "</strong>";
      } else if (tok[0] === "*" || tok[0] === "_") {
        html += "<em>" + esc(tok.slice(1, -1)) + "</em>";
      } else if (tok[0] === "`") {
        html += "<code>" + esc(tok.slice(1, -1)) + "</code>";
      } else if (tok[0] === "[") {
        var link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(tok);
        if (link) {
          html +=
            '<a href="' +
            esc(link[2]) +
            '" target="_blank" rel="noreferrer">' +
            esc(link[1]) +
            "</a>";
        } else {
          html += esc(tok);
        }
      } else {
        html += esc(tok);
      }
      last = m.index + tok.length;
    }
    if (last < chunk.length) html += esc(chunk.slice(last));
    return html;
  }

  function renderInline(text) {
    return splitInlineMath(text)
      .map(function (bit) {
        if (bit.kind === "math") {
          return (
            '<span class="md-math md-math-inline">' +
            renderTex(bit.value, false) +
            "</span>"
          );
        }
        return formatStyled(bit.value);
      })
      .join("");
  }

  function consumeDisplayMath(lines, start) {
    var trimmed = (lines[start] || "").trim();
    var oneDollar = /^\$\$([\s\S]+?)\$\$$/.exec(trimmed);
    if (oneDollar && trimmed.slice(2, -2).indexOf("\n") < 0) {
      var inner = oneDollar[1].trim();
      if (inner) return { tex: inner, next: start + 1 };
    }
    var oneBracket = /^\\\[([\s\S]+?)\\\]$/.exec(trimmed);
    if (oneBracket) {
      var innerB = oneBracket[1].trim();
      if (innerB) return { tex: innerB, next: start + 1 };
    }
    if (trimmed === "$$") {
      var buf = [];
      var j = start + 1;
      while (j < lines.length && lines[j].trim() !== "$$") {
        buf.push(lines[j]);
        j += 1;
      }
      if (j < lines.length && lines[j].trim() === "$$") {
        return { tex: buf.join("\n").trim(), next: j + 1 };
      }
    }
    if (trimmed === "\\[") {
      var buf2 = [];
      var k = start + 1;
      while (k < lines.length && lines[k].trim() !== "\\]") {
        buf2.push(lines[k]);
        k += 1;
      }
      if (k < lines.length && lines[k].trim() === "\\]") {
        return { tex: buf2.join("\n").trim(), next: k + 1 };
      }
    }
    return null;
  }

  function renderMarkdownToHtml(source) {
    var lines = String(source || "").replace(/\r\n/g, "\n").split("\n");
    var html = [];
    var i = 0;
    var inCode = false;
    var codeBuf = [];
    var codeLanguage = "";

    function flushList(kind, items) {
      if (!items.length) return;
      var tag = kind === "ol" ? "ol" : "ul";
      html.push(
        "<" +
          tag +
          ' class="md-list">' +
          items
            .map(function (item) {
              return "<li>" + item + "</li>";
            })
            .join("") +
          "</" +
          tag +
          ">",
      );
    }

    while (i < lines.length) {
      var line = lines[i];

      if (line.trimStart().indexOf("```") === 0) {
        if (inCode) {
          html.push(
            '<pre class="md-pre"><code>' +
              esc(codeBuf.join("\n")) +
              "</code></pre>",
          );
          codeBuf = [];
          codeLanguage = "";
          inCode = false;
        } else {
          inCode = true;
          codeLanguage = line.trim().slice(3).trim().toLowerCase();
        }
        i += 1;
        continue;
      }
      if (inCode) {
        codeBuf.push(line);
        i += 1;
        continue;
      }

      var display = consumeDisplayMath(lines, i);
      if (display) {
        html.push(
          '<div class="md-math-block">' +
            renderTex(display.tex, true) +
            "</div>",
        );
        i = display.next;
        continue;
      }

      if (/^\s*---+\s*$/.test(line)) {
        html.push("<hr class=\"md-hr\">");
        i += 1;
        continue;
      }

      var heading = /^(#{1,6})\s+(.*)$/.exec(line);
      if (heading) {
        var level = heading[1].length;
        html.push(
          "<h" +
            level +
            ' class="md-h md-h' +
            level +
            '">' +
            renderInline(heading[2]) +
            "</h" +
            level +
            ">",
        );
        i += 1;
        continue;
      }

      var quote = /^>\s?(.*)$/.exec(line);
      if (quote) {
        html.push(
          '<blockquote class="md-quote">' +
            renderInline(quote[1]) +
            "</blockquote>",
        );
        i += 1;
        continue;
      }

      var ul = /^[-*]\s+(.*)$/.exec(line);
      if (ul) {
        var items = [];
        while (i < lines.length) {
          var um = /^[-*]\s+(.*)$/.exec(lines[i]);
          if (!um) break;
          items.push(renderInline(um[1]));
          i += 1;
        }
        flushList("ul", items);
        continue;
      }

      var ol = /^(\d+)\.\s+(.*)$/.exec(line);
      if (ol) {
        var oitems = [];
        while (i < lines.length) {
          var om = /^(\d+)\.\s+(.*)$/.exec(lines[i]);
          if (!om) break;
          oitems.push(renderInline(om[2]));
          i += 1;
        }
        flushList("ol", oitems);
        continue;
      }

      if (line.trim() === "") {
        html.push('<div class="md-blank"></div>');
        i += 1;
        continue;
      }

      html.push('<p class="md-p">' + renderInline(line) + "</p>");
      i += 1;
    }

    if (inCode && codeBuf.length) {
      html.push(
        '<pre class="md-pre"><code>' + esc(codeBuf.join("\n")) + "</code></pre>",
      );
    }
    return html.join("\n");
  }

  root.MdTex = {
    renderMarkdownToHtml: renderMarkdownToHtml,
    splitInlineMath: splitInlineMath,
  };
})(typeof window !== "undefined" ? window : globalThis);
