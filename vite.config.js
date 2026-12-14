import { defineConfig, lazyPlugins, minifySync } from "vite-plus";

const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const asText = (value) => (typeof value === "string" ? value : new TextDecoder().decode(value));

// Line breaks and indentation shrink to one space rather than nothing, so the
// markup renders exactly as before.
const collapseLines = (text) => text.replace(/\s*\n\s*/g, " ");

const collapseHtml = (html) =>
  html.replace(
    /(<(script|style|pre|textarea)\b[\s\S]*?<\/\2>)|\s*\n\s*/gi,
    (_match, verbatim) => verbatim ?? " ",
  );

function minifyInlineScripts(html, warn) {
  return html.replace(/<script>([\s\S]*?)<\/script>/g, (tag, code) => {
    const result = minifySync("inline.js", code);
    if (result.errors.length) {
      warn(`Inline script left unminified: ${result.errors[0].message}`);
      return tag;
    }
    return `<script>${result.code.replace(/<\/script/gi, "<\\/script")}</script>`;
  });
}

// Collapse the indentation inside HTML template literals (the innerHTML
// snippets in src/), which the JS minifier has to leave untouched.
function collapseHtmlTemplates() {
  return {
    name: "collapse-html-templates",
    apply: "build",
    transform: {
      filter: { id: { include: /\.js$/, exclude: /node_modules/ } },
      handler(code) {
        const quasis = [];
        const visit = (node) => {
          if (!node || typeof node !== "object") return;
          if (Array.isArray(node)) return node.forEach(visit);
          if (node.type === "TaggedTemplateExpression") {
            return visit([node.tag, node.quasi.expressions]);
          }
          if (node.type === "TemplateLiteral") {
            const text = node.quasis.map((quasi) => quasi.value.raw).join("x");
            if (/^\s*<[\s\S]*>\s*$/.test(text)) quasis.push(...node.quasis);
          }
          Object.values(node).forEach(visit);
        };
        visit(this.parse(code));

        let result = code;
        for (const quasi of quasis.sort((a, b) => b.start - a.start)) {
          const raw = result.slice(quasi.start, quasi.end);
          result = result.slice(0, quasi.start) + collapseLines(raw) + result.slice(quasi.end);
        }
        return result === code ? null : { code: result, map: null };
      },
    },
  };
}

// Inline the built CSS and JS into dist/index.html so the whole app ships as
// one self-contained file. Sources stay split for development.
function inlineAssets() {
  return {
    name: "inline-assets",
    apply: "build",
    enforce: "post",
    generateBundle(_options, bundle) {
      const html = bundle["index.html"];
      if (!html) return;

      let source = asText(html.source);
      source = minifyInlineScripts(collapseHtml(source), (message) => this.warn(message));

      for (const [fileName, output] of Object.entries(bundle)) {
        if (fileName === "index.html") continue;

        if (fileName.endsWith(".css") && output.type === "asset") {
          const tag = new RegExp(`<link[^>]*href="[^"]*${escapeRegExp(fileName)}"[^>]*>`);
          if (!tag.test(source)) continue;
          const css = asText(output.source).replace(/<\/style/gi, "<\\/style");
          source = source.replace(tag, () => `<style>\n${css}\n</style>`);
          delete bundle[fileName];
        }

        if (fileName.endsWith(".js") && output.type === "chunk") {
          const tag = new RegExp(`<script[^>]*src="[^"]*${escapeRegExp(fileName)}"[^>]*></script>`);
          if (!tag.test(source)) continue;
          const js = output.code.replace(/<\/script/gi, "<\\/script");
          source = source.replace(tag, () => `<script type="module">\n${js}\n</script>`);
          delete bundle[fileName];
        }
      }

      source = source.replace(/\s*<link[^>]*rel="modulepreload"[^>]*>/g, "");

      const leftovers = Object.keys(bundle).filter((fileName) => fileName !== "index.html");
      if (leftovers.length) {
        this.warn(
          `Not inlined: ${leftovers.join(", ")}. Increase build.assetsInlineLimit or extend the inline-assets plugin.`,
        );
      }

      html.source = source;
    },
  };
}

// Relative base so the built site can be dropped on any static host,
// including one mounted under a subpath (GitHub Pages, S3 prefixes, ...).
export default defineConfig({
  fmt: {
    // dist/ is generated output and committed as-is.
    ignorePatterns: ["dist/**"],
  },
  lint: {
    ignorePatterns: ["dist/**"],
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    rules: { "vite-plus/prefer-vite-plus-imports": "error" },
    options: { typeAware: true, typeCheck: true },
  },
  base: "./",
  plugins: lazyPlugins(() => [collapseHtmlTemplates(), inlineAssets()]),
  build: {
    // Everything is inlined, so there are no modulepreload links to polyfill.
    modulePreload: { polyfill: false },
    // One JS chunk keeps the inlined single-file build simple.
    rollupOptions: {
      output: { codeSplitting: false },
    },
  },
});
